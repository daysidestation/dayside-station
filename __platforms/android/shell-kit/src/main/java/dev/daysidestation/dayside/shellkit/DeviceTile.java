package dev.daysidestation.dayside.shellkit;

import android.content.Context;
import android.content.res.ColorStateList;
import android.graphics.Bitmap;
import android.graphics.Canvas;
import android.graphics.Paint;
import android.os.SystemClock;
import android.text.TextUtils;
import android.view.Gravity;
import android.view.View;
import android.widget.FrameLayout;
import android.widget.ImageView;
import android.widget.LinearLayout;
import android.widget.TextView;

import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * The device tile (DeviceTileModel says what it shows): the one view for a device with its status, in Move to…,
 * "Show what's playing on", the Devices tab and Send to. TileGrid and AdaptiveGrid lay tiles out; a tile is a cell.
 *
 * <pre>
 *  [box]  Name ················ 12:04
 *         ━━━━━━━━━━━━━──────────────   1 dp: played in the accent, the rest the divider colour
 *         Title playing (one line)
 * </pre>
 *
 * Idle, the line and the bar are gone and the icon and the name sit centred at the same minimum height. While
 * something plays the box holds its thumbnail, cropped and rounded. The bar moves on once a second while the tile
 * is attached (an open sheet, a shown tab) and stops when it is detached.
 */
public final class DeviceTile extends LinearLayout {
    /** A tile's size: a sheet's row (Move to…, Send to) or the Devices tab's card. */
    public enum Size {
        ROW(40, 56, false), CARD(48, 68, true);
        public final int boxDp, minDp;
        final boolean filled;
        Size(int boxDp, int minDp, boolean filled) { this.boxDp = boxDp; this.minDp = minDp; this.filled = filled; }
    }

    private static final ExecutorService COVERS = Executors.newSingleThreadExecutor(r -> {
        Thread t = new Thread(r, "Dayside-device-tile");
        t.setDaemon(true);
        return t;
    });

    private final DaysideTheme theme;
    private final Size size;
    private final float density;
    private final FrameLayout box;
    private final ImageView picture;
    private final TextView name, time, line;
    private final Hairline bar;
    private final LinearLayout end;
    private int icon;
    private boolean current;
    private DeviceTileModel model = DeviceTileModel.idle("");
    private final Runnable tick = this::tick;

    public DeviceTile(Context c, DaysideTheme theme, Size size, int icon) {
        super(c);
        this.theme = theme;
        this.size = size;
        this.icon = icon;
        density = c.getResources().getDisplayMetrics().density;
        setGravity(Gravity.CENTER_VERTICAL);
        setMinimumHeight(dp(size.minDp));
        if (size.filled) {
            setPadding(dp(Space.S), dp(Space.S), dp(Space.S), dp(Space.S));
            setBackground(theme.pressable(theme.round(theme.surface, DaysideTheme.Radius.MEDIUM)));
        } else {
            setPaddingRelative(dp(Space.M), dp(Space.S), dp(Space.S), dp(Space.S));
            setBackground(theme.pressable(null));
        }
        box = new FrameLayout(c);
        box.setClipChildren(false);
        picture = new ImageView(c);
        picture.setBackground(theme.round(theme.surfaceVariant, DaysideTheme.Radius.SMALL));
        picture.setClipToOutline(true);
        picture.setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_NO);
        box.addView(picture, new FrameLayout.LayoutParams(dp(size.boxDp), dp(size.boxDp)));
        addView(box, new LinearLayout.LayoutParams(dp(size.boxDp), dp(size.boxDp)));

