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

/** All engine commands, polling and file finalization run on one worker thread. */
public final class PhoneTorrentService extends Service {
    public static volatile boolean running = false;
    public static final String FETCH = "fetch", IMPORT = "import", DOWNLOAD = "download", PAUSE = "pause", DELETE = "delete", PRIORITIES = "priorities";
    private static final long METADATA_WINDOW = 5 * 60 * 1000;
    private static final long WAKE_WINDOW = 10 * 60 * 1000; // renewed every second while downloads run

    /** Same long-running public trackers as the Mac engine. Never added to private torrents. */
    static final String[] TRACKERS = {
        "udp://tracker.opentrackr.org:1337/announce", "udp://open.demonii.com:1337/announce", "udp://open.stealth.si:80/announce",
        "udp://tracker.torrent.eu.org:451/announce", "udp://exodus.desync.com:6969/announce", "udp://explodie.org:6969/announce",
        "udp://tracker.dler.org:6969/announce", "udp://tracker.theoks.net:6969/announce", "udp://opentracker.io:6969/announce",
        "udp://tracker-udp.gbitt.info:80/announce", "udp://tracker.qu.ax:6969/announce", "udp://tracker.tiny-vps.com:6969/announce",
        "udp://p4p.arenabg.com:1337/announce", "udp://tracker1.bt.moack.co.kr:80/announce", "udp://isk.richardsw.club:6969/announce",
        "udp://tracker.bittor.pw:1337/announce", "udp://retracker01-msk-virt.corbina.net:80/announce", "udp://bt.ktrackers.com:6666/announce",
        "udp://tracker.openbittorrent.com:6969/announce", "https://tracker.tamersunion.org:443/announce", "http://tracker.openbittorrent.com:80/announce",
    };

    private volatile boolean stopping;
    private volatile SessionManager engine;
    private PowerManager.WakeLock wakeLock;
    private final ExecutorService worker = Executors.newSingleThreadExecutor();
    private final Handler timer = new Handler(Looper.getMainLooper());
    private final AtomicInteger workCount = new AtomicInteger();
    private final Map<String, TorrentInfo> active = new ConcurrentHashMap<>();
    private final Map<String, Long> finishing = new ConcurrentHashMap<>();
    private static final class PendingMetadata { final Sha1Hash hash; final long deadline = System.currentTimeMillis() + METADATA_WINDOW; PendingMetadata(Sha1Hash hash) { this.hash = hash; } }
    private final Map<String, PendingMetadata> metadataRequests = new ConcurrentHashMap<>();
    private final Map<String, Integer> trackerFailures = new ConcurrentHashMap<>();
    private long lastSpeed;
    private int lastStartId;
    private static final class PendingDeletion {
        final Sha1Hash hash;
        final CountDownLatch finished = new CountDownLatch(1);
        PendingDeletion(Sha1Hash hash) { this.hash = hash; }
    }
    private volatile PendingDeletion pendingDeletion;

