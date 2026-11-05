package cc.harbor.personal;

import android.Manifest;
import android.app.*;
import android.content.*;
import android.content.pm.PackageManager;
import android.graphics.Typeface;
import android.net.Uri;
import android.os.*;
import android.text.InputType;
import android.text.TextUtils;
import android.view.*;
import android.view.inputmethod.InputMethodManager;
import android.widget.*;
import static cc.harbor.personal.PhoneUi.*;
import org.json.*;
import org.libtorrent4j.TorrentInfo;
import java.io.*;
import java.util.*;
import java.util.concurrent.*;

/**
 * Phone torrent client. Rendering rule: one card View per record id, updated in place once a second.
 * Nothing on the UI thread touches disk or native torrent code — that runs on {@link #io}.
 */
public final class TorrentActivity extends Activity {
    private static final int PICK_TORRENT = 21, EXPORT = 22;
    private static final String TRANSFERS = "transfers", LIBRARY = "library", SETTINGS = "settings";

    private final Handler ui = new Handler(Looper.getMainLooper());
    private final ExecutorService io = Executors.newSingleThreadExecutor();
    private final Map<String, Card> cards = new HashMap<>();
    private String screen = TRANSFERS, filter = "all", order = "", snapshot = "";
    private String exportId; private int exportIndex;
    private boolean pendingChooseFiles;
    private FrameLayout root;
    private LinearLayout list, chips, nav;
    private ScrollView scroll;
    private TextView title, speedPill, emptyTitle, emptyBody;
    private View empty, fab, menuButton;
    private LinearLayout settingsPanel;

    // ─── small builders ─────────────────────────────────────────────────────
    private int dp(float v) { return PhoneUi.dp(this, v); }
    private TextView text(String v, float size, int color, Typeface face) {
        TextView t = new TextView(this);
        t.setText(v); t.setTextSize(size); t.setTextColor(color); t.setTypeface(face); t.setIncludeFontPadding(false);
        return t;
    }
    private TextView button(String label, boolean primary, Runnable action) {
        TextView b = text(label, 14, primary ? ACCENT_INK : TEXT, SANS_MEDIUM);
        b.setGravity(Gravity.CENTER);
        b.setMinHeight(dp(46));
        b.setPadding(dp(18), 0, dp(18), 0);
        b.setBackground(primary ? touch(this, ACCENT, 12) : touchOutlined(this, SURFACE_2, LINE, 12));
        b.setClickable(true); b.setFocusable(true);
        b.setOnClickListener(v -> action.run());
        return b;
    }
    private FrameLayout iconButton(int kind, int fg, int bg, float size, String description, Runnable action) {
        FrameLayout f = new FrameLayout(this);
        f.setBackground(bg == 0 ? new android.graphics.drawable.RippleDrawable(android.content.res.ColorStateList.valueOf(0x22ffffff), null, surface(this, 0xffffffff, size / 2)) : touch(this, bg, size / 2));
        f.setContentDescription(description);
        f.setClickable(true); f.setFocusable(true);
        f.setOnClickListener(v -> action.run());
        Icon icon = new Icon(this, kind, fg);
        f.addView(icon, new FrameLayout.LayoutParams(dp(size * 0.46f), dp(size * 0.46f), Gravity.CENTER));
        return f;
    }
    private LinearLayout row() { LinearLayout l = new LinearLayout(this); l.setOrientation(LinearLayout.HORIZONTAL); l.setGravity(Gravity.CENTER_VERTICAL); return l; }
    private LinearLayout column() { LinearLayout l = new LinearLayout(this); l.setOrientation(LinearLayout.VERTICAL); return l; }
    private LinearLayout.LayoutParams lp(int w, int h) { return new LinearLayout.LayoutParams(w, h); }
    private LinearLayout.LayoutParams lp(int w, int h, float weight) { return new LinearLayout.LayoutParams(w, h, weight); }
    private void toast(String m) { ui.post(() -> Toast.makeText(this, m, Toast.LENGTH_SHORT).show()); }
    static String bytes(long n) {
        if (n < 1024) return Math.max(0, n) + " B";
        int p = Math.min(4, (int) (Math.log(n) / Math.log(1024)));
        return String.format(Locale.US, "%.1f %s", n / Math.pow(1024, p), new String[]{"B", "KB", "MB", "GB", "TB"}[p]);
    }
    static String eta(long seconds) {
        if (seconds <= 0) return "";
        if (seconds < 60) return seconds + "s left";
        long m = Math.round(seconds / 60.0);
        if (m < 60) return m + "m left";
        long h = m / 60;
        return h < 48 ? h + "h " + (m % 60) + "m left" : (h / 24) + "d left";
    }
    private static void setText(TextView t, CharSequence v) { if (!TextUtils.equals(t.getText(), v)) t.setText(v); }
    private static void show(View v, boolean visible) { int s = visible ? View.VISIBLE : View.GONE; if (v.getVisibility() != s) v.setVisibility(s); }

    // ─── lifecycle ──────────────────────────────────────────────────────────
    @Override public void onCreate(Bundle saved) {
        super.onCreate(saved);
        if (saved != null) { screen = saved.getString("screen", TRANSFERS); filter = saved.getString("filter", "all"); exportId = saved.getString("exportId"); exportIndex = saved.getInt("exportIndex"); }
        getWindow().setStatusBarColor(BG); getWindow().setNavigationBarColor(SURFACE);
        getWindow().getDecorView().setSystemUiVisibility(0);
        build();
        io.execute(this::migrate);
    }
    @Override protected void onResume() { super.onResume(); snapshot = ""; ui.post(tick); }
    @Override protected void onPause() { ui.removeCallbacks(tick); super.onPause(); }
    @Override protected void onSaveInstanceState(Bundle state) { state.putString("screen", screen); state.putString("filter", filter); state.putString("exportId", exportId); state.putInt("exportIndex", exportIndex); super.onSaveInstanceState(state); }
    @Override protected void onDestroy() { io.shutdown(); super.onDestroy(); }
    private final Runnable tick = new Runnable() { public void run() { render(); ui.postDelayed(this, 1000); } };

