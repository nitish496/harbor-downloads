package cc.harbor.personal;

import android.content.Context;
import android.content.res.ColorStateList;
import android.graphics.*;
import android.graphics.drawable.*;
import android.os.SystemClock;
import android.view.View;

/** Graphite + signal-orange design tokens, drawables and small custom views shared by all screens. */
public final class PhoneUi {
    private PhoneUi() {}

    public static final int BG = 0xff0a0b0d, SURFACE = 0xff15171b, SURFACE_2 = 0xff1b1e23, LINE = 0xff22252b,
            TEXT = 0xffecedee, TEXT_2 = 0xffa1a4ab, TEXT_3 = 0xff6b6f78,
            ACCENT = 0xffff6a2b, ACCENT_INK = 0xff1a0a03, ACCENT_SOFT = 0x1fff6a2b,
            OK = 0xff34c77b, WARN = 0xffe8b33a, DANGER = 0xffff5d5d, TILE = 0xff121418;
    public static final Typeface SANS = Typeface.create("sans-serif", Typeface.NORMAL);
    public static final Typeface SANS_MEDIUM = Typeface.create("sans-serif-medium", Typeface.NORMAL);
    public static final Typeface SANS_BOLD = Typeface.create("sans-serif", Typeface.BOLD);
    public static final Typeface MONO = Typeface.MONOSPACE;

    public static int dp(Context c, float v) { return Math.round(v * c.getResources().getDisplayMetrics().density); }

    public static GradientDrawable surface(Context c, int color, float radius) {
        GradientDrawable d = new GradientDrawable();
        d.setColor(color);
        d.setCornerRadius(dp(c, radius));
        return d;
    }
    public static GradientDrawable outlined(Context c, int color, int stroke, float radius) {
        GradientDrawable d = surface(c, color, radius);
        d.setStroke(Math.max(1, dp(c, 1)), stroke);
        return d;
    }
    public static Drawable touch(Context c, int color, float radius) {
        return new RippleDrawable(ColorStateList.valueOf(0x22ffffff), surface(c, color, radius), surface(c, 0xffffffff, radius));
    }
    public static Drawable touchOutlined(Context c, int color, int stroke, float radius) {
        return new RippleDrawable(ColorStateList.valueOf(0x22ffffff), outlined(c, color, stroke, radius), surface(c, 0xffffffff, radius));
    }
    /** Rounded top corners only, for bottom sheets. */
    public static GradientDrawable sheet(Context c) {
        GradientDrawable d = new GradientDrawable();
        d.setColor(SURFACE);
        float r = dp(c, 20);
        d.setCornerRadii(new float[]{r, r, r, r, 0, 0, 0, 0});
        return d;
    }

    public static int toneColor(String tone) {
        switch (tone) {
            case "active": return ACCENT;
            case "done": return OK;
            case "paused": case "choose": return WARN;
            case "error": return DANGER;
            default: return TEXT_3;
        }
    }

    /** Thin rounded progress bar; indeterminate mode animates a moving segment. */
    public static final class Bar extends View {
        private final Paint track = new Paint(Paint.ANTI_ALIAS_FLAG), fill = new Paint(Paint.ANTI_ALIAS_FLAG);
        private float value = 0f;
        private boolean indeterminate;
        private final RectF r = new RectF();
        public Bar(Context c) {
            super(c);
            track.setColor(LINE);
            fill.setColor(ACCENT);
            setImportantForAccessibility(IMPORTANT_FOR_ACCESSIBILITY_YES);
        }
        public void set(float fraction, boolean indeterminate, int color) {
            float v = Math.max(0f, Math.min(1f, fraction));
            boolean changed = v != value || indeterminate != this.indeterminate || fill.getColor() != color;
            value = v; this.indeterminate = indeterminate; fill.setColor(color);
            setContentDescription(indeterminate ? "Progress pending" : Math.round(v * 100) + " percent");
            if (changed || indeterminate) invalidate();
        }
        @Override protected void onDraw(Canvas canvas) {
            float h = getHeight(), w = getWidth(), rad = h / 2f;
            r.set(0, 0, w, h);
            canvas.drawRoundRect(r, rad, rad, track);
            if (indeterminate) {
                float t = (SystemClock.uptimeMillis() % 1400) / 1400f;
                float seg = w * 0.28f, x = -seg + (w + seg) * t;
                r.set(Math.max(0, x), 0, Math.min(w, x + seg), h);
                if (r.width() > 0) canvas.drawRoundRect(r, rad, rad, fill);
                postInvalidateOnAnimation();
            } else if (value > 0) {
                r.set(0, 0, Math.max(h, w * value), h);
                canvas.drawRoundRect(r, rad, rad, fill);
            }
        }
    }

