package cc.harbor.personal;
import android.content.Context;
import android.os.Environment;
import org.json.*;
import org.libtorrent4j.TorrentInfo;
import java.io.*;
import java.util.*;

public final class PhoneStore {
 private PhoneStore(){}
 public static synchronized JSONArray list(Context c){try{return new JSONArray(c.getSharedPreferences("phone-torrents",0).getString("records","[]"));}catch(Exception e){return new JSONArray();}}
 public static synchronized JSONObject get(Context c,String id){JSONArray a=list(c);for(int i=0;i<a.length();i++){JSONObject r=a.optJSONObject(i);if(r!=null&&id.equals(r.optString("id")))return r;}return null;}
 public static synchronized String create(Context c,String source){String id=UUID.randomUUID().toString();try{JSONArray a=list(c);JSONObject r=new JSONObject();r.put("id",id).put("source",source).put("name","Saved torrent").put("state","saved").put("completed",0).put("total",0).put("speed",0).put("storage","internal");a.put(r);save(c,a);return id;}catch(Exception e){throw new IllegalStateException(e);}}
 public static synchronized void update(Context c,String id,Object... fields){JSONArray a=list(c);for(int i=0;i<a.length();i++){JSONObject r=a.optJSONObject(i);if(r!=null&&id.equals(r.optString("id"))){try{for(int k=0;k<fields.length;k+=2)r.put((String)fields[k],fields[k+1]);}catch(Exception e){throw new IllegalStateException(e);}break;}}save(c,a);}
 private static void save(Context c,JSONArray a){if(!c.getSharedPreferences("phone-torrents",0).edit().putString("records",a.toString()).commit())throw new IllegalStateException("Could not save torrent records.");}
 private static void validateId(String id){if(id==null||!id.matches("[a-f0-9-]{36}"))throw new IllegalArgumentException("Unknown torrent.");}
 public static File metadata(Context c,String id){validateId(id);File d=new File(c.getFilesDir(),"torrent-metadata");d.mkdirs();return new File(d,id+".torrent");}
 public static File payload(Context c,String id){validateId(id);JSONObject record=get(c,id);if(record!=null&&"internal".equals(record.optString("storage"))){File root=new File(c.getFilesDir(),"Downloads");root.mkdirs();return new File(root,id);}File root=c.getExternalFilesDir(Environment.DIRECTORY_DOWNLOADS);if(root==null)root=new File(c.getFilesDir(),"Downloads");return new File(root,id);}
 public static void preparePayload(Context c,String id){JSONObject record=get(c,id);if(record!=null&&!"internal".equals(record.optString("storage"))&&!"complete".equals(record.optString("state")))update(c,id,"storage","internal","completed",0,"speed",0);}
 public static TorrentInfo info(Context c,String id){return new TorrentInfo(metadata(c,id));}
 public static void validateInfo(Context c,String id,TorrentInfo ti)throws IOException{
  if(!ti.isValid()||ti.numFiles()<1)throw new IOException("Invalid torrent metadata.");
  File root=payload(c,id);String prefix=root.getCanonicalPath()+File.separator;
  for(int i=0;i<ti.numFiles();i++){String p=ti.files().filePath(i);if(ti.files().fileFlags(i).and_(org.libtorrent4j.FileStorage.FLAG_SYMLINK).non_zero())throw new IOException("Symbolic-link torrents are not supported.");if(new File(p).isAbsolute()||p.contains("\u0000")||!new File(root,p).getCanonicalPath().startsWith(prefix))throw new IOException("Unsafe torrent file path.");}
 }
 public static File completedFile(Context c,String id,int index)throws IOException{
  JSONObject r=get(c,id);if(r==null||!"complete".equals(r.optString("state")))throw new IOException("File is not complete.");TorrentInfo ti=info(c,id);if(index<0||index>=ti.numFiles())throw new IOException("File not found.");File root=payload(c,id);File f=new File(root,ti.files().filePath(index));if(!f.getCanonicalPath().startsWith(root.getCanonicalPath()+File.separator)||!f.isFile())throw new IOException("File not found.");return f;
 }
 public static byte[] readBounded(InputStream stream)throws IOException{try(InputStream in=stream;ByteArrayOutputStream out=new ByteArrayOutputStream()){byte[] b=new byte[8192];int n;while((n=in.read(b))!=-1){if(out.size()+n>4*1024*1024)throw new IOException("Torrent metadata is larger than 4 MB. Payload downloads are not capped.");out.write(b,0,n);}return out.toByteArray();}}
 public static void ready(Context c,String id,byte[] bytes)throws IOException{TorrentInfo ti=new TorrentInfo(bytes);validateInfo(c,id,ti);try(FileOutputStream out=new FileOutputStream(metadata(c,id))){out.write(bytes);}update(c,id,"name",ti.name(),"total",ti.totalSize(),"state","ready","error","","completed",0,"speed",0);}
}