    /** Records from 0.5 lack cached metadata fields; fill them once, off the UI thread. */
    private void migrate() {
        JSONArray records = PhoneStore.list(this);
        for (int i = 0; i < records.length(); i++) {
            JSONObject r = records.optJSONObject(i);
            if (r == null || r.has("has_meta")) continue;
            String id = r.optString("id");
            try {
                if (PhoneStore.metadata(this, id).exists()) {
                    TorrentInfo ti = PhoneStore.info(this, id);
                    PhoneStore.writeFileList(this, id, ti);
                    PhoneStore.update(this, id, "has_meta", true, "file_count", ti.numFiles(), "private", ti.isPrivate(), "hash", ti.infoHash().toHex());
                } else PhoneStore.update(this, id, "has_meta", false);
            } catch (Throwable e) { PhoneDiagnostics.failure(this, "migrating saved torrent", e); PhoneStore.update(this, id, "has_meta", false); }
        }
        if (!PhoneTorrentService.running) {
            for (int i = 0; i < records.length(); i++) {
                JSONObject r = records.optJSONObject(i);
                if (r != null && ("active".equals(r.optString("state")) || "fetching".equals(r.optString("state"))))
                    PhoneStore.update(this, r.optString("id"), "state", PhoneStore.metadata(this, r.optString("id")).exists() ? "paused" : "saved", "speed", 0);
            }
        }
        snapshot = "";
    }

    // ─── layout ─────────────────────────────────────────────────────────────
    private void build() {
        root = new FrameLayout(this);
        root.setBackgroundColor(BG);
        setContentView(root);
        LinearLayout shell = column();
        root.addView(shell, new FrameLayout.LayoutParams(-1, -1));

        // Header: logo, title, live speed, overflow
        LinearLayout header = row();
        header.setPadding(dp(16), dp(10), dp(8), dp(6));
        FrameLayout mark = new FrameLayout(this);
        mark.setBackground(surface(this, ACCENT, 9));
        mark.addView(new Icon(this, Icon.LOGO, TILE), new FrameLayout.LayoutParams(dp(22), dp(22), Gravity.CENTER));
        mark.setContentDescription("Harbor");
        header.addView(mark, lp(dp(32), dp(32)));
        title = text("Transfers", 22, TEXT, SANS_BOLD);
        title.setLetterSpacing(-0.01f);
        LinearLayout.LayoutParams tl = lp(0, -2, 1); tl.leftMargin = dp(12);
        header.addView(title, tl);
        speedPill = text("", 12.5f, TEXT, MONO);
        speedPill.setPadding(dp(10), dp(6), dp(10), dp(6));
        speedPill.setBackground(outlined(this, SURFACE, LINE, 99));
        header.addView(speedPill);
        menuButton = iconButton(Icon.MORE, TEXT_2, 0, 44, "More actions", this::showMenu);
        header.addView(menuButton, lp(dp(44), dp(44)));
        shell.addView(header);

        // Filter chips
        HorizontalScrollView strip = new HorizontalScrollView(this);
        strip.setHorizontalScrollBarEnabled(false);
        chips = row();
        chips.setPadding(dp(16), dp(4), dp(16), dp(8));
        strip.addView(chips);
        shell.addView(strip);

        // Content
        scroll = new ScrollView(this);
        scroll.setFillViewport(true);
        scroll.setClipToPadding(false);
        FrameLayout content = new FrameLayout(this);
        list = column();
        list.setPadding(dp(16), dp(4), dp(16), dp(96));
        content.addView(list, new FrameLayout.LayoutParams(-1, -2));
        LinearLayout e = column();
        e.setGravity(Gravity.CENTER_HORIZONTAL);
        e.setPadding(dp(32), dp(96), dp(32), dp(32));
        FrameLayout emptyMark = new FrameLayout(this);
        emptyMark.setBackground(outlined(this, SURFACE, LINE, 18));
        emptyMark.addView(new Icon(this, Icon.LOGO, TEXT_3), new FrameLayout.LayoutParams(dp(30), dp(30), Gravity.CENTER));
        e.addView(emptyMark, lp(dp(64), dp(64)));
        emptyTitle = text("", 17, TEXT, SANS_MEDIUM); emptyTitle.setGravity(Gravity.CENTER); emptyTitle.setPadding(0, dp(18), 0, dp(6));
        emptyBody = text("", 14, TEXT_2, SANS); emptyBody.setGravity(Gravity.CENTER); emptyBody.setLineSpacing(dp(3), 1);
        e.addView(emptyTitle); e.addView(emptyBody);
        empty = e;
        content.addView(empty, new FrameLayout.LayoutParams(-1, -2));
        settingsPanel = column();
        settingsPanel.setPadding(dp(16), dp(4), dp(16), dp(32));
        content.addView(settingsPanel, new FrameLayout.LayoutParams(-1, -2));
        scroll.addView(content);
        shell.addView(scroll, lp(-1, 0, 1));

        // Bottom navigation
        nav = row();
        nav.setBackgroundColor(SURFACE);
        nav.setPadding(dp(8), dp(6), dp(8), dp(6));
        shell.addView(nav, lp(-1, -2));

        // Floating add button
        FrameLayout add = iconButton(Icon.PLUS, ACCENT_INK, ACCENT, 58, "Add torrent", this::showAddSheet);
        add.setElevation(dp(6));
        FrameLayout.LayoutParams fl = new FrameLayout.LayoutParams(dp(58), dp(58), Gravity.BOTTOM | Gravity.END);
        fl.setMargins(0, 0, dp(18), dp(84));
        root.addView(add, fl);
        fab = add;

        root.setOnApplyWindowInsetsListener((v, insets) -> {
            int top, bottom, left, right, ime = 0;
            if (Build.VERSION.SDK_INT >= 30) {
                android.graphics.Insets bars = insets.getInsets(WindowInsets.Type.systemBars() | WindowInsets.Type.displayCutout());
                ime = insets.getInsets(WindowInsets.Type.ime()).bottom;
                top = bars.top; bottom = bars.bottom; left = bars.left; right = bars.right;
            } else { top = insets.getSystemWindowInsetTop(); bottom = insets.getSystemWindowInsetBottom(); left = insets.getSystemWindowInsetLeft(); right = insets.getSystemWindowInsetRight(); }
            shell.setPadding(left, top, right, 0);
            nav.setPadding(dp(8), dp(6), dp(8), dp(6) + Math.max(bottom, ime));
            FrameLayout.LayoutParams p = (FrameLayout.LayoutParams) fab.getLayoutParams();
            p.bottomMargin = dp(84) + bottom; p.rightMargin = dp(18) + right;
            fab.setLayoutParams(p);
            return insets;
        });
        root.requestApplyInsets();
        buildNav();
        changeScreen(screen);
    }

