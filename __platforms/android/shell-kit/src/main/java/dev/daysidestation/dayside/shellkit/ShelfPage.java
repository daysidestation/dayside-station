package dev.daysidestation.dayside.shellkit;

import android.app.Activity;
import android.graphics.Bitmap;
import android.os.Handler;
import android.os.Looper;
import android.text.TextUtils;
import android.view.Gravity;
import android.view.View;
import android.widget.ImageView;
import android.widget.LinearLayout;
import android.widget.TextView;

import dev.daysidestation.dayside.shellkit.DaysideTheme.Radius;
import dev.daysidestation.dayside.shellkit.DaysideTheme.Type;

import org.json.JSONArray;
import org.json.JSONObject;

import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * The Library's shelves as the phone draws them (phone 395): each group's heading as a rail, then its shelves as
 * square tiles, four across (LibraryTiles), each the shelf's art (a clay emblem cropped to itself), a mosaic of its
 * newest covers, or its kind's glyph, with its title under it. Drawn by the Library page and by the Play tab, which
 * opens with the library under what is playing and the household's own playlists (owner, 2026-12-16).
 */
public final class ShelfPage {
    /** A tile's tap: the shelf as home answered it, and the picture its page opens with. */
    public interface OnShelf { void open(JSONObject tile, String openArt); }

    private final Activity activity;
    private final DaysideTheme t;
    private final OnShelf onShelf;
    private final Handler main = new Handler(Looper.getMainLooper());
    private static final ExecutorService ART = Executors.newFixedThreadPool(3);

    public ShelfPage(Activity activity, DaysideTheme t, OnShelf onShelf) {
        this.activity = activity;
        this.t = t;
        this.onShelf = onShelf;
    }

    /** The shelf count of home's answer ({groups:[{title, shelves:[…]}]}). */
    public static int shelves(JSONObject answer) {
        JSONArray groups = answer == null ? null : answer.optJSONArray("groups");
        int n = 0;
        for (int g = 0; groups != null && g < groups.length(); g++) {
            JSONArray s = groups.optJSONObject(g) == null ? null : groups.optJSONObject(g).optJSONArray("shelves");
            n += s == null ? 0 : s.length();
        }
        return n;
    }

    /**
     * Every group of {@code answer} into {@code box} (emptied first), at {@code contentPx} across.
     * {@code firstHasRoom}: the first heading keeps a group's room above it (the Play tab, where it follows the playlists).
     */
    public void draw(LinearLayout box, JSONObject answer, int contentPx, boolean firstHasRoom) {
        box.removeAllViews();
        JSONArray groups = answer == null ? null : answer.optJSONArray("groups");
        int side = LibraryTiles.tileWidth(Math.min(contentPx, dp(WindowClass.PAGE_MAX_DP)), dp(LibraryTiles.GAP_DP));
        for (int g = 0; groups != null && g < groups.length(); g++) {
            JSONObject group = groups.optJSONObject(g);
            JSONArray tiles = group == null ? null : group.optJSONArray("shelves");
            if (tiles == null || tiles.length() == 0) continue;
            box.addView(heading(group.optString("title"), firstHasRoom || box.getChildCount() > 0));
            LibraryViews.Columns grid = new LibraryViews.Columns(activity, LibraryTiles.COLUMNS, dp(LibraryTiles.GAP_DP));
            for (int i = 0; i < tiles.length(); i++) {
                JSONObject tile = tiles.optJSONObject(i);
                if (tile != null) grid.addView(tile(tile, side));
            }
            box.addView(grid, new LinearLayout.LayoutParams(-1, -2));
        }
    }

    /** A group's heading as a rail that partitions the page: its name, then a hairline to the page's edge. */
    private View heading(String title, boolean room) {
        return rail(activity, t, title, room);
    }

