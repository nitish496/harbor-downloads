package cc.harbor.personal;
import android.content.*;
import android.database.*;
import android.net.Uri;
import android.os.ParcelFileDescriptor;
import android.provider.OpenableColumns;
import android.webkit.MimeTypeMap;
import java.io.*;
import java.util.*;
public final class LocalFileProvider extends ContentProvider {
 @Override public boolean onCreate(){return true;}
 private File file(Uri uri)throws FileNotFoundException{try{java.util.List<String> parts=uri.getPathSegments();if(parts.size()!=2)throw new IOException();return PhoneStore.completedFile(getContext(),parts.get(0),Integer.parseInt(parts.get(1)));}catch(Exception e){throw new FileNotFoundException("File is not available.");}}
 @Override public String getType(Uri uri){try{String name=file(uri).getName();int dot=name.lastIndexOf('.');String type=dot<0?null:MimeTypeMap.getSingleton().getMimeTypeFromExtension(name.substring(dot+1).toLowerCase(Locale.ROOT));return type==null?"application/octet-stream":type;}catch(Exception e){return "application/octet-stream";}}
 @Override public Cursor query(Uri uri,String[] projection,String selection,String[] args,String order){try{File f=file(uri);MatrixCursor c=new MatrixCursor(new String[]{OpenableColumns.DISPLAY_NAME,OpenableColumns.SIZE});c.addRow(new Object[]{f.getName(),f.length()});return c;}catch(Exception e){return null;}}
 @Override public ParcelFileDescriptor openFile(Uri uri,String mode)throws FileNotFoundException{if(!"r".equals(mode))throw new FileNotFoundException("Read only.");return ParcelFileDescriptor.open(file(uri),ParcelFileDescriptor.MODE_READ_ONLY);}
 @Override public Uri insert(Uri uri,ContentValues v){throw new UnsupportedOperationException();}
 @Override public int delete(Uri uri,String s,String[] args){throw new UnsupportedOperationException();}
 @Override public int update(Uri uri,ContentValues v,String s,String[] args){throw new UnsupportedOperationException();}
}