    private SessionManager engine() {
        if (stopping) throw new IllegalStateException("Service stopped");
        if (engine == null) {
            PhoneDiagnostics.stage(this, "starting native session");
            engine = new SessionManager();
            engine.addListener(new AlertListener() {
                public int[] types() { return new int[]{AlertType.CACHE_FLUSHED.swig(), AlertType.TRACKER_ERROR.swig(), AlertType.METADATA_RECEIVED.swig(), AlertType.SAVE_RESUME_DATA.swig(), AlertType.METADATA_FAILED.swig(), AlertType.SAVE_RESUME_DATA_FAILED.swig(), AlertType.TORRENT_DELETED.swig(), AlertType.TORRENT_DELETE_FAILED.swig()}; }
                public void alert(Alert<?> alert) {
                    PendingDeletion deletion = pendingDeletion;
                    if (deletion != null) {
                        InfoHash hashes = null;
                        if (alert instanceof TorrentDeletedAlert) hashes = ((TorrentDeletedAlert) alert).getInfoHashes();
                        if (alert instanceof TorrentDeleteFailedAlert) hashes = ((TorrentDeleteFailedAlert) alert).getInfoHashes();
                        if (hashes != null && deletion.hash.equals(hashes.getBest())) deletion.finished.countDown();
                    }
                    if (stopping || !(alert instanceof TorrentAlert)) return;
                    TorrentHandle handle = ((TorrentAlert<?>) alert).handle();
                    if (handle == null || !handle.isValid()) return;
                    for (String id : metadataRequests.keySet()) {
                        PendingMetadata pending = metadataRequests.get(id);
                        if (pending == null || !pending.hash.equals(handle.infoHash())) continue;
                        if (alert.type() == AlertType.METADATA_RECEIVED) handle.saveResumeData(TorrentHandle.SAVE_INFO_DICT);
                        if (alert.type() == AlertType.SAVE_RESUME_DATA) {
                            byte[] bytes = Vectors.byte_vector2bytes(libtorrent.write_torrent_file_buf_ex(((SaveResumeDataAlert) alert).params().swig()));
                            submit(() -> metadataReady(id, handle, bytes));
                        }
                        if (alert.type() == AlertType.METADATA_FAILED || alert.type() == AlertType.SAVE_RESUME_DATA_FAILED)
                            submit(() -> metadataFailed(id, "Couldn’t read this torrent’s file list. Retry, or import its .torrent file."));
                    }
                    for (String id : active.keySet()) {
                        TorrentInfo ti = active.get(id);
                        if (ti == null || !ti.infoHash().equals(handle.infoHash())) continue;
                        if (alert.type() == AlertType.TRACKER_ERROR) trackerFailures.merge(id, 1, Integer::sum);
                        if (alert.type() == AlertType.CACHE_FLUSHED && finishing.containsKey(id)) submit(() -> finish(id, handle, ti));
                    }
                }
            });
            SettingsPack s = new SettingsPack();
            s.downloadRateLimit(0);
            s.uploadRateLimit(0);
            // Discovery: DHT with several bootstrap routers, local peers, and port mapping so peers can reach us.
            s.setBoolean(settings_pack.bool_types.enable_dht.swigValue(), true);
            s.setBoolean(settings_pack.bool_types.enable_lsd.swigValue(), true);
            s.setBoolean(settings_pack.bool_types.enable_upnp.swigValue(), true);
            s.setBoolean(settings_pack.bool_types.enable_natpmp.swigValue(), true);
            s.setString(settings_pack.string_types.dht_bootstrap_nodes.swigValue(), "dht.libtorrent.org:25401,router.bittorrent.com:6881,dht.transmissionbt.com:6881,router.utorrent.com:6881");
            s.setBoolean(settings_pack.bool_types.announce_to_all_trackers.swigValue(), true);
            s.setBoolean(settings_pack.bool_types.announce_to_all_tiers.swigValue(), true);
            // Throughput: more peers and faster connection ramp-up, within a phone's limits.
            s.connectionsLimit(200);
            s.setInteger(settings_pack.int_types.connection_speed.swigValue(), 30);
            s.setInteger(settings_pack.int_types.torrent_connect_boost.swigValue(), 30);
            s.setInteger(settings_pack.int_types.max_peerlist_size.swigValue(), 3000);
            s.setInteger(settings_pack.int_types.peer_connect_timeout.swigValue(), 10);
            s.activeDownloads(4);
            s.activeSeeds(2);
            s.activeLimit(8);
            engine.start(new SessionParams(s));
            engine.resume();
            PhoneDiagnostics.stage(this, "native session ready");
        }
        return engine;
    }

    private void submit(Runnable r) { try { worker.execute(r); } catch (RejectedExecutionException ignored) {} }

