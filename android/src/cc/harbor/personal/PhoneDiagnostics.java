package cc.harbor.personal;

import android.app.ActivityManager;
import android.app.ApplicationExitInfo;
import android.content.Context;
import android.os.Build;
import android.system.Os;
import android.system.OsConstants;
import org.json.JSONArray;
import org.json.JSONObject;
import java.util.List;

/** Local report intentionally excludes magnets, tracker URLs, file names and credentials. */
public final class PhoneDiagnostics {
    private PhoneDiagnostics() {}
    public static final String VERSION = "1.0";
    public static void stage(Context c, String stage) {
        c.getSharedPreferences("phone-diagnostics", 0).edit().putString("stage", stage).commit();
    }
    public static void failure(Context c, String stage, Throwable error) {
        try {
            StringBuilder details = new StringBuilder(stage);
            for (Throwable t = error; t != null; t = t.getCause()) {
                details.append('\n').append(t.getClass().getName());
                // Frames identify code locations without copying possibly private exception messages.
                StackTraceElement[] frames = t.getStackTrace();
                for (int i = 0; i < Math.min(10, frames.length); i++) details.append("\n  at ").append(frames[i]);
            }
            c.getSharedPreferences("phone-diagnostics", 0).edit().putString("failure", details.toString()).commit();
        } catch (Throwable ignored) {}
    }
    public static String report(Context c) {
        StringBuilder out = new StringBuilder("Harbor " + VERSION + " phone diagnostics\n");
        out.append("Device: ").append(Build.MANUFACTURER).append(' ').append(Build.MODEL);
        out.append("\nAndroid: ").append(Build.VERSION.RELEASE).append(" / API ").append(Build.VERSION.SDK_INT);
        out.append("\nABI: ").append(java.util.Arrays.toString(Build.SUPPORTED_ABIS));
        out.append("\nPage size: ").append(Os.sysconf(OsConstants._SC_PAGESIZE));
        ActivityManager am = (ActivityManager)c.getSystemService(Context.ACTIVITY_SERVICE);
        ActivityManager.MemoryInfo memory = new ActivityManager.MemoryInfo();
        am.getMemoryInfo(memory);
        out.append("\nRAM: ").append(memory.totalMem / 1048576).append(" MB; available ").append(memory.availMem / 1048576).append(" MB");
        out.append("\nLast engine stage: ").append(c.getSharedPreferences("phone-diagnostics", 0).getString("stage", "not started"));
        out.append("\nLast caught error: ").append(c.getSharedPreferences("phone-diagnostics", 0).getString("failure", "none"));
        if (Build.VERSION.SDK_INT >= 30) {
            try {
                List<ApplicationExitInfo> exits = am.getHistoricalProcessExitReasons(c.getPackageName(), 0, 3);
                for (ApplicationExitInfo e : exits) {
                    out.append("\nPrevious process exit: reason=").append(e.getReason()).append(" status=").append(e.getStatus());
                    out.append("; last PSS=").append(e.getPss()).append(" KB; ").append(e.getDescription());
                }
            } catch (Exception ignored) {}
        }
        out.append("\nApp download/upload rate limits: 0 (unlimited); extra trackers: ").append(PhoneTorrentService.TRACKERS.length);
        JSONArray records = PhoneStore.list(c);
        for (int i = 0; i < Math.min(records.length(), 12); i++) {
            JSONObject r = records.optJSONObject(i);
            if (r == null) continue;
            out.append("\nTransfer ").append(i+1).append(": ").append(r.optString("state"));
            out.append("; bytes=").append(r.optLong("completed")).append('/').append(r.optLong("total"));
            out.append("; payload B/s=").append(r.optLong("speed"));
            out.append("; connected peers=").append(r.optInt("peers")).append(" seeders=").append(r.optInt("seeders"));
            out.append("; tracker failures=").append(r.optInt("tracker_errors"));
            out.append("; files=").append(r.optInt("file_count")).append(" private=").append(r.optBoolean("private"));
            out.append("; native state=").append(r.optString("engine_state", "not running"));
        }
        return out.toString();
    }
}