    /**
     * The Library's group heading (a rail: the name, then a hairline to the page's edge), for a section the
     * caller draws below the shelves in the same voice (the Play tab's Games and Setup).
     */
    public static View rail(Activity activity, DaysideTheme t, String title, boolean room) {
        java.util.function.IntUnaryOperator dp = v -> Math.round(v * activity.getResources().getDisplayMetrics().density);
        LinearLayout rail = new LinearLayout(activity);
        rail.setGravity(Gravity.CENTER_VERTICAL);
        rail.setPadding(0, dp.applyAsInt(room ? Space.XL : Space.S), 0, dp.applyAsInt(Space.S));
        TextView h = t.text(activity, title, Type.TITLE, t.ink, true);
        if (android.os.Build.VERSION.SDK_INT >= 28) h.setAccessibilityHeading(true);
        rail.addView(h, new LinearLayout.LayoutParams(-2, -2));
        View rule = new View(activity);
        rule.setBackgroundColor(DaysideTheme.withAlpha(t.ink, 0x33));
        rule.setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_NO);
        LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(0, Math.max(1, dp.applyAsInt(1)), 1);
        lp.setMarginStart(dp.applyAsInt(Space.M));
        rail.addView(rule, lp);
        return rail;
    }

    /** One shelf: the square (art, mosaic or glyph) and its title; a tap opens its level. */
    private View tile(JSONObject tile, int side) {
        final String title = tile.optString("title"), art = tile.optString("art", "");
        final float corner = t.radius(Radius.SMALL);
        LinearLayout cell = new LinearLayout(activity);
        cell.setOrientation(LinearLayout.VERTICAL);
        LibraryViews.Square square = new LibraryViews.Square(activity);
        square.setClipToOutline(true);
        square.setOutlineProvider(new android.view.ViewOutlineProvider() {
            @Override public void getOutline(View v, android.graphics.Outline o) { o.setRoundRect(0, 0, v.getWidth(), v.getHeight(), corner); }
        });
        JSONArray covers = tile.optJSONArray("covers");
        int n = covers == null ? 0 : Math.min(4, covers.length());
        if (!art.isEmpty()) {
            // The emblem sits on the page's own colour: no fill, no scrim of ours under it.
            ImageView pic = new ImageView(activity);
            pic.setScaleType(ImageView.ScaleType.CENTER_CROP);
            square.addView(pic, new android.widget.FrameLayout.LayoutParams(-1, -1));
            load(LibraryTiles.sized(art, side), side, true, pic::setImageBitmap);
        } else if (n > 0) {
            square.setBackground(t.round(t.surface, Radius.SMALL));
            LibraryViews.Mosaic mosaic = new LibraryViews.Mosaic(activity, n);
            square.addView(mosaic, new android.widget.FrameLayout.LayoutParams(-1, -1));
            for (int i = 0; i < n; i++) {
                final int at = i;
                load(covers.optString(i), Math.max(1, side / (n == 1 ? 1 : 2)) * 2, false, b -> mosaic.set(at, b));
            }
        } else {
            ImageView glyph = new ImageView(activity);
            CoverGlyph.behind(glyph, t, CoverGlyph.Kind.valueOf(LibraryTiles.glyph(tile.optString("kind", null))), side, corner);
            square.addView(glyph, new android.widget.FrameLayout.LayoutParams(-1, -1));
        }
        cell.addView(square, new LinearLayout.LayoutParams(-1, -2));
        TextView name = t.text(activity, title, Type.LABEL, t.ink, true);
        name.setMaxLines(2);
        name.setGravity(Gravity.CENTER_HORIZONTAL);
        // A long single word ("Documentaries") breaks with a hyphen, never bare mid-word.
        name.setHyphenationFrequency(android.text.Layout.HYPHENATION_FREQUENCY_FULL);
        name.setEllipsize(TextUtils.TruncateAt.END);
        name.setPadding(0, dp(LibraryTiles.TEXT_GAP_DP), 0, 0);
        cell.addView(name);
        cell.setContentDescription(title);
        // The ripple and the long-press tint keep to the tile's rounded shape (DaysideTheme.pressable's mask).
        cell.setForeground(t.pressable(DaysideTheme.round(0x00000000, corner)));
        UiTelemetry.tag(cell, "browse.shelf");
        // A shelf whose square is one cover (a songbook) opens with that cover in its header from the first frame.
        final String openArt = !art.isEmpty() || n != 1 ? art : covers.optString(0, "");
        cell.setOnClickListener(v -> {
            UiTelemetry.event("Browse", "browse.shelf_open", new JSONObject(java.util.Map.of("shelf", tile.optString("key"))));
            onShelf.open(tile, openArt);
        });
        return cell;
    }

    /** A shelf's picture at {@code px}; {@code emblem}: cropped to its emblem (LibraryTiles.emblemBox), off the main thread. */
    private void load(String url, int px, boolean emblem, java.util.function.Consumer<Bitmap> into) {
        if (url == null || url.isEmpty()) return;
        String key = emblem ? url + "#emblem" : url;
        Bitmap cropped = emblem ? EMBLEMS.get(key) : null;
        if (cropped != null) { into.accept(cropped); return; }
        Bitmap hit = emblem ? null : PlaylistArtwork.cached(url, px);
        if (hit != null) { into.accept(hit); return; }
        ART.execute(() -> {
            Bitmap b = PlaylistArtwork.load(url, px);
            if (b != null && emblem) {
                b = toEmblem(b);
                EMBLEMS.put(key, b);
            }
            Bitmap shown = b;
            if (shown != null) main.post(() -> { if (!activity.isFinishing() && !activity.isDestroyed()) into.accept(shown); });
        });
    }

    /** Shelf art cropped to its emblem, by URL: the next draw (here or on the other page) uses the same at once. */
    private static final android.util.LruCache<String, Bitmap> EMBLEMS = new android.util.LruCache<String, Bitmap>(8 * 1024 * 1024) {
        @Override protected int sizeOf(String key, Bitmap value) { return Math.max(1, value.getAllocationByteCount()); }
    };

    /** {@code b} cropped to its emblem with a little room (LibraryTiles.emblemBox), read from a 64 px copy; b itself when there is nothing to crop. */
    private static Bitmap toEmblem(Bitmap b) {
        final int probe = 64;
        Bitmap small = Bitmap.createScaledBitmap(b, probe, probe, true);
        int[] px = new int[probe * probe];
        small.getPixels(px, 0, probe, 0, 0, probe, probe);
        int[] box = LibraryTiles.emblemBox(px, probe, probe);
        if (box == null) return b;
        float sx = b.getWidth() / (float) probe, sy = b.getHeight() / (float) probe;
        int l = Math.round(box[0] * sx), top = Math.round(box[1] * sy);
        int w = Math.min(b.getWidth() - l, Math.round((box[2] - box[0]) * sx)), h = Math.min(b.getHeight() - top, Math.round((box[3] - box[1]) * sy));
        return w <= 0 || h <= 0 ? b : Bitmap.createBitmap(b, l, top, w, h);
    }

    private int dp(int v) { return Math.round(v * activity.getResources().getDisplayMetrics().density); }
}
