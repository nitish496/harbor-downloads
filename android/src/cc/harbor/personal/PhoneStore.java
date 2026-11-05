package cc.harbor.personal;

import android.content.Context;
import android.content.SharedPreferences;
import android.os.Environment;
import org.json.*;
import org.libtorrent4j.TorrentInfo;
import java.io.*;
import java.nio.charset.StandardCharsets;
import java.util.*;

/**
 * Torrent records (small JSON in SharedPreferences) plus per-torrent sidecar files:
 * metadata (.torrent), file list (.files.json) and file selection (.sel).
 *
 * Progress fields change every second, so they are written with apply() (asynchronous) and only
 * when something actually changed; state transitions use commit() so they survive a process kill.
 * Large torrents' file lists live in their own file so the record stays tiny.
 */
public final class PhoneStore {
    private PhoneStore() {}
    private static final String PREFS = "phone-torrents";
    private static final Set<String> DURABLE = new HashSet<>(Arrays.asList("state", "name", "total", "error", "has_meta", "file_count", "private", "hash", "storage", "hidden", "choose_files"));

    private static SharedPreferences prefs(Context c) { return c.getSharedPreferences(PREFS, 0); }
    public static synchronized JSONArray list(Context c) {
        try { return new JSONArray(prefs(c).getString("records", "[]")); } catch (Exception e) { return new JSONArray(); }
    }
    public static synchronized JSONObject get(Context c, String id) {
        JSONArray a = list(c);
        for (int i = 0; i < a.length(); i++) { JSONObject r = a.optJSONObject(i); if (r != null && id.equals(r.optString("id"))) return r; }
        return null;
    }
    public static synchronized String create(Context c, String source, boolean chooseFiles) {
        String id = UUID.randomUUID().toString();
        try {
            JSONArray a = list(c);
            JSONObject r = new JSONObject();
            r.put("id", id).put("source", source).put("name", displayName(source)).put("state", "saved").put("completed", 0).put("total", 0)
                    .put("speed", 0).put("storage", "internal").put("has_meta", false).put("choose_files", chooseFiles).put("created", System.currentTimeMillis());
            a.put(r);
            save(c, a, true);
            return id;
        } catch (Exception e) { throw new IllegalStateException(e); }
    }
    /** The magnet's dn= name, so the list never shows a generic placeholder while metadata loads. */
    static String displayName(String source) {
        if (source == null || !source.startsWith("magnet:")) return "Imported torrent";
        try {
            for (String part : source.substring(source.indexOf('?') + 1).split("&")) {
                if (part.startsWith("dn=")) { String n = java.net.URLDecoder.decode(part.substring(3), "UTF-8").trim(); if (!n.isEmpty()) return n.length() > 200 ? n.substring(0, 200) : n; }
            }
        } catch (Exception ignored) {}
        return "Magnet link";
    }

    public static synchronized void update(Context c, String id, Object... fields) {
        JSONArray a = list(c);
        boolean changed = false, durable = false;
        for (int i = 0; i < a.length(); i++) {
            JSONObject r = a.optJSONObject(i);
            if (r == null || !id.equals(r.optString("id"))) continue;
            try {
                for (int k = 0; k + 1 < fields.length; k += 2) {
                    String key = (String) fields[k];
                    Object value = fields[k + 1];
                    Object old = r.opt(key);
                    if (old != null && value != null && String.valueOf(old).equals(String.valueOf(value))) continue;
                    if (old == null && value == null) continue;
                    r.put(key, value);
                    changed = true;
                    if (DURABLE.contains(key)) durable = true;
                }
            } catch (Exception e) { throw new IllegalStateException(e); }
            break;
        }
        if (changed) save(c, a, durable);
    }
    public static synchronized void remove(Context c, String id) {
        JSONArray a = list(c), out = new JSONArray();
        for (int i = 0; i < a.length(); i++) { JSONObject r = a.optJSONObject(i); if (r != null && !id.equals(r.optString("id"))) out.put(r); }
        save(c, out, true);
    }
    private static void save(Context c, JSONArray a, boolean durable) {
        SharedPreferences.Editor e = prefs(c).edit().putString("records", a.toString());
        if (durable) { if (!e.commit()) throw new IllegalStateException("Could not save torrent records."); }
        else e.apply();
    }

