package cc.harbor.personal;

import android.app.*;
import android.content.*;
import android.os.*;
import org.json.*;
import org.libtorrent4j.*;
import org.libtorrent4j.alerts.*;
import org.libtorrent4j.swig.*;
import java.io.*;
import java.util.*;
import java.util.concurrent.*;
import java.util.concurrent.atomic.AtomicInteger;

/** All engine commands, polling and file finalization run on one worker. */
public final class PhoneTorrentService extends Service {
    public static volatile boolean running = false;
    public static final String FETCH="fetch", IMPORT="import", DOWNLOAD="download", PAUSE="pause";
    private volatile boolean stopping;
    private volatile SessionManager engine;
    private PowerManager.WakeLock wakeLock;
    private final ExecutorService worker = Executors.newSingleThreadExecutor();
    private final Handler timer = new Handler(Looper.getMainLooper());
    private final AtomicInteger workCount = new AtomicInteger();
    private final Map<String,TorrentInfo> active = new ConcurrentHashMap<>();
    private final Map<String,Long> finishing = new ConcurrentHashMap<>();
    private static final class PendingMetadata {final Sha1Hash hash;final long deadline=System.currentTimeMillis()+90000;PendingMetadata(Sha1Hash hash){this.hash=hash;}}
    private final Map<String,PendingMetadata> metadataRequests=new ConcurrentHashMap<>();
    private final Map<String,Integer> trackerFailures = new ConcurrentHashMap<>();

    private SessionManager engine() {
        if (stopping) throw new IllegalStateException("Service stopped");
        if (engine == null) {
            PhoneDiagnostics.stage(this, "starting native session");
            engine = new SessionManager();
            engine.addListener(new AlertListener() {
                public int[] types() {return new int[]{AlertType.CACHE_FLUSHED.swig(), AlertType.TRACKER_ERROR.swig(), AlertType.METADATA_RECEIVED.swig(), AlertType.SAVE_RESUME_DATA.swig(), AlertType.METADATA_FAILED.swig(), AlertType.SAVE_RESUME_DATA_FAILED.swig()};}
                public void alert(Alert<?> alert) {
                    if (stopping) return;
                    TorrentHandle handle = ((TorrentAlert<?>)alert).handle();
                    if (handle == null || !handle.isValid()) return;
                    for(String id:metadataRequests.keySet()) {
                        PendingMetadata pending=metadataRequests.get(id);
                        if(pending==null || !pending.hash.equals(handle.infoHash()))continue;
                        if(alert.type()==AlertType.METADATA_RECEIVED)handle.saveResumeData(TorrentHandle.SAVE_INFO_DICT);
                        if(alert.type()==AlertType.SAVE_RESUME_DATA) {
                            byte[] bytes=Vectors.byte_vector2bytes(libtorrent.write_torrent_file_buf_ex(((SaveResumeDataAlert)alert).params().swig()));
                            try {worker.execute(()->metadataReady(id,handle,bytes));}catch(RejectedExecutionException ignored){}
                        }
                        if(alert.type()==AlertType.METADATA_FAILED || alert.type()==AlertType.SAVE_RESUME_DATA_FAILED) {
                            try {worker.execute(()->metadataFailed(id,"Could not fetch file details. Your link stays saved; retry or import its .torrent file."));}catch(RejectedExecutionException ignored){}
                        }
                    }
                    for (String id : active.keySet()) {
                        TorrentInfo ti = active.get(id);
                        if (ti == null || !ti.infoHash().equals(handle.infoHash())) continue;
                        if (alert.type() == AlertType.TRACKER_ERROR) trackerFailures.merge(id, 1, Integer::sum);
                        if (alert.type() == AlertType.CACHE_FLUSHED && finishing.containsKey(id)) {
                            try {worker.execute(() -> finish(id, handle, ti));} catch (RejectedExecutionException ignored) {}
                        }
                    }
                }
            });
            SettingsPack settings = new SettingsPack();
            settings.downloadRateLimit(0);
            settings.uploadRateLimit(0);
            settings.setBoolean(settings_pack.bool_types.enable_dht.swigValue(), true);
            settings.setBoolean(settings_pack.bool_types.enable_lsd.swigValue(), true);
            engine.start(new SessionParams(settings));
            engine.resume();
            PhoneDiagnostics.stage(this, "native session ready");
        }
        return engine;
    }