    private void buildNav() {
        nav.removeAllViews();
        String[][] items = {{TRANSFERS, "Transfers"}, {LIBRARY, "Library"}, {SETTINGS, "Settings"}};
        int[] icons = {Icon.TRANSFERS, Icon.LIBRARY, Icon.SETTINGS};
        for (int i = 0; i < items.length; i++) {
            final String target = items[i][0];
            boolean selected = target.equals(screen);
            LinearLayout item = column();
            item.setGravity(Gravity.CENTER);
            item.setPadding(0, dp(6), 0, dp(6));
            item.setBackground(touch(this, SURFACE, 14));
            Icon icon = new Icon(this, icons[i], selected ? ACCENT : TEXT_3);
            item.addView(icon, lp(dp(24), dp(24)));
            TextView label = text(items[i][1], 11.5f, selected ? TEXT : TEXT_3, selected ? SANS_MEDIUM : SANS);
            label.setPadding(0, dp(4), 0, 0);
            item.addView(label);
            item.setContentDescription(items[i][1]);
            item.setSelected(selected);
            item.setClickable(true); item.setFocusable(true);
            item.setOnClickListener(v -> changeScreen(target));
            nav.addView(item, lp(0, dp(56), 1));
        }
    }

    private void buildChips() {
        chips.removeAllViews();
        if (!TRANSFERS.equals(screen)) { show((View) chips.getParent(), false); return; }
        show((View) chips.getParent(), true);
        String[][] items = {{"all", "All"}, {"active", "Active"}, {"paused", "Paused"}, {"done", "Done"}, {"failed", "Failed"}};
        for (String[] item : items) {
            boolean on = item[0].equals(filter);
            TextView chip = text(item[1], 13, on ? ACCENT_INK : TEXT_2, SANS_MEDIUM);
            chip.setGravity(Gravity.CENTER);
            chip.setPadding(dp(14), 0, dp(14), 0);
            chip.setBackground(on ? touch(this, ACCENT, 99) : touchOutlined(this, SURFACE, LINE, 99));
            chip.setClickable(true);
            chip.setOnClickListener(v -> { filter = item[0]; buildChips(); snapshot = ""; render(); });
            LinearLayout.LayoutParams p = lp(-2, dp(34)); p.rightMargin = dp(8);
            chips.addView(chip, p);
        }
    }

    private void changeScreen(String value) {
        screen = value;
        View focus = getCurrentFocus();
        if (focus != null) ((InputMethodManager) getSystemService(INPUT_METHOD_SERVICE)).hideSoftInputFromWindow(focus.getWindowToken(), 0);
        setText(title, TRANSFERS.equals(screen) ? "Transfers" : LIBRARY.equals(screen) ? "Library" : "Settings");
        show(fab, !SETTINGS.equals(screen));
        show(menuButton, TRANSFERS.equals(screen));
        buildNav(); buildChips();
        list.removeAllViews(); cards.clear(); order = ""; snapshot = "";
        show(settingsPanel, SETTINGS.equals(screen));
        if (SETTINGS.equals(screen)) buildSettings(); else settingsPanel.removeAllViews();
        scroll.scrollTo(0, 0);
        render();
    }

    // ─── rendering ──────────────────────────────────────────────────────────
    private boolean visible(JSONObject r) {
        String s = r.optString("state", "saved");
        if (LIBRARY.equals(screen)) return "complete".equals(s);
        if (!TRANSFERS.equals(screen) || r.optBoolean("hidden")) return false;
        switch (filter) {
            case "active": return "active".equals(s) || "fetching".equals(s);
            case "paused": return "paused".equals(s) || "ready".equals(s) || "saved".equals(s) || "choose".equals(s);
            case "done": return "complete".equals(s);
            case "failed": return "error".equals(s);
            default: return true;
        }
    }

    private void render() {
        if (list == null) return;
        JSONArray records = PhoneStore.list(this);
        String now = records.toString();
        // Header speed updates even when the visible list is unchanged.
        long down = 0; int running = 0;
        for (int i = 0; i < records.length(); i++) { JSONObject r = records.optJSONObject(i); if (r != null && "active".equals(r.optString("state"))) { down += r.optLong("speed"); running++; } }
        setText(speedPill, "↓ " + bytes(down) + "/s");
        show(speedPill, running > 0 && !SETTINGS.equals(screen));
        if (now.equals(snapshot)) return;
        snapshot = now;
        if (SETTINGS.equals(screen)) return;
        List<JSONObject> shown = new ArrayList<>();
        for (int i = records.length() - 1; i >= 0; i--) { JSONObject r = records.optJSONObject(i); if (r != null && visible(r)) shown.add(r); }
        StringBuilder sig = new StringBuilder();
        for (JSONObject r : shown) sig.append(r.optString("id")).append(',');
        if (!sig.toString().equals(order)) {
            order = sig.toString();
            list.removeAllViews();
            Set<String> keep = new HashSet<>();
            for (JSONObject r : shown) {
                String id = r.optString("id");
                keep.add(id);
                Card card = cards.get(id);
                if (card == null) { card = new Card(id); cards.put(id, card); }
                LinearLayout.LayoutParams p = lp(-1, -2); p.bottomMargin = dp(10);
                list.addView(card.view, p);
            }
            cards.keySet().retainAll(keep);
        }
        for (JSONObject r : shown) { Card c = cards.get(r.optString("id")); if (c != null) c.bind(r); }
        boolean none = shown.isEmpty();
        show(empty, none);
        if (none) {
            if (LIBRARY.equals(screen)) { setText(emptyTitle, "No finished downloads yet"); setText(emptyBody, "Completed files appear here, ready to open or save to your phone."); }
            else if (!"all".equals(filter)) { setText(emptyTitle, "Nothing here"); setText(emptyBody, "No transfers match this filter."); }
            else { setText(emptyTitle, "No transfers yet"); setText(emptyBody, "Tap + to paste a magnet link or open a .torrent file. Files download straight to this phone."); }
        }
    }

    /** One transfer card; views are created once and updated in place. */
    private final class Card {
        final String id;
        final LinearLayout view;
        final TextView name, status, meta, peers, error;
        final View dot;
        final Bar bar;
        final FrameLayout primary, more;
        final Icon primaryIcon;
        String action = "";
        JSONObject record;