    private static void validateId(String id) { if (id == null || !id.matches("[a-f0-9-]{36}")) throw new IllegalArgumentException("Unknown torrent."); }
    private static File metaDir(Context c) { File d = new File(c.getFilesDir(), "torrent-metadata"); d.mkdirs(); return d; }
    public static File metadata(Context c, String id) { validateId(id); return new File(metaDir(c), id + ".torrent"); }
    public static File fileList(Context c, String id) { validateId(id); return new File(metaDir(c), id + ".files.json"); }
    public static File selection(Context c, String id) { validateId(id); return new File(metaDir(c), id + ".sel"); }
    public static File payload(Context c, String id) {
        validateId(id);
        JSONObject record = get(c, id);
        if (record != null && "internal".equals(record.optString("storage"))) { File root = new File(c.getFilesDir(), "Downloads"); root.mkdirs(); return new File(root, id); }
        File root = c.getExternalFilesDir(Environment.DIRECTORY_DOWNLOADS);
        if (root == null) root = new File(c.getFilesDir(), "Downloads");
        return new File(root, id);
    }
    public static void preparePayload(Context c, String id) {
        JSONObject record = get(c, id);
        if (record != null && !"internal".equals(record.optString("storage")) && !"complete".equals(record.optString("state"))) update(c, id, "storage", "internal", "completed", 0, "speed", 0);
    }
    public static TorrentInfo info(Context c, String id) { return new TorrentInfo(metadata(c, id)); }

    public static void validateInfo(Context c, String id, TorrentInfo ti) throws IOException {
        if (!ti.isValid() || ti.numFiles() < 1) throw new IOException("Invalid torrent metadata.");
        File root = payload(c, id);
        String prefix = root.getCanonicalPath() + File.separator;
        for (int i = 0; i < ti.numFiles(); i++) {
            String p = ti.files().filePath(i);
            if (ti.files().fileFlags(i).and_(org.libtorrent4j.FileStorage.FLAG_SYMLINK).non_zero()) throw new IOException("Symbolic-link torrents are not supported.");
            if (new File(p).isAbsolute() || p.contains("\u0000") || !new File(root, p).getCanonicalPath().startsWith(prefix)) throw new IOException("Unsafe torrent file path.");
        }
    }
    public static File completedFile(Context c, String id, int index) throws IOException {
        JSONObject r = get(c, id);
        if (r == null || !"complete".equals(r.optString("state"))) throw new IOException("File is not complete.");
        JSONArray files = readFileList(c, id);
        if (index < 0 || index >= files.length()) throw new IOException("File not found.");
        File root = payload(c, id);
        File f = new File(root, files.optJSONArray(index).optString(0));
        if (!f.getCanonicalPath().startsWith(root.getCanonicalPath() + File.separator) || !f.isFile()) throw new IOException("File not found.");
        return f;
    }
    public static byte[] readBounded(InputStream stream) throws IOException {
        try (InputStream in = stream; ByteArrayOutputStream out = new ByteArrayOutputStream()) {
            byte[] b = new byte[8192]; int n;
            while ((n = in.read(b)) != -1) { if (out.size() + n > 4 * 1024 * 1024) throw new IOException("This .torrent file is larger than 4 MB. (Downloads themselves have no size limit.)"); out.write(b, 0, n); }
            return out.toByteArray();
        }
    }