        LinearLayout words = new LinearLayout(c);
        words.setOrientation(VERTICAL);
        words.setPaddingRelative(dp(Space.M), 0, 0, 0);
        LinearLayout top = new LinearLayout(c);
        top.setGravity(Gravity.CENTER_VERTICAL);
        name = theme.text(c, "", size.filled ? DaysideTheme.Type.LABEL : DaysideTheme.Type.BODY, theme.ink, size.filled);
        name.setSingleLine(true);
        name.setEllipsize(TextUtils.TruncateAt.END);
        top.addView(name, new LinearLayout.LayoutParams(0, -2, 1));
        time = theme.text(c, "", DaysideTheme.Type.CAPTION, theme.inkMuted, false);
        time.setSingleLine(true);
        time.setPaddingRelative(dp(Space.XS), 0, 0, 0);
        time.setVisibility(GONE);
        top.addView(time, new LinearLayout.LayoutParams(-2, -2));
        words.addView(top, new LinearLayout.LayoutParams(-1, -2));
        bar = new Hairline(c, theme.outline, theme.primary);
        LinearLayout.LayoutParams barLp = new LinearLayout.LayoutParams(-1, Math.max(1, dp(1)));
        barLp.topMargin = dp(Space.XS);
        barLp.bottomMargin = dp(Space.XS);
        bar.setVisibility(GONE);
        words.addView(bar, barLp);
        line = theme.text(c, "", DaysideTheme.Type.LABEL, theme.inkMuted, false);
        line.setSingleLine(true);
        line.setEllipsize(TextUtils.TruncateAt.END);
        line.setVisibility(GONE);
        words.addView(line, new LinearLayout.LayoutParams(-1, -2));
        addView(words, new LinearLayout.LayoutParams(0, -2, 1));
        end = new LinearLayout(c);
        end.setGravity(Gravity.CENTER_VERTICAL);
        addView(end, new LinearLayout.LayoutParams(-2, -2));
        showIcon();
    }

    /** The device kind's icon (DeviceTileModel.kind). */
    public static int icon(DeviceTileModel.Kind kind) {
        switch (kind) {
            case DESKTOP: return R.drawable.dayside_ic_desktop;
            case TABLET: return R.drawable.dayside_ic_tablet;
            case PHONE: return R.drawable.dayside_ic_phone;
            case SPEAKER: return R.drawable.dayside_ic_speaker;
            case HEADPHONES: return R.drawable.dayside_ic_headphones;
            default: return R.drawable.dayside_ic_tv;
        }
    }

    /** The registry's type (and a speaker's name) as its icon. */
    public static int icon(String type, String name) { return icon(DeviceTileModel.kind(type, name)); }

    /** Shows {@code m}. */
    public void bind(DeviceTileModel m) {
        model = m == null ? DeviceTileModel.idle("") : m;
        name.setText(model.name);
        String second = model.secondLine();
        line.setText(second);
        line.setVisibility(second.isEmpty() ? GONE : VISIBLE);
        line.setTextColor(model.now != null && model.now.playing && !model.showsThumbnail() ? theme.primary : theme.inkMuted);
        if (model.showsThumbnail()) showThumbnail(model.now.thumbnail); else showIcon();
        setContentDescription(model.spoken());
        tick();
    }

    public DeviceTileModel model() { return model; }

    /** The one in use: the icon in the accent and the name in bold. */
    public void setCurrent(boolean on) {
        current = on;
        name.setTypeface(theme.face(on || size.filled));
        if (!model.showsThumbnail()) showIcon();
    }

    /** A view at the tile's end (a check, a menu). */
    public void setEnd(View v) {
        end.removeAllViews();
        if (v != null) end.addView(v, new LinearLayout.LayoutParams(dp(24), dp(24)));
    }

    /** A small mark on the box's corner (what the phone does with the device: the D-pad, volume). */
    public void setBadge(int badgeIcon) {
        ImageView badge = new ImageView(getContext());
        badge.setImageResource(badgeIcon);
        badge.setImageTintList(ColorStateList.valueOf(theme.primary));
        android.graphics.drawable.GradientDrawable ring = new android.graphics.drawable.GradientDrawable();
        ring.setShape(android.graphics.drawable.GradientDrawable.OVAL);
        ring.setColor(theme.surface);
        badge.setBackground(ring);
        badge.setPadding(dp(3), dp(3), dp(3), dp(3));
        badge.setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_NO);
        FrameLayout.LayoutParams blp = new FrameLayout.LayoutParams(dp(20), dp(20), Gravity.BOTTOM | Gravity.END);
        blp.setMargins(0, 0, -dp(5), -dp(5));
        box.addView(badge, blp);
    }

    /** A status dot on the box's corner (online, offline). */
    public void setDot(int color) {
        android.graphics.drawable.GradientDrawable dot = new android.graphics.drawable.GradientDrawable();
        dot.setShape(android.graphics.drawable.GradientDrawable.OVAL);
        dot.setColor(color);
        dot.setStroke(dp(3), theme.surface);
        View d = new View(getContext());
        d.setBackground(dot);
        FrameLayout.LayoutParams dlp = new FrameLayout.LayoutParams(dp(16), dp(16), Gravity.BOTTOM | Gravity.END);
        dlp.setMargins(0, 0, -dp(4), -dp(4));
        box.addView(d, dlp);
    }

    /** The second line's colour (a warning, an accent); the model's default otherwise. */
    public void setLineColor(int color) { line.setTextColor(color); }

    /** Changes the kind's icon (a type learned late). */
    public void setIcon(int kindIcon) {
        icon = kindIcon;
        if (!model.showsThumbnail()) showIcon();
    }

    /** For a sheet's layout log: the tile's height, and whether it has its second line and its bar. */
    public String frame() {
        return Math.round(getHeight() / density) + "dp" + (line.getVisibility() == VISIBLE ? "+line" : "") + (bar.getVisibility() == VISIBLE ? "+bar" : "");
    }

    private void showIcon() {
        picture.setTag(null);
        picture.setImageResource(icon);
        picture.setImageTintList(ColorStateList.valueOf(current ? theme.primary : size.filled ? theme.primary : theme.inkMuted));
        picture.setScaleType(ImageView.ScaleType.FIT_CENTER);
        int pad = Math.round(size.boxDp * 0.22f);
        picture.setPadding(dp(pad), dp(pad), dp(pad), dp(pad));
    }

    private void showThumbnail(String url) {
        if (url.equals(picture.getTag())) return;
        picture.setTag(url);
        picture.setImageTintList(null);
        picture.setPadding(0, 0, 0, 0);
        picture.setScaleType(ImageView.ScaleType.CENTER_CROP);
        int side = dp(size.boxDp);
        Bitmap hit = PlaylistArtwork.cached(url, side);
        if (hit != null) { picture.setImageBitmap(hit); return; }
        picture.setImageDrawable(null);
        COVERS.execute(() -> {
            Bitmap b = PlaylistArtwork.load(url, side);
            post(() -> {
                if (!url.equals(picture.getTag())) return;
                if (b != null) picture.setImageBitmap(b); else { picture.setTag(null); showIcon(); }
            });
        });
    }

    private void tick() {
        removeCallbacks(tick);
        long at = SystemClock.elapsedRealtime();
        float f = model.fraction(at);
        bar.setVisibility(f < 0 ? GONE : VISIBLE);
        bar.setFraction(Math.max(0f, f));
        String trailing = model.trailing(at);
        // The time only when it fits without cutting the name.
        int room = ((View) name.getParent()).getWidth();
        boolean fits = !trailing.isEmpty() && room > 0
                && name.getPaint().measureText(model.name) + time.getPaint().measureText(trailing) + dp(Space.XS) <= room;
        if (!trailing.contentEquals(time.getText())) time.setText(trailing);
        int tv = fits ? VISIBLE : GONE;
        if (time.getVisibility() != tv) time.setVisibility(tv);
        if (f >= 0 && model.now != null && model.now.playing && isAttachedToWindow()) postDelayed(tick, 1000);
    }

    @Override protected void onAttachedToWindow() {
        super.onAttachedToWindow();
        tick();
    }

    @Override protected void onDetachedFromWindow() {
        removeCallbacks(tick);
        super.onDetachedFromWindow();
    }

    @Override protected void onLayout(boolean changed, int l, int t, int r, int b) {
        super.onLayout(changed, l, t, r, b);
        // The trailing time is decided once the name has its width.
        if (changed && model.hasBar()) post(this::tick);
    }

    private int dp(int v) { return Math.round(v * density); }

    /** The 1 dp bar: the played part in the accent over the divider colour. */
    static final class Hairline extends View {
        private final Paint track = new Paint(), played = new Paint();
        private float fraction;

        Hairline(Context c, int trackColor, int playedColor) {
            super(c);
            track.setColor(trackColor);
            played.setColor(playedColor);
            setImportantForAccessibility(IMPORTANT_FOR_ACCESSIBILITY_NO);
        }

        void setFraction(float f) {
            if (f == fraction) return;
            fraction = f;
            invalidate();
        }

        @Override protected void onDraw(Canvas canvas) {
            int w = getWidth(), h = getHeight();
            canvas.drawRect(0, 0, w, h, track);
            float x = w * fraction;
            if (getLayoutDirection() == LAYOUT_DIRECTION_RTL) canvas.drawRect(w - x, 0, w, h, played);
            else canvas.drawRect(0, 0, x, h, played);
        }
    }
}