    @Override public void onCreate() {
        super.onCreate();
        running = true;
        PhoneDiagnostics.stage(this, "starting foreground service");
        NotificationManager nm = (NotificationManager)getSystemService(NOTIFICATION_SERVICE);
        nm.createNotificationChannel(new NotificationChannel("phone-downloads", "Harbor downloads", NotificationManager.IMPORTANCE_LOW));
        try {
            // Promote immediately, before disk recovery or native work.
            startForeground(7, notification("Preparing your saved torrent…"));
        } catch (RuntimeException error) {
            PhoneDiagnostics.failure(this, "foreground service rejected", error);
            stopping = true;
            stopSelf();
            return;
        }
        wakeLock = ((PowerManager)getSystemService(POWER_SERVICE)).newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "Harbor:PhoneTorrent");
        wakeLock.acquire(6L*60*60*1000);
        JSONArray records = PhoneStore.list(this);
        for (int i=0; i<records.length(); i++) {
            JSONObject r = records.optJSONObject(i);
            if (r != null && ("active".equals(r.optString("state")) || "fetching".equals(r.optString("state")))) {
                PhoneStore.update(this, r.optString("id"), "state", PhoneStore.metadata(this,r.optString("id")).exists()?"paused":"saved", "speed",0);
            }
        }
        timer.postDelayed(poll,1000);
    }

    private Notification notification(String message) {
        PendingIntent open = PendingIntent.getActivity(this,0,new Intent(this,TorrentActivity.class),PendingIntent.FLAG_IMMUTABLE|PendingIntent.FLAG_UPDATE_CURRENT);
        return new Notification.Builder(this,"phone-downloads").setSmallIcon(android.R.drawable.stat_sys_download)
            .setContentTitle("Harbor · phone downloads").setContentText(message).setContentIntent(open).setOngoing(true).build();
    }

    @Override public int onStartCommand(Intent intent,int flags,int startId) {
        if (intent == null || stopping) {stopSelf(); return START_NOT_STICKY;}
        final String id=intent.getStringExtra("id"), action=intent.getAction();
        if (id == null || PhoneStore.get(this,id) == null) {stopSelf(); return START_NOT_STICKY;}
        workCount.incrementAndGet();
        try {
            worker.execute(() -> {
                try {
                    if (stopping) return;
                    if (IMPORT.equals(action)) {
                        PhoneDiagnostics.stage(this,"saving imported metadata only");
                        PhoneStore.ready(this,id,PhoneStore.readBounded(getContentResolver().openInputStream(intent.getData())));
                    } else if (FETCH.equals(action)) {
                        fetchMetadata(id);
                    } else if (DOWNLOAD.equals(action)) {
                        startDownload(id);
                    } else if (PAUSE.equals(action)) {
                        PhoneDiagnostics.stage(this,"pausing phone download");
                        finishing.remove(id);
                        TorrentInfo ti=active.remove(id);
                        if (ti!=null && engine!=null) {
                            TorrentHandle h=engine.find(ti.infoHash());
                            if (h!=null) {h.unsetFlags(TorrentFlags.AUTO_MANAGED);h.pause();h.flushCache();}
                        }
                        PhoneStore.update(this,id,"state","paused","speed",0);
                    }
                } catch (Throwable error) {
                    if (!stopping) fail(id,"download command failed",error);
                } finally {workCount.decrementAndGet();}
            });
        } catch (RejectedExecutionException error) {
            workCount.decrementAndGet();
            PhoneStore.update(this,id,"state","paused","speed",0,"error","The engine is stopping. Tap Download again.");
        }
        return START_NOT_STICKY;
    }

    private void fetchMetadata(String id) throws IOException {
        PhoneDiagnostics.stage(this,"fetching magnet metadata only");
        error_code ec=new error_code();
        add_torrent_params params=libtorrent.parse_magnet_uri(PhoneStore.get(this,id).optString("source"),ec);
        if(ec.value()!=0)throw new IOException("Invalid magnet link.");
        Sha1Hash hash=new Sha1Hash(params.getInfo_hashes().get_best());
        for(Map.Entry<String,TorrentInfo> entry:active.entrySet()) {
            if(hash.equals(entry.getValue().infoHash())) {
                PhoneStore.ready(this,id,PhoneStore.readBounded(new FileInputStream(PhoneStore.metadata(this,entry.getKey()))));return;
            }
        }
        for(PendingMetadata pending:metadataRequests.values())if(hash.equals(pending.hash))throw new IOException("File details are already being fetched for this torrent. Retry later.");
        File directory=new File(getCacheDir(),"metadata-"+id);directory.mkdirs();
        params.setSave_path(directory.getAbsolutePath());
        params.setFlags(params.getFlags().and_(TorrentFlags.AUTO_MANAGED.or_(TorrentFlags.PAUSED).inv()).or_(TorrentFlags.UPLOAD_MODE).or_(TorrentFlags.STOP_WHEN_READY));
        SessionManager session=engine();
        metadataRequests.put(id,new PendingMetadata(hash));
        PhoneStore.update(this,id,"state","fetching","error","");
        torrent_handle handle=session.swig().add_torrent(params,ec);
        if(ec.value()!=0 || handle==null || !handle.is_valid()){metadataRequests.remove(id);throw new IOException("Could not start metadata fetching.");}
        handle.resume();
    }
    private void metadataReady(String id,TorrentHandle handle,byte[] bytes) {
        if(stopping || !metadataRequests.containsKey(id))return;
        try {
            PhoneStore.ready(this,id,bytes);
            metadataRequests.remove(id);engine.remove(handle);
            PhoneDiagnostics.stage(this,"metadata saved; payload not started");
        }catch(Throwable error){metadataFailed(id,"Could not save torrent details. Retry or import its .torrent file.");PhoneDiagnostics.failure(this,"saving magnet details failed",error);}
    }
    private void metadataFailed(String id,String message) {
        PendingMetadata pending=metadataRequests.remove(id);
        if(pending==null)return;
        if(engine!=null){TorrentHandle h=engine.find(pending.hash);if(h!=null)engine.remove(h);}
        PhoneStore.update(this,id,"state","saved","speed",0,"error",message);
    }

    private void startDownload(String id) throws IOException {
        if (active.containsKey(id)) return; // Repeated taps must not add a second native task.
        PhoneDiagnostics.stage(this,"reading saved torrent metadata");
        PhoneStore.preparePayload(this,id);
        TorrentInfo ti=PhoneStore.info(this,id);
        PhoneStore.validateInfo(this,id,ti);
        for (Map.Entry<String,TorrentInfo> other:active.entrySet()) {
            if (ti.infoHash().equals(other.getValue().infoHash())) throw new IOException("This torrent is already downloading in another saved entry.");
        }
        File destination=PhoneStore.payload(this,id);destination.mkdirs();
        if (ti.totalSize()-PhoneStore.get(this,id).optLong("completed")>destination.getUsableSpace()-64L*1024*1024) throw new IOException("Not enough free space on your phone.");
        SessionManager session=engine();
        PhoneDiagnostics.stage(this,"adding explicit payload download");
        TorrentHandle h=session.find(ti.infoHash());
        if (h==null) {
            error_code ec=new error_code();
            add_torrent_params params=add_torrent_params.load_torrent_file(PhoneStore.metadata(this,id).getAbsolutePath(),ec);
            if (ec.value()!=0) throw new IOException("Could not read torrent metadata.");
            params.setSave_path(destination.getAbsolutePath());
            params.setFlags(params.getFlags().and_(TorrentFlags.PAUSED.or_(TorrentFlags.AUTO_MANAGED).or_(TorrentFlags.UPLOAD_MODE).or_(TorrentFlags.STOP_WHEN_READY).or_(TorrentFlags.DEFAULT_DONT_DOWNLOAD).inv()));
            byte_vector priorities=new byte_vector();
            for (int n=0;n<ti.numFiles();n++) priorities.add((byte)4);
            params.set_file_priorities(priorities);
            session.swig().async_add_torrent(params);
        } else {h.unsetFlags(TorrentFlags.AUTO_MANAGED);h.resume();}
        active.put(id,ti);
        PhoneStore.update(this,id,"state","active","error","");
        PhoneDiagnostics.stage(this,"phone download running");
    }

    private void fail(String id,String stage,Throwable error) {
        PhoneDiagnostics.failure(this,stage,error);
        finishing.remove(id);
        TorrentInfo ti=active.remove(id);
        if (ti!=null && engine!=null) {
            try {TorrentHandle h=engine.find(ti.infoHash());if(h!=null)h.pause();}catch(Exception ignored){}
        }
        PhoneStore.update(this,id,"state","error","speed",0,"error",error instanceof IOException?error.getMessage():"The download engine stopped this action. Open Diagnostics for its error details.");
    }

    private void finish(String id,TorrentHandle handle,TorrentInfo ti) {
        if (stopping || !finishing.containsKey(id) || !active.containsKey(id)) return;
        try {
            PhoneDiagnostics.stage(this,"flushing completed files");
            File root=PhoneStore.payload(this,id);
            for(int n=0;n<ti.numFiles();n++) {
                File f=new File(root,ti.files().filePath(n));
                if(f.isFile())try(RandomAccessFile flush=new RandomAccessFile(f,"rw")){flush.getFD().sync();}
            }
            engine.remove(handle);
            active.remove(id);finishing.remove(id);
            PhoneStore.update(this,id,"state","complete","completed",ti.totalSize(),"speed",0);
            PhoneDiagnostics.stage(this,"download complete and saved");
        } catch(Throwable error) {fail(id,"saving completed files failed",error);}
    }

    private void pollOnWorker() {
        if(stopping)return;
        for(String id:new ArrayList<>(metadataRequests.keySet())) {
            PendingMetadata pending=metadataRequests.get(id);
            if(pending!=null) {
                TorrentHandle h=engine.find(pending.hash);
                if(h!=null)PhoneStore.update(this,id,"engine_state",h.status().state().toString());
                if(System.currentTimeMillis()>pending.deadline)metadataFailed(id,"No peer supplied file details yet. Your link stays saved; retry or import its .torrent file.");
            }
        }
        for(String id:new ArrayList<>(active.keySet())) {
            try {
                TorrentInfo ti=active.get(id);
                TorrentHandle h=engine.find(ti.infoHash());
                if(h==null)continue;
                if(finishing.containsKey(id)) {
                    if(System.currentTimeMillis()-finishing.get(id)>30000)throw new IOException("Phone storage did not finish saving the file. Resume to retry.");
                    continue;
                }
                h.unsetFlags(TorrentFlags.AUTO_MANAGED);h.resume();
                TorrentStatus status=h.status();
                if(status.errorCode().getValue()!=0)throw new IOException("Torrent engine: "+status.errorCode().getMessage());
                PhoneStore.update(this,id,"completed",status.totalDone(),"speed",status.downloadPayloadRate(),"peers",status.numPeers(),"seeders",status.numSeeds(),"tracker_errors",trackerFailures.getOrDefault(id,0),"engine_state",status.state().toString());
                if(status.isFinished()) {
                    finishing.put(id,System.currentTimeMillis());h.pause();h.flushCache();
                    PhoneStore.update(this,id,"speed",0);
                }
            } catch(Throwable error) {if(!stopping)fail(id,"polling native download failed",error);}
        }
        timer.post(() -> {
            if(stopping)return;
            if(workCount.get()==0 && active.isEmpty() && metadataRequests.isEmpty()){stopForeground(true);stopSelf();return;}
            ((NotificationManager)getSystemService(NOTIFICATION_SERVICE)).notify(7,notification(active.isEmpty()?"Fetching file details only; payload has not started.":active.size()+" torrent(s) downloading to this phone."));
            timer.postDelayed(poll,1000);
        });
    }
    private final Runnable poll=() -> {
        if(stopping)return;
        try {worker.execute(this::pollOnWorker);}catch(RejectedExecutionException ignored){}
    };

    @Override public void onTimeout(int startId,int type) {
        for(String id:active.keySet())PhoneStore.update(this,id,"state","paused","speed",0,"error","Android paused the background service. Open Harbor and resume.");
        stopSelf();
    }
    @Override public void onDestroy() {
        running=false;stopping=true;timer.removeCallbacksAndMessages(null);
        worker.shutdownNow();
        if(wakeLock!=null && wakeLock.isHeld())wakeLock.release();
        for(String id:active.keySet())PhoneStore.update(this,id,"state","paused","speed",0);
        for(String id:metadataRequests.keySet())PhoneStore.update(this,id,"state","saved","speed",0);
        // Never delete the native session while an interrupted metadata/download worker still uses it.
        new Thread(() -> {
            try {
                while(!worker.awaitTermination(1,TimeUnit.SECONDS)) {}
                SessionManager retiring=engine;
                if(retiring!=null)retiring.stop();
                engine=null;
            }catch(Throwable error){PhoneDiagnostics.failure(this,"native shutdown failed",error);}
        },"Harbor-engine-stop").start();
        super.onDestroy();
    }
    @Override public IBinder onBind(Intent intent){return null;}
}