    /** Saves metadata and caches everything the UI needs, so the UI thread never parses torrents. */
    public static void ready(Context c, String id, byte[] bytes) throws IOException {
        TorrentInfo ti = new TorrentInfo(bytes);
        validateInfo(c, id, ti);
        try (FileOutputStream out = new FileOutputStream(metadata(c, id))) { out.write(bytes); }
        writeFileList(c, id, ti);
        JSONObject r = get(c, id);
        boolean choose = r != null && r.optBoolean("choose_files");
        update(c, id, "name", ti.name(), "total", ti.totalSize(), "state", choose && ti.numFiles() > 1 ? "choose" : "ready", "error", "", "completed", 0, "speed", 0,
                "has_meta", true, "file_count", ti.numFiles(), "private", ti.isPrivate(), "hash", ti.infoHash().toHex());
    }
    public static void writeFileList(Context c, String id, TorrentInfo ti) throws IOException {
        JSONArray files = new JSONArray();
        for (int i = 0; i < ti.numFiles(); i++) files.put(new JSONArray().put(ti.files().filePath(i)).put(ti.files().fileSize(i)));
        writeAtomic(fileList(c, id), files.toString().getBytes(StandardCharsets.UTF_8));
    }
    /** [[path, size], ...] — call off the UI thread. */
    public static JSONArray readFileList(Context c, String id) throws IOException {
        File f = fileList(c, id);
        if (!f.exists() && metadata(c, id).exists()) writeFileList(c, id, info(c, id)); // records saved by 0.5
        try (FileInputStream in = new FileInputStream(f)) {
            byte[] b = new byte[(int) Math.min(f.length(), 64L * 1024 * 1024)];
            int off = 0, n;
            while (off < b.length && (n = in.read(b, off, b.length - off)) > 0) off += n;
            return new JSONArray(new String(b, 0, off, StandardCharsets.UTF_8));
        } catch (JSONException e) { throw new IOException("File list is damaged.", e); }
    }
    /** One byte per file: 1 = download, 0 = skip. Missing file means "download everything". */
    public static boolean[] readSelection(Context c, String id, int count) {
        boolean[] out = new boolean[count];
        Arrays.fill(out, true);
        File f = selection(c, id);
        if (!f.exists()) return out;
        try (FileInputStream in = new FileInputStream(f)) {
            for (int i = 0; i < count; i++) { int b = in.read(); if (b < 0) break; out[i] = b != 0; }
        } catch (IOException ignored) {}
        return out;
    }
    public static void writeSelection(Context c, String id, boolean[] selected) throws IOException {
        byte[] b = new byte[selected.length];
        for (int i = 0; i < b.length; i++) b[i] = (byte) (selected[i] ? 1 : 0);
        writeAtomic(selection(c, id), b);
    }
    private static void writeAtomic(File target, byte[] bytes) throws IOException {
        File tmp = new File(target.getPath() + ".tmp");
        try (FileOutputStream out = new FileOutputStream(tmp)) { out.write(bytes); out.getFD().sync(); }
        if (!tmp.renameTo(target)) throw new IOException("Could not save " + target.getName());
    }

    /** Removes the record and its metadata; payload only when asked. Call off the UI thread. */
    public static void delete(Context c, String id, boolean deleteFiles) {
        if (deleteFiles) deleteTree(payload(c, id));
        metadata(c, id).delete(); fileList(c, id).delete(); selection(c, id).delete();
        deleteTree(new File(c.getCacheDir(), "metadata-" + id));
        remove(c, id);
    }
    static void deleteTree(File f) {
        if (f == null || !f.exists()) return;
        File[] children = f.isDirectory() ? f.listFiles() : null;
        if (children != null) for (File child : children) deleteTree(child);
        f.delete();
    }
    public static long usedBytes(File f) {
        if (f == null || !f.exists()) return 0;
        if (f.isFile()) return f.length();
        long n = 0; File[] children = f.listFiles();
        if (children != null) for (File child : children) n += usedBytes(child);
        return n;
    }
}