    /** Stroke icons drawn on a 24-unit grid, so they stay crisp at any density with no image assets. */
    public static final class Icon extends View {
        public static final int TRANSFERS = 0, LIBRARY = 1, SETTINGS = 2, PLUS = 3, PAUSE = 4, PLAY = 5, MORE = 6, FILE = 7, CHECK = 8, PASTE = 9, LOGO = 10;
        private final int kind;
        private int color;
        private final Paint p = new Paint(Paint.ANTI_ALIAS_FLAG);
        private final Path path = new Path();
        public Icon(Context c, int kind, int color) {
            super(c);
            this.kind = kind; this.color = color;
            setImportantForAccessibility(IMPORTANT_FOR_ACCESSIBILITY_NO);
        }
        public void setColor(int color) { if (this.color != color) { this.color = color; invalidate(); } }
        @Override protected void onDraw(Canvas c) {
            c.save();
            c.scale(getWidth() / 24f, getHeight() / 24f);
            p.setColor(color);
            p.setStyle(Paint.Style.STROKE);
            p.setStrokeWidth(kind == LOGO ? 2.1f : 1.8f);
            p.setStrokeCap(Paint.Cap.ROUND);
            p.setStrokeJoin(Paint.Join.ROUND);
            path.reset();
            switch (kind) {
                case TRANSFERS:
                    c.drawLine(12, 4, 12, 15, p);
                    path.moveTo(7.5f, 10.5f); path.lineTo(12, 15); path.lineTo(16.5f, 10.5f); c.drawPath(path, p);
                    c.drawLine(5, 19.5f, 19, 19.5f, p);
                    break;
                case LIBRARY:
                    path.moveTo(3.5f, 7); path.lineTo(3.5f, 18.5f); path.quadTo(3.5f, 19.5f, 4.5f, 19.5f); path.lineTo(19.5f, 19.5f);
                    path.quadTo(20.5f, 19.5f, 20.5f, 18.5f); path.lineTo(20.5f, 9); path.quadTo(20.5f, 8, 19.5f, 8); path.lineTo(11.5f, 8);
                    path.lineTo(9.5f, 5.5f); path.lineTo(4.5f, 5.5f); path.quadTo(3.5f, 5.5f, 3.5f, 7); c.drawPath(path, p);
                    break;
                case SETTINGS:
                    c.drawCircle(12, 12, 3, p);
                    for (int a = 0; a < 8; a++) {
                        double r = a * Math.PI / 4;
                        c.drawLine(12 + (float) Math.cos(r) * 6.2f, 12 + (float) Math.sin(r) * 6.2f, 12 + (float) Math.cos(r) * 8.6f, 12 + (float) Math.sin(r) * 8.6f, p);
                    }
                    c.drawCircle(12, 12, 6.2f, p);
                    break;
                case PLUS:
                    p.setStrokeWidth(2.2f);
                    c.drawLine(12, 5, 12, 19, p); c.drawLine(5, 12, 19, 12, p);
                    break;
                case PAUSE:
                    p.setStrokeWidth(2.4f);
                    c.drawLine(9, 6.5f, 9, 17.5f, p); c.drawLine(15, 6.5f, 15, 17.5f, p);
                    break;
                case PLAY:
                    p.setStyle(Paint.Style.FILL_AND_STROKE);
                    path.moveTo(8.5f, 6); path.lineTo(18, 12); path.lineTo(8.5f, 18); path.close(); c.drawPath(path, p);
                    break;
                case MORE:
                    p.setStyle(Paint.Style.FILL);
                    c.drawCircle(6, 12, 1.6f, p); c.drawCircle(12, 12, 1.6f, p); c.drawCircle(18, 12, 1.6f, p);
                    break;
                case FILE:
                    path.moveTo(6, 3.5f); path.lineTo(14, 3.5f); path.lineTo(18.5f, 8); path.lineTo(18.5f, 20.5f); path.lineTo(6, 20.5f); path.close();
                    c.drawPath(path, p); path.reset(); path.moveTo(14, 3.5f); path.lineTo(14, 8); path.lineTo(18.5f, 8); c.drawPath(path, p);
                    break;
                case CHECK:
                    p.setStrokeWidth(2.2f);
                    path.moveTo(5.5f, 12.5f); path.lineTo(10, 17); path.lineTo(18.5f, 7.5f); c.drawPath(path, p);
                    break;
                case PASTE:
                    c.drawRoundRect(6, 5, 18, 20.5f, 2, 2, p);
                    c.drawRoundRect(9, 3.5f, 15, 6.5f, 1, 1, p);
                    break;
                case LOGO:
                    // Harbor monogram: two piers and the arrival chevron between them.
                    c.drawLine(7.1f, 5.6f, 7.1f, 18.4f, p); c.drawLine(16.9f, 5.6f, 16.9f, 18.4f, p);
                    path.moveTo(7.1f, 10.3f); path.lineTo(12, 14.4f); path.lineTo(16.9f, 10.3f); c.drawPath(path, p);
                    break;
            }
            c.restore();
        }
    }
}
