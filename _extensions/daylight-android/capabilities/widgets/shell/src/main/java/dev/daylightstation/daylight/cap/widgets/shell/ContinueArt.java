package dev.daylightstation.daylight.cap.widgets.shell;

import android.graphics.Bitmap;
import android.graphics.Canvas;
import android.graphics.Paint;
import android.graphics.Rect;
import android.graphics.RectF;
import android.util.LruCache;

import org.json.JSONObject;

/**
 * A Continue row's one 16:9 picture tile (owner, phone 392), chosen in ContinueList.pick's order: the item's own
 * landscape still, else the film's or show's landscape background art ({@code backdrop}, from the payload), else
 * the cover whole at the tile's full height on a blurred, darkened copy of itself scaled to fill the tile.
 * Nothing is stretched. The chosen tile is kept per item, so a redraw of the list draws it in the same frame.
 */
final class ContinueArt {
    private ContinueArt() { }

    /** The blurred backdrop is drawn at an eighth of the tile, then blurred: cheap, and smooth once scaled up. */
    private static final int DOWNSCALE = 8;
    /** The blur's radius on the tile, dp (owner: about 24 dp). */
    static final int BLUR_DP = 24;
    /** The darkening over the blurred copy: about 45 % black. */
    static final int DARK = 0x73000000;
    /** The longest side the pictures are read at. */
    private static final int READ_PX = 360;

    /** A chosen tile: the picture to draw (filling the tile) and which kind it is. */
    static final class Tile {
        final Bitmap bitmap;
        final String kind;
        Tile(Bitmap bitmap, String kind) { this.bitmap = bitmap; this.kind = kind; }
    }

    private static final LruCache<String, Tile> CHOSEN = new LruCache<>(48);

    /** The cache key: the item and the two pictures it names (a changed picture chooses again). */
    static String key(JSONObject item) {
        return item.optString("contentId") + "|" + item.optString("art") + "|" + item.optString("backdrop");
    }

    /** The tile chosen before for {@code key}, or null. */
    static Tile cached(String key) { return CHOSEN.get(key); }

    /**
     * Chooses and draws the tile (off the main thread: it reads pictures). Null when nothing loaded; the glyph
     * stays and the next draw tries again.
     */
    static Tile make(String key, String own, String backdrop, int tileW, int tileH, float blurPx) {
        Bitmap mine = read(own);
        Bitmap back = mine != null && ContinueList.landscape(mine.getWidth(), mine.getHeight()) ? null : read(backdrop);
        String kind = ContinueList.pick(w(mine), h(mine), w(back), h(back));
        Tile tile;
        switch (kind) {
            case ContinueList.STILL: tile = new Tile(mine, kind); break;
            case ContinueList.BACKDROP: tile = new Tile(back, kind); break;
            case ContinueList.BLURRED: tile = new Tile(blurred(mine != null ? mine : back, tileW, tileH, blurPx), kind); break;
            default: return null;
        }
        CHOSEN.put(key, tile);
        return tile;
    }

    private static Bitmap read(String url) {
        if (url == null || url.isEmpty()) return null;
        Bitmap hit = dev.daylightstation.daylight.shellkit.PlaylistArtwork.cached(url, READ_PX);
        return hit != null ? hit : dev.daylightstation.daylight.shellkit.PlaylistArtwork.load(url, READ_PX);
    }

    private static int w(Bitmap b) { return b == null ? 0 : b.getWidth(); }
    private static int h(Bitmap b) { return b == null ? 0 : b.getHeight(); }

    /** The cover whole, centred at the tile's height, on a blurred and darkened copy of itself filling the tile. */
    static Bitmap blurred(Bitmap cover, int tileW, int tileH, float blurPx) {
        tileW = Math.max(1, tileW);
        tileH = Math.max(1, tileH);
        Paint smooth = new Paint(Paint.FILTER_BITMAP_FLAG | Paint.ANTI_ALIAS_FLAG);
        int sw = Math.max(4, tileW / DOWNSCALE), sh = Math.max(4, tileH / DOWNSCALE);
        Bitmap small = Bitmap.createBitmap(sw, sh, Bitmap.Config.ARGB_8888);
        new Canvas(small).drawBitmap(cover, cropToFill(cover.getWidth(), cover.getHeight(), sw, sh), new Rect(0, 0, sw, sh), smooth);
        int[] px = new int[sw * sh];
        small.getPixels(px, 0, sw, 0, 0, sw, sh);
        ContinueList.blur(px, sw, sh, Math.max(1, Math.round(blurPx / DOWNSCALE)), 3);
        small.setPixels(px, 0, sw, 0, 0, sw, sh);
        Bitmap out = Bitmap.createBitmap(tileW, tileH, Bitmap.Config.ARGB_8888);
        Canvas c = new Canvas(out);
        c.drawBitmap(small, null, new Rect(0, 0, tileW, tileH), smooth);
        c.drawColor(DARK);
        int whole = ContinueList.wholeWidth(tileW, tileH, cover.getWidth(), cover.getHeight());
        float left = (tileW - whole) / 2f;
        c.drawBitmap(cover, null, new RectF(left, 0, left + whole, tileH), smooth);
        small.recycle();
        return out;
    }

    /** The centre part of a {@code w} x {@code h} picture with the shape of {@code tw} x {@code th}. */
    private static Rect cropToFill(int w, int h, int tw, int th) {
        float want = tw / (float) th;
        if (w / (float) h > want) {
            int cw = Math.round(h * want);
            return new Rect((w - cw) / 2, 0, (w - cw) / 2 + cw, h);
        }
        int ch = Math.round(w / want);
        return new Rect(0, (h - ch) / 2, w, (h - ch) / 2 + ch);
    }
}