        Card(String id) {
            this.id = id;
            view = column();
            view.setBackground(outlined(TorrentActivity.this, SURFACE, LINE, 14));
            view.setPadding(dp(14), dp(12), dp(8), dp(12));
            LinearLayout top = row();
            top.setGravity(Gravity.TOP);
            LinearLayout info = column();
            name = text("", 15, TEXT, SANS_MEDIUM);
            name.setMaxLines(2); name.setEllipsize(TextUtils.TruncateAt.END); name.setLineSpacing(dp(2), 1);
            info.addView(name);
            LinearLayout statusRow = row();
            statusRow.setPadding(0, dp(7), 0, 0);
            dot = new View(TorrentActivity.this);
            statusRow.addView(dot, lp(dp(7), dp(7)));
            status = text("", 12.5f, TEXT_2, SANS_MEDIUM);
            LinearLayout.LayoutParams sp = lp(-2, -2); sp.leftMargin = dp(7);
            statusRow.addView(status, sp);
            info.addView(statusRow);
            top.addView(info, lp(0, -2, 1));
            primaryIcon = new Icon(TorrentActivity.this, Icon.PLAY, ACCENT_INK);
            primary = new FrameLayout(TorrentActivity.this);
            primary.setBackground(touch(TorrentActivity.this, ACCENT, 21));
            primary.addView(primaryIcon, new FrameLayout.LayoutParams(dp(18), dp(18), Gravity.CENTER));
            primary.setClickable(true); primary.setFocusable(true);
            primary.setOnClickListener(v -> runPrimary());
            LinearLayout.LayoutParams pp = lp(dp(42), dp(42)); pp.leftMargin = dp(10);
            top.addView(primary, pp);
            more = iconButton(Icon.MORE, TEXT_2, 0, 40, "More options", () -> cardMenu(this));
            top.addView(more, lp(dp(40), dp(42)));
            view.addView(top);
            bar = new Bar(TorrentActivity.this);
            LinearLayout.LayoutParams bp = lp(-1, dp(4)); bp.topMargin = dp(12); bp.rightMargin = dp(6);
            view.addView(bar, bp);
            meta = text("", 12.5f, TEXT, MONO);
            meta.setPadding(0, dp(9), dp(6), 0);
            view.addView(meta);
            peers = text("", 12, TEXT_3, SANS);
            peers.setPadding(0, dp(4), dp(6), 0);
            view.addView(peers);
            error = text("", 12.5f, DANGER, SANS);
            error.setPadding(0, dp(8), dp(6), 0);
            view.addView(error);
            view.setOnClickListener(v -> { if (record != null && record.optBoolean("has_meta")) showFiles(id, false); });
        }

        void bind(JSONObject r) {
            record = r;
            String s = r.optString("state", "saved");
            long total = r.optLong("total"), done = r.optLong("completed"), speed = r.optLong("speed");
            boolean hasMeta = r.optBoolean("has_meta");
            setText(name, r.optString("name", "Torrent"));
            String label, tone;
            switch (s) {
                case "active":
                    if (total > 0 && done >= total) { label = "Finishing"; tone = "active"; }
                    else if (speed == 0 && r.optInt("peers") == 0) { label = r.optInt("tracker_errors") > 0 ? "Looking for peers" : "Waiting for peers"; tone = "queued"; }
                    else { label = "Downloading"; tone = "active"; }
                    break;
                case "fetching": label = "Fetching details" + (r.optInt("peers") > 0 ? " · " + r.optInt("peers") + " peers" : ""); tone = "queued"; break;
                case "paused": label = "Paused"; tone = "paused"; break;
                case "ready": label = "Ready to download"; tone = "queued"; break;
                case "choose": label = "Choose files"; tone = "choose"; break;
                case "complete": label = "Done"; tone = "done"; break;
                case "error": label = "Failed"; tone = "error"; break;
                default: label = hasMeta ? "Saved" : "Saved · details not fetched"; tone = "queued";
            }
            setText(status, label);
            dot.setBackground(surface(TorrentActivity.this, toneColor(tone), 4));
            boolean progress = "active".equals(s) || "paused".equals(s) || "fetching".equals(s) || "error".equals(s) && total > 0;
            show(bar, progress && !"complete".equals(s));
            bar.set(total > 0 ? (float) done / total : 0, "fetching".equals(s), "active".equals(s) ? ACCENT : TEXT_3);
            StringBuilder m = new StringBuilder();
            if ("complete".equals(s)) {
                m.append(bytes(total));
                int files = r.optInt("file_count");
                if (files > 1) m.append(" · ").append(files).append(" files");
            } else if (total > 0) {
                m.append(String.format(Locale.US, "%.1f%%", Math.min(100, done * 100.0 / total))).append("  ").append(bytes(done)).append(" / ").append(bytes(total));
                if ("active".equals(s) && speed > 0) m.append("  ↓ ").append(bytes(speed)).append("/s");
            } else if ("fetching".equals(s)) m.append("Asking peers for the file list…");
            setText(meta, m);
            show(meta, m.length() > 0);
            String p = "";
            if ("active".equals(s)) {
                String left = speed > 0 && total > done ? eta((total - done) / speed) : "";
                p = r.optInt("peers") + " peers · " + r.optInt("seeders") + " seeds" + (left.isEmpty() ? "" : " · " + left);
            }
            setText(peers, p);
            show(peers, !p.isEmpty());
            String err = r.optString("error");
            setText(error, err);
            show(error, !err.isEmpty());

            String next; int icon; String description;
            if ("active".equals(s)) { next = "pause"; icon = Icon.PAUSE; description = "Pause"; }
            else if ("fetching".equals(s)) { next = "pause"; icon = Icon.PAUSE; description = "Stop fetching details"; }
            else if ("complete".equals(s)) { next = "open"; icon = r.optInt("file_count") > 1 ? Icon.LIBRARY : Icon.FILE; description = r.optInt("file_count") > 1 ? "Show files" : "Open file"; }
            else if ("choose".equals(s)) { next = "choose"; icon = Icon.CHECK; description = "Choose files"; }
            else if (hasMeta) { next = "download"; icon = Icon.PLAY; description = "paused".equals(s) ? "Resume" : "error".equals(s) ? "Retry" : "Start download"; }
            else { next = "fetch"; icon = Icon.PLAY; description = "Fetch details"; }
            if (!next.equals(action)) {
                action = next;
                primaryIcon.setColor("open".equals(next) ? TEXT : ACCENT_INK);
                primary.setBackground("open".equals(next) ? touchOutlined(TorrentActivity.this, SURFACE_2, LINE, 21) : touch(TorrentActivity.this, ACCENT, 21));
                primary.removeAllViews();
                Icon fresh = new Icon(TorrentActivity.this, icon, "open".equals(next) ? TEXT : ACCENT_INK);
                primary.addView(fresh, new FrameLayout.LayoutParams(dp(18), dp(18), Gravity.CENTER));
            }
            primary.setContentDescription(description + " " + r.optString("name"));
        }