    /** Appends public trackers that the torrent doesn't already have. */
    static void addTrackers(add_torrent_params params) {
        string_vector existing = params.getTrackers();
        Set<String> have = new HashSet<>();
        for (int i = 0; i < existing.size(); i++) have.add(existing.get(i));
        string_vector all = new string_vector();
        int_vector tiers = new int_vector();
        int_vector oldTiers = params.getTracker_tiers();
        for (int i = 0; i < existing.size(); i++) { all.add(existing.get(i)); tiers.add(i < oldTiers.size() ? oldTiers.get(i) : 0); }
        for (String t : TRACKERS) if (have.add(t)) { all.add(t); tiers.add(10); }
        params.setTrackers(all);
        params.setTracker_tiers(tiers);
    }

    @Override public void onCreate() {
        super.onCreate();
        running = true;
        PhoneDiagnostics.stage(this, "starting foreground service");
        NotificationManager nm = (NotificationManager) getSystemService(NOTIFICATION_SERVICE);
        nm.createNotificationChannel(new NotificationChannel("phone-downloads", "Downloads", NotificationManager.IMPORTANCE_LOW));
        try {
            startForeground(7, notification("Preparing…"));
        } catch (RuntimeException error) {
            PhoneDiagnostics.failure(this, "foreground service rejected", error);
            stopping = true;
            stopSelf();
            return;
        }
        wakeLock = ((PowerManager) getSystemService(POWER_SERVICE)).newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "Harbor:PhoneTorrent");
        wakeLock.setReferenceCounted(false);
        wakeLock.acquire(WAKE_WINDOW);
        JSONArray records = PhoneStore.list(this);
        for (int i = 0; i < records.length(); i++) {
            JSONObject r = records.optJSONObject(i);
            if (r != null && ("active".equals(r.optString("state")) || "fetching".equals(r.optString("state"))))
                PhoneStore.update(this, r.optString("id"), "state", r.optBoolean("has_meta") ? "paused" : "saved", "speed", 0);
        }
        timer.postDelayed(poll, 1000);
    }

    private Notification notification(String message) {
        PendingIntent open = PendingIntent.getActivity(this, 0, new Intent(this, TorrentActivity.class), PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
        return new Notification.Builder(this, "phone-downloads").setSmallIcon(android.R.drawable.stat_sys_download)
                .setContentTitle("Harbor").setContentText(message).setContentIntent(open).setOngoing(true).setColor(PhoneUi.ACCENT).build();
    }

    @Override public int onStartCommand(Intent intent, int flags, int startId) {
        lastStartId = startId;
        if (intent == null || stopping) { stopSelf(startId); return START_NOT_STICKY; }
        final String id = intent.getStringExtra("id"), action = intent.getAction();
        final boolean deleteFiles = intent.getBooleanExtra("deleteFiles", true);
        if (id == null || PhoneStore.get(this, id) == null) { if (workCount.get() == 0 && active.isEmpty() && metadataRequests.isEmpty()) stopSelf(startId); return START_NOT_STICKY; }
        workCount.incrementAndGet();
        try {
            worker.execute(() -> {
                try {
                    if (stopping) return;
                    if (IMPORT.equals(action)) {
                        PhoneDiagnostics.stage(this, "saving imported metadata only");
                        PhoneStore.ready(this, id, PhoneStore.readBounded(getContentResolver().openInputStream(intent.getData())));
                        JSONObject r = PhoneStore.get(this, id);
                        if (r != null && "ready".equals(r.optString("state"))) startDownload(id);
                    } else if (FETCH.equals(action)) fetchMetadata(id);
                    else if (DOWNLOAD.equals(action)) startDownload(id);
                    else if (PAUSE.equals(action)) pause(id, "paused");
                    else if (PRIORITIES.equals(action)) applyPriorities(id);
                    else if (DELETE.equals(action)) delete(id, deleteFiles);
                } catch (Throwable error) {
                    if (!stopping) fail(id, "download command failed", error);
                } finally { workCount.decrementAndGet(); }
            });
        } catch (RejectedExecutionException error) {
            workCount.decrementAndGet();
            PhoneStore.update(this, id, "state", "paused", "speed", 0, "error", "Harbor was closing. Tap Resume.");
        }
        return START_NOT_STICKY;
    }

    private TorrentHandle handleFor(String id) {
        TorrentInfo ti = active.get(id);
        if (ti != null && engine != null) return engine.find(ti.infoHash());
        PendingMetadata pending = metadataRequests.get(id);
        if (pending != null && engine != null) return engine.find(pending.hash);
        return null;
    }

    private void pause(String id, String state) {
        PhoneDiagnostics.stage(this, "pausing phone download");
        if (metadataRequests.containsKey(id)) { metadataFailed(id, ""); return; } // stop fetching details; stays saved
        finishing.remove(id);
        TorrentInfo ti = active.remove(id);
        if (ti != null && engine != null) {
            TorrentHandle h = engine.find(ti.infoHash());
            if (h != null) { h.unsetFlags(TorrentFlags.AUTO_MANAGED); h.pause(); h.flushCache(); }
        }
        PhoneStore.update(this, id, "state", state, "speed", 0, "upload", 0);
    }

    private void delete(String id, boolean deleteFiles) throws IOException {
        PhoneDiagnostics.stage(this, "removing torrent");
        finishing.remove(id);
        TorrentHandle h = handleFor(id);
        if (h == null && engine != null) {
            // A paused download keeps its handle in the session; find it by info hash, unless that handle belongs to another entry.
            JSONObject r = PhoneStore.get(this, id);
            String hash = r == null ? "" : r.optString("hash");
            if (hash.matches("[0-9a-f]{40}")) h = engine.find(Sha1Hash.parseHex(hash));
            if (h != null && h.isValid() && !savesTo(h, PhoneStore.payload(this, id))) h = null;
        }
        active.remove(id);
        metadataRequests.remove(id);
        if (h != null && h.isValid()) {
            if (deleteFiles) {
                // Removal is asynchronous: wait for the engine's last writes, or they recreate the folder deleted below.
                PendingDeletion deletion = new PendingDeletion(new Sha1Hash(h.swig().info_hashes().get_best()));
                pendingDeletion = deletion;
                try {
                    engine.remove(h, SessionHandle.DELETE_FILES);
                    if (!deletion.finished.await(5, TimeUnit.SECONDS))
                        throw new IOException("The engine is still removing this download. Try deleting it again.");
                } catch (InterruptedException closing) {
                    Thread.currentThread().interrupt();
                    throw new IOException("Deleting this download was interrupted. Try again.", closing);
                } finally {
                    pendingDeletion = null;
                }
            } else engine.remove(h);
        }
        PhoneStore.delete(this, id, deleteFiles);
    }

    private static boolean savesTo(TorrentHandle h, File directory) {
        return new File(h.savePath()).getAbsoluteFile().equals(directory.getAbsoluteFile());
    }

    private void fetchMetadata(String id) throws IOException {
        if (!PhoneStore.get(this, id).optString("source").startsWith("magnet:")) throw new IOException("This .torrent file couldn’t be read. Delete this entry and open the file again.");
        PhoneDiagnostics.stage(this, "fetching magnet metadata only");
        error_code ec = new error_code();
        add_torrent_params params = libtorrent.parse_magnet_uri(PhoneStore.get(this, id).optString("source"), ec);
        if (ec.value() != 0) throw new IOException("That magnet link isn’t valid.");
        Sha1Hash hash = new Sha1Hash(params.getInfo_hashes().get_best());
        for (Map.Entry<String, TorrentInfo> entry : active.entrySet()) {
            if (hash.equals(entry.getValue().infoHash())) { PhoneStore.ready(this, id, PhoneStore.readBounded(new FileInputStream(PhoneStore.metadata(this, entry.getKey())))); return; }
        }
        for (PendingMetadata pending : metadataRequests.values()) if (hash.equals(pending.hash)) throw new IOException("This torrent’s details are already being fetched.");
        addTrackers(params);
        File directory = new File(getCacheDir(), "metadata-" + id); directory.mkdirs();
        params.setSave_path(directory.getAbsolutePath());
        params.setFlags(params.getFlags().and_(TorrentFlags.AUTO_MANAGED.or_(TorrentFlags.PAUSED).inv()).or_(TorrentFlags.UPLOAD_MODE).or_(TorrentFlags.STOP_WHEN_READY));
        SessionManager session = engine();
        metadataRequests.put(id, new PendingMetadata(hash));
        PhoneStore.update(this, id, "state", "fetching", "error", "", "fetch_started", System.currentTimeMillis());
        torrent_handle handle = session.swig().add_torrent(params, ec);
        if (ec.value() != 0 || handle == null || !handle.is_valid()) { metadataRequests.remove(id); throw new IOException("Couldn’t start fetching torrent details."); }
        handle.resume();
    }
    private void metadataReady(String id, TorrentHandle handle, byte[] bytes) {
        if (stopping || !metadataRequests.containsKey(id)) return;
        try {
            PhoneStore.ready(this, id, bytes);
            metadataRequests.remove(id);
            engine.remove(handle);
            PhoneDiagnostics.stage(this, "metadata saved");
            // Unless the owner asked to pick files first, go straight to downloading.
            JSONObject r = PhoneStore.get(this, id);
            if (r != null && "ready".equals(r.optString("state")) && r.optBoolean("auto_start", true)) startDownload(id);
        } catch (Throwable error) {
            metadataFailed(id, "Couldn’t save this torrent’s details. Retry, or import its .torrent file.");
            PhoneDiagnostics.failure(this, "saving magnet details failed", error);
        }
    }
    private void metadataFailed(String id, String message) {
        PendingMetadata pending = metadataRequests.remove(id);
        if (pending == null) return;
        if (engine != null) { TorrentHandle h = engine.find(pending.hash); if (h != null) engine.remove(h); }
        PhoneStore.update(this, id, "state", "saved", "speed", 0, "error", message);
    }

    private Priority[] priorities(String id, int count) {
        boolean[] selected = PhoneStore.readSelection(this, id, count);
        Priority[] out = new Priority[count];
        boolean any = false;
        for (int i = 0; i < count; i++) { out[i] = selected[i] ? Priority.DEFAULT : Priority.IGNORE; any |= selected[i]; }
        if (!any) Arrays.fill(out, Priority.DEFAULT);
        return out;
    }
    private long selectedSize(TorrentInfo ti, Priority[] p) {
        long n = 0;
        for (int i = 0; i < p.length; i++) if (p[i] != Priority.IGNORE) n += ti.files().fileSize(i);
        return n;
    }
    private void applyPriorities(String id) {
        TorrentInfo ti = active.get(id);
        if (ti == null || engine == null) return;
        TorrentHandle h = engine.find(ti.infoHash());
        if (h == null) return;
        Priority[] p = priorities(id, ti.numFiles());
        h.prioritizeFiles(p);
        PhoneStore.update(this, id, "total", selectedSize(ti, p));
    }

    private void startDownload(String id) throws IOException {
        if (active.containsKey(id)) return; // repeated taps must not add a second native task
        PhoneDiagnostics.stage(this, "reading saved torrent metadata");
        PhoneStore.preparePayload(this, id);
        TorrentInfo ti = PhoneStore.info(this, id);
        PhoneStore.validateInfo(this, id, ti);
        for (Map.Entry<String, TorrentInfo> other : active.entrySet())
            if (ti.infoHash().equals(other.getValue().infoHash())) throw new IOException("This torrent is already downloading in another entry.");
        File destination = PhoneStore.payload(this, id); destination.mkdirs();
        Priority[] p = priorities(id, ti.numFiles());
        long wanted = selectedSize(ti, p);
        if (wanted - PhoneStore.get(this, id).optLong("completed") > destination.getUsableSpace() - 64L * 1024 * 1024) throw new IOException("Not enough free space on this phone for the selected files.");
        SessionManager session = engine();
        PhoneDiagnostics.stage(this, "adding payload download");
        TorrentHandle h = session.find(ti.infoHash());
        // A paused duplicate entry keeps a handle that saves into its own folder; this entry needs its own.
        if (h != null && !savesTo(h, destination)) { session.remove(h); h = null; }
        if (h == null) {
            error_code ec = new error_code();
            add_torrent_params params = add_torrent_params.load_torrent_file(PhoneStore.metadata(this, id).getAbsolutePath(), ec);
            if (ec.value() != 0) throw new IOException("Couldn’t read this torrent’s details.");
            if (!ti.isPrivate()) addTrackers(params);
            params.setSave_path(destination.getAbsolutePath());
            params.setFlags(params.getFlags().and_(TorrentFlags.PAUSED.or_(TorrentFlags.AUTO_MANAGED).or_(TorrentFlags.UPLOAD_MODE).or_(TorrentFlags.STOP_WHEN_READY).or_(TorrentFlags.DEFAULT_DONT_DOWNLOAD).inv()));
            byte_vector bytes = new byte_vector();
            for (Priority priority : p) bytes.add(priority.swig());
            params.set_file_priorities(bytes);
            // Added before returning, so a pause or delete right after this finds the torrent.
            torrent_handle added = session.swig().add_torrent(params, ec);
            if (ec.value() != 0 || added == null || !added.is_valid()) throw new IOException("Couldn’t start this torrent.");
        } else {
            h.prioritizeFiles(p);
            h.unsetFlags(TorrentFlags.AUTO_MANAGED);
            h.resume();
        }
        active.put(id, ti);
        PhoneStore.update(this, id, "state", "active", "error", "", "total", wanted);
        PhoneDiagnostics.stage(this, "phone download running");
    }

    private void fail(String id, String stage, Throwable error) {
        PhoneDiagnostics.failure(this, stage, error);
        finishing.remove(id);
        TorrentInfo ti = active.remove(id);
        if (ti != null && engine != null) {
            try { TorrentHandle h = engine.find(ti.infoHash()); if (h != null) h.pause(); } catch (Exception ignored) {}
        }
        if (PhoneStore.get(this, id) != null)
            PhoneStore.update(this, id, "state", "error", "speed", 0, "error", error instanceof IOException ? error.getMessage() : "The download engine stopped this action. Settings → Diagnostics has details.");
    }

    private void finish(String id, TorrentHandle handle, TorrentInfo ti) {
        if (stopping || !finishing.containsKey(id) || !active.containsKey(id)) return;
        try {
            PhoneDiagnostics.stage(this, "flushing completed files");
            File root = PhoneStore.payload(this, id);
            Priority[] p = priorities(id, ti.numFiles());
            for (int n = 0; n < ti.numFiles(); n++) {
                if (p[n] == Priority.IGNORE) continue;
                File f = new File(root, ti.files().filePath(n));
                if (f.isFile()) try (RandomAccessFile flush = new RandomAccessFile(f, "rw")) { flush.getFD().sync(); }
            }
            engine.remove(handle);
            active.remove(id); finishing.remove(id);
            long total = selectedSize(ti, p);
            PhoneStore.update(this, id, "state", "complete", "completed", total, "total", total, "speed", 0, "upload", 0, "finished", System.currentTimeMillis());
            PhoneDiagnostics.stage(this, "download complete and saved");
        } catch (Throwable error) { fail(id, "saving completed files failed", error); }
    }

    private void pollOnWorker() {
        if (stopping) return;
        long total = 0;
        for (String id : new ArrayList<>(metadataRequests.keySet())) {
            PendingMetadata pending = metadataRequests.get(id);
            if (pending == null || engine == null) continue;
            TorrentHandle h = engine.find(pending.hash);
            if (h != null) { TorrentStatus st = h.status(); PhoneStore.update(this, id, "peers", st.numPeers(), "engine_state", st.state().toString()); }
            if (System.currentTimeMillis() > pending.deadline)
                metadataFailed(id, "No peer shared this torrent’s file list within 5 minutes. It stays saved — retry later, or import the .torrent file.");
        }
        for (String id : new ArrayList<>(active.keySet())) {
            try {
                TorrentInfo ti = active.get(id);
                if (ti == null || engine == null) continue;
                TorrentHandle h = engine.find(ti.infoHash());
                if (h == null) continue;
                if (finishing.containsKey(id)) {
                    if (System.currentTimeMillis() - finishing.get(id) > 30000) throw new IOException("Phone storage didn’t finish saving the file. Tap Resume to retry.");
                    continue;
                }
                h.unsetFlags(TorrentFlags.AUTO_MANAGED); h.resume();
                TorrentStatus status = h.status();
                if (status.errorCode().getValue() != 0) throw new IOException("Torrent engine: " + status.errorCode().getMessage());
                total += status.downloadPayloadRate();
                PhoneStore.update(this, id, "completed", status.totalWantedDone(), "total", status.totalWanted(), "speed", status.downloadPayloadRate(), "upload", status.uploadPayloadRate(),
                        "peers", status.numPeers(), "seeders", status.numSeeds(), "tracker_errors", trackerFailures.getOrDefault(id, 0), "engine_state", status.state().toString());
                if (status.isFinished()) {
                    finishing.put(id, System.currentTimeMillis()); h.pause(); h.flushCache();
                    PhoneStore.update(this, id, "speed", 0);
                }
            } catch (Throwable error) { if (!stopping) fail(id, "polling native download failed", error); }
        }
        final long speed = total;
        timer.post(() -> {
            if (stopping) return;
            if (workCount.get() == 0 && active.isEmpty() && metadataRequests.isEmpty()) {
                // False when a new command is already on its way: keep running so it isn't dropped.
                if (stopSelfResult(lastStartId)) { stopForeground(true); return; }
            }
            wakeLock.acquire(WAKE_WINDOW);
            if (speed != lastSpeed || speed == 0) {
                lastSpeed = speed;
                String text = active.isEmpty() ? "Fetching torrent details…" : active.size() + (active.size() == 1 ? " download" : " downloads") + " · " + TorrentActivity.bytes(speed) + "/s";
                ((NotificationManager) getSystemService(NOTIFICATION_SERVICE)).notify(7, notification(text));
            }
            timer.postDelayed(poll, 1000);
        });
    }
    private final Runnable poll = () -> { if (!stopping) submit(this::pollOnWorker); };

    @Override public void onTimeout(int startId, int type) {
        for (String id : active.keySet()) PhoneStore.update(this, id, "state", "paused", "speed", 0, "error", "Android paused background downloading. Open Harbor and tap Resume.");
        stopSelf();
    }
    @Override public void onDestroy() {
        running = false; stopping = true; timer.removeCallbacksAndMessages(null);
        worker.shutdownNow();
        if (wakeLock != null && wakeLock.isHeld()) wakeLock.release();
        for (String id : active.keySet()) if (PhoneStore.get(this, id) != null) PhoneStore.update(this, id, "state", "paused", "speed", 0);
        for (String id : metadataRequests.keySet()) if (PhoneStore.get(this, id) != null) PhoneStore.update(this, id, "state", "saved", "speed", 0);
        // Never destroy the native session while a worker task may still use it.
        new Thread(() -> {
            try {
                while (!worker.awaitTermination(1, TimeUnit.SECONDS)) {}
                SessionManager retiring = engine;
                if (retiring != null) retiring.stop();
                engine = null;
            } catch (Throwable error) { PhoneDiagnostics.failure(this, "native shutdown failed", error); }
        }, "Harbor-engine-stop").start();
        super.onDestroy();
    }
    @Override public IBinder onBind(Intent intent) { return null; }
}