        void runPrimary() {
            if (record == null) return;
            switch (action) {
                case "pause": command(id, PhoneTorrentService.PAUSE, null, true); break;
                case "download": command(id, PhoneTorrentService.DOWNLOAD, null, true); break;
                case "fetch": command(id, PhoneTorrentService.FETCH, null, true); break;
                case "choose": showFiles(id, true); break;
                case "open": if (record.optInt("file_count") > 1) showFiles(id, false); else openFile(id, 0); break;
            }
        }
    }

    // ─── actions ────────────────────────────────────────────────────────────
    private void command(String id, String action, Uri uri, boolean deleteFiles) {
        askNotificationsOnce();
        Intent i = new Intent(this, PhoneTorrentService.class).setAction(action).putExtra("id", id).putExtra("deleteFiles", deleteFiles);
        if (uri != null) i.setData(uri);
        try { startForegroundService(i); }
        catch (Exception e) { PhoneDiagnostics.failure(this, "starting phone download service failed", e); toast("Couldn’t start downloading. See Settings → Diagnostics."); }
        snapshot = "";
    }
    private void askNotificationsOnce() {
        if (Build.VERSION.SDK_INT < 33 || checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) == PackageManager.PERMISSION_GRANTED) return;
        SharedPreferences p = getSharedPreferences("harbor-ui", 0);
        if (p.getBoolean("asked_notifications", false)) return;
        p.edit().putBoolean("asked_notifications", true).apply();
        requestPermissions(new String[]{Manifest.permission.POST_NOTIFICATIONS}, 25);
    }

    private void showMenu() {
        PopupMenu menu = new PopupMenu(this, menuButton);
        menu.getMenu().add(0, 1, 0, "Pause all");
        menu.getMenu().add(0, 2, 1, "Resume all");
        menu.setOnMenuItemClickListener(item -> {
            JSONArray records = PhoneStore.list(this);
            int n = 0;
            for (int i = 0; i < records.length(); i++) {
                JSONObject r = records.optJSONObject(i);
                if (r == null) continue;
                String s = r.optString("state"), id = r.optString("id");
                if (item.getItemId() == 1 && ("active".equals(s) || "fetching".equals(s))) { command(id, PhoneTorrentService.PAUSE, null, true); n++; }
                if (item.getItemId() == 2 && ("paused".equals(s) || "error".equals(s) || "saved".equals(s) && !r.optBoolean("has_meta") && r.optString("source").startsWith("magnet:"))) {
                    command(id, r.optBoolean("has_meta") ? PhoneTorrentService.DOWNLOAD : PhoneTorrentService.FETCH, null, true); n++;
                }
            }
            toast(n == 0 ? "Nothing to " + (item.getItemId() == 1 ? "pause" : "resume") : (item.getItemId() == 1 ? "Pausing " : "Resuming ") + n + (n == 1 ? " transfer" : " transfers"));
            return true;
        });
        menu.show();
    }

    private void cardMenu(Card card) {
        JSONObject r = card.record;
        if (r == null) return;
        String s = r.optString("state");
        PopupMenu menu = new PopupMenu(this, card.more);
        if (r.optBoolean("has_meta")) menu.getMenu().add(0, 1, 0, "complete".equals(s) ? "Files" : "Files & selection");
        menu.getMenu().add(0, 2, 1, "Copy magnet link");
        menu.getMenu().add(0, 3, 2, "Delete…");
        menu.setOnMenuItemClickListener(item -> {
            if (item.getItemId() == 1) showFiles(card.id, false);
            if (item.getItemId() == 2) copyMagnet(r);
            if (item.getItemId() == 3) confirmDelete(r);
            return true;
        });
        menu.show();
    }

    private void copyMagnet(JSONObject r) {
        String source = r.optString("source");
        String link = source.startsWith("magnet:") ? source : r.optString("hash").isEmpty() ? "" : "magnet:?xt=urn:btih:" + r.optString("hash") + "&dn=" + Uri.encode(r.optString("name"));
        if (link.isEmpty()) { toast("No link available for this torrent yet."); return; }
        ((ClipboardManager) getSystemService(CLIPBOARD_SERVICE)).setPrimaryClip(ClipData.newPlainText("Magnet link", link));
        toast("Magnet link copied");
    }

    private void confirmDelete(JSONObject r) {
        String id = r.optString("id"), s = r.optString("state");
        boolean complete = "complete".equals(s);
        boolean library = LIBRARY.equals(screen);
        LinearLayout body = column();
        body.setPadding(dp(22), dp(4), dp(22), 0);
        TextView msg = text(complete
                ? (library ? "The files are stored inside Harbor and will be removed from this phone. Save copies first if you want to keep them." : "Remove this transfer from the list.")
                : "Stops the download and removes it with any partly downloaded data.", 14, TEXT_2, SANS);
        msg.setLineSpacing(dp(3), 1);
        body.addView(msg);
        CheckBox files = new CheckBox(this);
        files.setText("Also delete the downloaded files (" + bytes(r.optLong("total")) + ")");
        files.setTextColor(TEXT);
        files.setButtonTintList(android.content.res.ColorStateList.valueOf(ACCENT));
        files.setChecked(true);
        LinearLayout.LayoutParams cp = lp(-1, -2); cp.topMargin = dp(12);
        if (complete && !library) body.addView(files, cp);
        new AlertDialog.Builder(this, android.R.style.Theme_DeviceDefault_Dialog_Alert)
                .setTitle("Delete “" + r.optString("name") + "”?").setView(body)
                .setNegativeButton("Cancel", null)
                .setPositiveButton("Delete", (d, w) -> {
                    boolean deleteFiles = !complete || library || files.isChecked();
                    if (complete && !deleteFiles) { io.execute(() -> { PhoneStore.update(this, id, "hidden", true); snapshot = ""; }); toast("Removed from transfers. Files stay in Library."); return; }
                    if (PhoneTorrentService.running) command(id, PhoneTorrentService.DELETE, null, true);
                    else io.execute(() -> { PhoneStore.delete(this, id, true); snapshot = ""; });
                    toast("Deleted");
                }).show();
    }

    // ─── add sheet ──────────────────────────────────────────────────────────
    private Dialog sheet(View content) {
        Dialog d = new Dialog(this, android.R.style.Theme_DeviceDefault_NoActionBar);
        LinearLayout wrap = column();
        wrap.setBackground(PhoneUi.sheet(this));
        wrap.setPadding(dp(20), dp(10), dp(20), dp(24));
        View handle = new View(this);
        handle.setBackground(surface(this, LINE, 3));
        LinearLayout.LayoutParams hp = lp(dp(36), dp(4)); hp.gravity = Gravity.CENTER_HORIZONTAL; hp.bottomMargin = dp(16);
        wrap.addView(handle, hp);
        wrap.addView(content);
        d.setContentView(wrap);
        Window w = d.getWindow();
        if (w != null) {
            w.setLayout(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
            w.setGravity(Gravity.BOTTOM);
            w.setBackgroundDrawable(new android.graphics.drawable.ColorDrawable(0));
            w.setDimAmount(0.6f);
            w.addFlags(WindowManager.LayoutParams.FLAG_DIM_BEHIND);
            w.setSoftInputMode(WindowManager.LayoutParams.SOFT_INPUT_ADJUST_RESIZE);
        }
        d.setCanceledOnTouchOutside(true);
        return d;
    }

    private void showAddSheet() {
        LinearLayout c = column();
        c.addView(text("Add a torrent", 19, TEXT, SANS_BOLD));
        TextView hint = text("Paste a magnet link, or open a .torrent file.", 13.5f, TEXT_2, SANS);
        hint.setPadding(0, dp(6), 0, dp(14));
        c.addView(hint);
        EditText input = new EditText(this);
        input.setHint("magnet:?xt=urn:btih:…");
        input.setHintTextColor(TEXT_3); input.setTextColor(TEXT); input.setTextSize(14); input.setTypeface(MONO);
        input.setInputType(InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_VARIATION_URI | InputType.TYPE_TEXT_FLAG_NO_SUGGESTIONS);
        input.setSingleLine(true);
        input.setPadding(dp(14), 0, dp(14), 0);
        input.setBackground(outlined(this, SURFACE_2, LINE, 12));
        input.setContentDescription("Magnet link");
        c.addView(input, lp(-1, dp(50)));
        String clip = clipboardMagnet();
        if (clip != null) input.setText(clip);

        LinearLayout tools = row();
        tools.setPadding(0, dp(10), 0, 0);
        TextView paste = button("Paste", false, () -> { String m = clipboardMagnet(); if (m != null) input.setText(m); else toast("No magnet link on the clipboard"); });
        tools.addView(paste, lp(0, dp(44), 1));
        View gap = new View(this); tools.addView(gap, lp(dp(10), 1));
        final Dialog[] ref = new Dialog[1];
        TextView open = button("Open .torrent", false, () -> {
            pendingChooseFiles = ((Switch) c.findViewWithTag("choose")).isChecked();
            ref[0].dismiss();
            startActivityForResult(new Intent(Intent.ACTION_OPEN_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE).setType("*/*"), PICK_TORRENT);
        });
        tools.addView(open, lp(0, dp(44), 1));
        c.addView(tools);

        Switch choose = new Switch(this);
        choose.setTag("choose");
        choose.setText("Choose files before downloading");
        choose.setTextColor(TEXT); choose.setTextSize(14);
        choose.setThumbTintList(new android.content.res.ColorStateList(new int[][]{{android.R.attr.state_checked}, {}}, new int[]{ACCENT, TEXT_2}));
        choose.setTrackTintList(new android.content.res.ColorStateList(new int[][]{{android.R.attr.state_checked}, {}}, new int[]{0x66ff6a2b, LINE}));
        LinearLayout.LayoutParams sp = lp(-1, dp(52)); sp.topMargin = dp(6);
        c.addView(choose, sp);

        TextView add = button("Add", true, () -> {
            String value = input.getText().toString().trim();
            if (!value.startsWith("magnet:?") || !value.toLowerCase(Locale.US).contains("xt=urn:btih:")) { input.setError("Paste a magnet link (magnet:?xt=urn:btih:…)"); return; }
            for (int i = 0, n = PhoneStore.list(this).length(); i < n; i++) {
                JSONObject r = PhoneStore.list(this).optJSONObject(i);
                if (r != null && value.equalsIgnoreCase(r.optString("source"))) { input.setError("Already in your transfers"); return; }
            }
            String id = PhoneStore.create(this, value, choose.isChecked());
            command(id, PhoneTorrentService.FETCH, null, true);
            ref[0].dismiss();
            if (!TRANSFERS.equals(screen)) changeScreen(TRANSFERS);
        });
        LinearLayout.LayoutParams ap = lp(-1, dp(50)); ap.topMargin = dp(8);
        c.addView(add, ap);
        ref[0] = sheet(c);
        ref[0].show();
    }
    private String clipboardMagnet() {
        try {
            ClipboardManager cm = (ClipboardManager) getSystemService(CLIPBOARD_SERVICE);
            if (cm == null || !cm.hasPrimaryClip() || cm.getPrimaryClip().getItemCount() == 0) return null;
            CharSequence t = cm.getPrimaryClip().getItemAt(0).coerceToText(this);
            String s = t == null ? "" : t.toString().trim();
            return s.startsWith("magnet:?") ? s : null;
        } catch (Exception e) { return null; }
    }

    // ─── files sheet (virtualized) ──────────────────────────────────────────
    private void showFiles(String id, boolean startAfter) {
        io.execute(() -> {
            try {
                JSONArray files = PhoneStore.readFileList(this, id);
                boolean[] selected = PhoneStore.readSelection(this, id, files.length());
                ui.post(() -> filesSheet(id, files, selected, startAfter));
            } catch (Exception e) { PhoneDiagnostics.failure(this, "reading file list failed", e); toast("Couldn’t read the file list."); }
        });
    }

    private void filesSheet(String id, JSONArray files, boolean[] selected, boolean startAfter) {
        JSONObject r = PhoneStore.get(this, id);
        if (r == null) return;
        boolean complete = "complete".equals(r.optString("state"));
        boolean editable = !complete;
        LinearLayout c = column();
        c.addView(text(complete ? "Files" : "Choose files", 19, TEXT, SANS_BOLD));
        TextView summary = text("", 13, TEXT_2, MONO);
        summary.setPadding(0, dp(6), 0, dp(10));
        c.addView(summary);
        Runnable updateSummary = () -> {
            long size = 0; int count = 0;
            for (int i = 0; i < files.length(); i++) if (complete || selected[i]) { size += files.optJSONArray(i).optLong(1); count++; }
            summary.setText(count + " of " + files.length() + " files · " + bytes(size));
        };
        updateSummary.run();
        if (editable && files.length() > 1) {
            LinearLayout quick = row();
            TextView all = button("Select all", false, () -> {});
            TextView none = button("Select none", false, () -> {});
            quick.addView(all, lp(0, dp(40), 1)); View g = new View(this); quick.addView(g, lp(dp(8), 1)); quick.addView(none, lp(0, dp(40), 1));
            LinearLayout.LayoutParams qp = lp(-1, -2); qp.bottomMargin = dp(10);
            c.addView(quick, qp);
            all.setTag(true); none.setTag(false);
        }
        ListView listView = new ListView(this);
        listView.setDivider(null);
        listView.setSelector(new android.graphics.drawable.ColorDrawable(0));
        BaseAdapter adapter = new BaseAdapter() {
            public int getCount() { return files.length(); }
            public Object getItem(int i) { return files.optJSONArray(i); }
            public long getItemId(int i) { return i; }
            public View getView(int i, View convert, ViewGroup parent) {
                LinearLayout rowView = (LinearLayout) convert;
                if (rowView == null) {
                    rowView = row();
                    rowView.setPadding(dp(4), dp(10), dp(4), dp(10));
                    Icon icon = new Icon(TorrentActivity.this, Icon.FILE, TEXT_3);
                    rowView.addView(icon, lp(dp(20), dp(20)));
                    LinearLayout textCol = column();
                    TextView n = text("", 14, TEXT, SANS); n.setMaxLines(2); n.setEllipsize(TextUtils.TruncateAt.MIDDLE);
                    TextView sz = text("", 12, TEXT_3, MONO); sz.setPadding(0, dp(3), 0, 0);
                    textCol.addView(n); textCol.addView(sz);
                    LinearLayout.LayoutParams tp = lp(0, -2, 1); tp.leftMargin = dp(12); tp.rightMargin = dp(8);
                    rowView.addView(textCol, tp);
                    FrameLayout box = new FrameLayout(TorrentActivity.this);
                    rowView.addView(box, lp(dp(24), dp(24)));
                }
                JSONArray f = files.optJSONArray(i);
                String path = f.optString(0);
                LinearLayout textCol = (LinearLayout) rowView.getChildAt(1);
                ((TextView) textCol.getChildAt(0)).setText(path);
                ((TextView) textCol.getChildAt(1)).setText(bytes(f.optLong(1)));
                FrameLayout box = (FrameLayout) rowView.getChildAt(2);
                box.removeAllViews();
                if (editable) {
                    boolean on = selected[i];
                    box.setBackground(on ? surface(TorrentActivity.this, ACCENT, 7) : outlined(TorrentActivity.this, 0, TEXT_3, 7));
                    if (on) box.addView(new Icon(TorrentActivity.this, Icon.CHECK, ACCENT_INK), new FrameLayout.LayoutParams(dp(16), dp(16), Gravity.CENTER));
                    rowView.setContentDescription((on ? "Selected: " : "Not selected: ") + path);
                } else { box.setBackground(null); box.addView(new Icon(TorrentActivity.this, Icon.MORE, TEXT_3), new FrameLayout.LayoutParams(dp(18), dp(18), Gravity.CENTER)); }
                return rowView;
            }
        };
        listView.setAdapter(adapter);
        final Dialog[] ref = new Dialog[1];
        listView.setOnItemClickListener((parent, v, i, rowId) -> {
            if (editable) { selected[i] = !selected[i]; adapter.notifyDataSetChanged(); updateSummary.run(); }
            else { ref[0].dismiss(); fileActions(id, i, files.optJSONArray(i)); }
        });
        int rows = Math.min(files.length(), 7);
        c.addView(listView, lp(-1, dp(Math.max(1, rows) * 58)));
        if (editable && files.length() > 1) {
            LinearLayout quick = (LinearLayout) c.getChildAt(2);
            quick.getChildAt(0).setOnClickListener(v -> { Arrays.fill(selected, true); adapter.notifyDataSetChanged(); updateSummary.run(); });
            quick.getChildAt(2).setOnClickListener(v -> { Arrays.fill(selected, false); adapter.notifyDataSetChanged(); updateSummary.run(); });
        }
        if (editable) {
            String state = r.optString("state");
            boolean running = "active".equals(state);
            TextView save = button(startAfter || "choose".equals(state) ? "Start download" : running ? "Apply to download" : "Save selection", true, () -> {
                boolean any = false; for (boolean b : selected) any |= b;
                if (!any) { toast("Select at least one file"); return; }
                io.execute(() -> {
                    try {
                        PhoneStore.writeSelection(this, id, selected);
                        if (running) command(id, PhoneTorrentService.PRIORITIES, null, true);
                        else if (startAfter || "choose".equals(state)) { PhoneStore.update(this, id, "state", "ready"); command(id, PhoneTorrentService.DOWNLOAD, null, true); }
                    } catch (IOException e) { toast("Couldn’t save your selection."); }
                });
                ref[0].dismiss();
            });
            LinearLayout.LayoutParams bp = lp(-1, dp(50)); bp.topMargin = dp(14);
            c.addView(save, bp);
        }
        ref[0] = sheet(c);
        ref[0].show();
    }

    private void fileActions(String id, int index, JSONArray f) {
        new AlertDialog.Builder(this, android.R.style.Theme_DeviceDefault_Dialog_Alert)
                .setTitle(new File(f.optString(0)).getName())
                .setMessage(bytes(f.optLong(1)) + " · stored privately inside Harbor. Save a copy to see it in your Files app.")
                .setPositiveButton("Open", (d, w) -> openFile(id, index))
                .setNeutralButton("Save a copy…", (d, w) -> exportFile(id, index))
                .setNegativeButton("Close", null).show();
    }
    private void openFile(String id, int index) {
        io.execute(() -> {
            try {
                PhoneStore.completedFile(this, id, index);
                Uri uri = Uri.parse("content://cc.harbor.personal.files/" + id + "/" + index);
                String type = getContentResolver().getType(uri);
                ui.post(() -> {
                    try {
                        Intent view = new Intent(Intent.ACTION_VIEW).setDataAndType(uri, type).addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
                        view.setClipData(ClipData.newRawUri("Downloaded file", uri));
                        startActivity(Intent.createChooser(view, "Open with"));
                    } catch (Exception e) { toast("No app can open this file. Use Save a copy instead."); }
                });
            } catch (Exception e) { toast("This file isn’t available."); }
        });
    }
    private void exportFile(String id, int index) {
        io.execute(() -> {
            try {
                File f = PhoneStore.completedFile(this, id, index);
                ui.post(() -> {
                    exportId = id; exportIndex = index;
                    startActivityForResult(new Intent(Intent.ACTION_CREATE_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE).setType("application/octet-stream").putExtra(Intent.EXTRA_TITLE, f.getName()), EXPORT);
                });
            } catch (Exception e) { toast("This file isn’t available yet."); }
        });
    }
    @Override protected void onActivityResult(int request, int result, Intent data) {
        super.onActivityResult(request, result, data);
        if (result != RESULT_OK || data == null || data.getData() == null) return;
        Uri uri = data.getData();
        if (request == PICK_TORRENT) {
            try { getContentResolver().takePersistableUriPermission(uri, Intent.FLAG_GRANT_READ_URI_PERMISSION); } catch (Exception ignored) {}
            String id = PhoneStore.create(this, "uploaded", pendingChooseFiles);
            command(id, PhoneTorrentService.IMPORT, uri, true);
            if (!TRANSFERS.equals(screen)) changeScreen(TRANSFERS);
        } else if (request == EXPORT && exportId != null) {
            final String id = exportId; final int index = exportIndex;
            toast("Saving a copy…");
            io.execute(() -> {
                try (InputStream in = new FileInputStream(PhoneStore.completedFile(this, id, index)); OutputStream out = getContentResolver().openOutputStream(uri)) {
                    byte[] buf = new byte[1 << 20]; int n;
                    while ((n = in.read(buf)) != -1) out.write(buf, 0, n);
                    toast("Saved");
                } catch (Exception e) { toast("Couldn’t save the copy. Check your phone’s storage."); }
            });
        }
    }

    // ─── settings ───────────────────────────────────────────────────────────
    private LinearLayout card(String heading) {
        LinearLayout c = column();
        c.setBackground(outlined(this, SURFACE, LINE, 14));
        c.setPadding(dp(16), dp(14), dp(16), dp(16));
        TextView h = text(heading.toUpperCase(Locale.US), 11, TEXT_3, SANS_MEDIUM);
        h.setLetterSpacing(0.08f);
        c.addView(h);
        LinearLayout.LayoutParams p = lp(-1, -2); p.bottomMargin = dp(12);
        settingsPanel.addView(c, p);
        return c;
    }
    private void line(LinearLayout parent, String label, String value) {
        LinearLayout r = row();
        r.setPadding(0, dp(12), 0, 0);
        r.addView(text(label, 14, TEXT_2, SANS), lp(0, -2, 1));
        r.addView(text(value, 14, TEXT, MONO));
        parent.addView(r);
    }
    private void buildSettings() {
        settingsPanel.removeAllViews();
        LinearLayout storage = card("Storage");
        TextView free = text("…", 26, TEXT, MONO);
        free.setPadding(0, dp(10), 0, dp(2));
        storage.addView(free);
        TextView sub = text("free on this phone", 13, TEXT_2, SANS);
        storage.addView(sub);
        Bar used = new Bar(this);
        LinearLayout.LayoutParams up = lp(-1, dp(4)); up.topMargin = dp(12);
        storage.addView(used, up);
        TextView harborUse = text("", 13, TEXT_3, SANS);
        harborUse.setPadding(0, dp(10), 0, 0);
        storage.addView(harborUse);
        io.execute(() -> {
            File dir = getFilesDir();
            long freeBytes = dir.getUsableSpace(), total = dir.getTotalSpace(), mine = PhoneStore.usedBytes(new File(dir, "Downloads"));
            ui.post(() -> {
                free.setText(bytes(freeBytes));
                used.set(total > 0 ? 1f - (float) freeBytes / total : 0, false, TEXT_3);
                harborUse.setText("Harbor is using " + bytes(mine) + ". Files stay inside Harbor until you save a copy; uninstalling removes them.");
            });
        });

        LinearLayout engine = card("Engine");
        line(engine, "Speed limit", "None");
        line(engine, "Size limit", "None");
        line(engine, "Extra trackers", String.valueOf(PhoneTorrentService.TRACKERS.length));
        line(engine, "DHT · LSD · UPnP", "On");
        line(engine, "Peer connections", "200");
        TextView note = text("Speed depends on peers and your network. Private torrents never use the extra trackers.", 13, TEXT_3, SANS);
        note.setPadding(0, dp(12), 0, 0); note.setLineSpacing(dp(2), 1);
        engine.addView(note);

        LinearLayout workspace = card("Workspace");
        TextView w = text("Open the Harbor running on your Mac, over the same Wi-Fi.", 14, TEXT_2, SANS);
        w.setPadding(0, dp(10), 0, dp(12)); w.setLineSpacing(dp(2), 1);
        workspace.addView(w);
        workspace.addView(button("Open Mac workspace", false, () -> startActivity(new Intent(this, MainActivity.class))), lp(-1, dp(46)));

        LinearLayout support = card("Support");
        TextView s = text("If Harbor closed unexpectedly, copy the diagnostics report. It never includes links, file names or keys.", 14, TEXT_2, SANS);
        s.setPadding(0, dp(10), 0, dp(12)); s.setLineSpacing(dp(2), 1);
        support.addView(s);
        support.addView(button("Diagnostics", false, this::diagnostics), lp(-1, dp(46)));
        TextView version = text("Harbor " + PhoneDiagnostics.VERSION + " for Android", 12, TEXT_3, MONO);
        version.setGravity(Gravity.CENTER); version.setPadding(0, dp(8), 0, 0);
        settingsPanel.addView(version);
    }
    private void diagnostics() {
        io.execute(() -> {
            String report = PhoneDiagnostics.report(this);
            ui.post(() -> new AlertDialog.Builder(this, android.R.style.Theme_DeviceDefault_Dialog_Alert).setTitle("Diagnostics").setMessage(report)
                    .setPositiveButton("Copy report", (d, w) -> { ((ClipboardManager) getSystemService(CLIPBOARD_SERVICE)).setPrimaryClip(ClipData.newPlainText("Harbor diagnostics", report)); toast("Report copied"); })
                    .setNegativeButton("Close", null).show());
        });
    }
}
