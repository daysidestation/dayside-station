package dev.daysidestation.dayside.cap.mediaservice.shell;

import android.app.Activity;
import android.content.res.ColorStateList;
import android.graphics.Bitmap;
import android.graphics.drawable.InsetDrawable;
import android.os.Handler;
import android.os.Looper;
import android.text.TextUtils;
import android.view.View;
import android.widget.FrameLayout;
import android.widget.ImageView;
import android.widget.LinearLayout;
import android.widget.TextView;
import android.widget.PopupMenu;

import dev.daysidestation.dayside.shellkit.AdaptiveGrid;
import dev.daysidestation.dayside.shellkit.DaysideTheme;
import dev.daysidestation.dayside.shellkit.DaysideTheme.Type;
import dev.daysidestation.dayside.shellkit.PlaylistArtwork;
import dev.daysidestation.dayside.shellkit.MediaHistory;
import dev.daysidestation.dayside.shellkit.Space;
import dev.daysidestation.dayside.shellkit.UiTelemetry;

import org.json.JSONObject;

import java.util.List;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ExecutorService;

/**
 * A player's shelf on its page: what is pinned to it, then what was played on it, four across and
 * at most two rows (ShelfTiles). Home keeps both, so every phone shows the same shelf. A tap plays
 * the tile on the player; the menu or a long press toggles its pin. The last answer per player is
 * kept for the life of the process, so the shelf draws at once and is refreshed behind.
 *
 * <p>Shown on a screen's start panel in Now playing and above Recent searches when search plays on
 * a player. Takes no room when the player has neither pins nor plays.
 */
final class DeviceShelf {
    /** Starts a tile on the player: {@code mediaId} is the tile's (ShelfTiles.Tile.mediaId), read by Starting.screenLoad. */
    interface Play { void start(String mediaId, String title, String art); }

    private static final long WAIT_MS = 6_000;
    private static final int COVER_PX = 240;
    private static final Map<String, JSONObject> lastShelf = new ConcurrentHashMap<>();

    private final Activity activity;
    private final DaysideTheme t;
    private final PayloadMedia media;
    private final ExecutorService io;
    private final String device;
    private final String shelfKey;
    private final Play play;
    private final Handler main = new Handler(Looper.getMainLooper());
    private final LinearLayout root;
    private final AdaptiveGrid grid;
    private final TextView heading;

    DeviceShelf(Activity a, DaysideTheme t, PayloadMedia media, ExecutorService io, String device, Play play) {
        activity = a;
        this.t = t;
        this.media = media;
        this.io = io;
        this.device = device;
        shelfKey = new MediaHistory().memoryKey(device);
        this.play = play;
        root = new LinearLayout(a);
        root.setOrientation(LinearLayout.VERTICAL);
        heading = t.text(a, "Played here", Type.LABEL, t.inkMuted, true);
        heading.setPaddingRelative(dp(16), dp(Space.L), dp(16), dp(Space.S));
        if (android.os.Build.VERSION.SDK_INT >= 28) heading.setAccessibilityHeading(true);
        root.addView(heading);
        grid = new AdaptiveGrid(a, 64, ShelfTiles.COLUMNS).gutter(Space.S).rowGap(Space.M);
        grid.setPaddingRelative(dp(16), 0, dp(16), 0);
        root.addView(grid, new LinearLayout.LayoutParams(-1, -2));
        root.setVisibility(View.GONE);
        JSONObject known = lastShelf.get(shelfKey);
        if (known != null) draw(known);
    }

    View view() { return root; }

    /** Asks home for the shelf (off the main thread) and redraws when it answers. */
    void refresh() {
        io.execute(() -> {
            try {
                JSONObject answer = new JSONObject(media.screenShelf(device, WAIT_MS));
                if (!answer.optBoolean("ok", false)) return;
                lastShelf.put(shelfKey, answer);
                main.post(() -> { if (!activity.isFinishing()) draw(answer); });
            } catch (Exception unreachable) {
                // The last shelf stays; without one the panel has no shelf.
            }
        });
    }

    private void draw(JSONObject shelf) {
        List<ShelfTiles.Tile> tiles = ShelfTiles.of(shelf);
        grid.removeAllViews();
        boolean anyPinned = false;
        for (ShelfTiles.Tile tile : tiles) {
            grid.addItem(tileView(tile));
            anyPinned |= tile.pinned;
        }
        heading.setText(anyPinned ? "Pinned and played here" : "Played here");
        root.setVisibility(tiles.isEmpty() ? View.GONE : View.VISIBLE);
    }

    private View tileView(ShelfTiles.Tile tile) {
        LinearLayout cell = new LinearLayout(activity);
        cell.setOrientation(LinearLayout.VERTICAL);
        FrameLayout frame = new FrameLayout(activity);
        ImageView cover = new SquareImage(activity);
        cover.setScaleType(ImageView.ScaleType.CENTER_CROP);
        cover.setBackground(t.round(t.surfaceVariant, DaysideTheme.Radius.SMALL));
        cover.setClipToOutline(true);
        cover.setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_NO);
        frame.addView(cover, new FrameLayout.LayoutParams(-1, -2));
        if (tile.pinned) {
            ImageView pin = new ImageView(activity);
            pin.setImageResource(dev.daysidestation.dayside.shellkit.R.drawable.dayside_ic_pin);
            pin.setImageTintList(ColorStateList.valueOf(t.primary));
            android.graphics.drawable.GradientDrawable ring = new android.graphics.drawable.GradientDrawable();
            ring.setShape(android.graphics.drawable.GradientDrawable.OVAL);
            ring.setColor(t.surface);
            pin.setBackground(ring);
            pin.setPadding(dp(3), dp(3), dp(3), dp(3));
            FrameLayout.LayoutParams lp = new FrameLayout.LayoutParams(dp(22), dp(22), android.view.Gravity.TOP | android.view.Gravity.START);
            lp.setMargins(dp(4), dp(4), dp(4), 0);
            frame.addView(pin, lp);
        }
        ImageView more = new ImageView(activity);
        more.setImageResource(dev.daysidestation.dayside.shellkit.R.drawable.dayside_ic_more);
        more.setImageTintList(ColorStateList.valueOf(t.ink));
        // On a four-column phone shelf a full 48dp fill hides nearly half the cover.
        // Keep the hit area, with a 24dp badge inset 4dp from the outer corner.
        boolean rtl = activity.getResources().getConfiguration().getLayoutDirection() == View.LAYOUT_DIRECTION_RTL;
        int left = dp(rtl ? 4 : 20), right = dp(rtl ? 20 : 4);
        more.setBackground(new InsetDrawable(t.pressable(DaysideTheme.round(t.surface, dp(12))),
                left, dp(4), right, dp(20)));
        more.setPadding(left + dp(2), dp(6), right + dp(2), dp(22));
        String action = tile.pinAction();
        more.setContentDescription(action + " " + tile.title + ", menu");
        more.setFocusable(true);
        more.setOnClickListener(v -> {
            PopupMenu menu = new PopupMenu(activity, v);
            menu.getMenu().add(action);
            menu.setOnMenuItemClickListener(item -> {
                togglePin(tile);
                return true;
            });
            menu.show();
        });
        frame.addView(more, new FrameLayout.LayoutParams(dp(48), dp(48),
                android.view.Gravity.TOP | android.view.Gravity.END));
        cell.addView(frame, new LinearLayout.LayoutParams(-1, -2));
        TextView title = t.text(activity, tile.title, Type.LABEL, t.ink, false);
        title.setMaxLines(2);
        title.setEllipsize(TextUtils.TruncateAt.END);
        title.setPadding(0, dp(Space.XS), 0, 0);
        cell.addView(title);
        loadCover(cover, tile.thumbnail);

        cell.setBackground(t.pressable(t.round(0x00000000, DaysideTheme.Radius.SMALL)));
        cell.setContentDescription(tile.title + (tile.pinned ? ", pinned" : ""));
        UiTelemetry.tag(cell, tile.pinned ? "shelf.pinned" : "shelf.played");
        cell.setOnClickListener(v -> {
            UiTelemetry.note(PayloadMedia.OBSERVE, "remote.shelf.play", "device", device, "id", tile.mediaId,
                    "pinned", tile.pinned, "kind", tile.kind);
            play.start(tile.mediaId, tile.title, tile.thumbnail);
        });
        cell.setOnLongClickListener(v -> { togglePin(tile); return true; });
        return cell;
    }

    private void togglePin(ShelfTiles.Tile tile) {
        boolean on = !tile.pinned;
        io.execute(() -> {
            boolean done;
            try { done = new JSONObject(media.screenPin(device, tile.item(), on, WAIT_MS)).optBoolean("ok", false); }
            catch (Exception failed) { done = false; }
            final boolean ok = done;
            main.post(() -> {
                if (activity.isFinishing()) return;
                // The shelf shows the pin; only a failure is said.
                if (!ok) QueueSnackbar.show(activity, "Couldn't reach home to " + (on ? "pin " : "unpin ") + tile.title, null);
                if (ok) refresh();
            });
        });
    }

    private void loadCover(ImageView cover, String art) {
        if (art == null || art.isEmpty()) {
            cover.setImageResource(dev.daysidestation.dayside.shellkit.R.drawable.dayside_ic_video);
            cover.setImageTintList(ColorStateList.valueOf(t.inkMuted));
            cover.setScaleType(ImageView.ScaleType.CENTER_INSIDE);
            return;
        }
        Bitmap seen = PlaylistArtwork.cached(art, COVER_PX);
        if (seen != null) { cover.setImageBitmap(seen); return; }
        io.execute(() -> {
            Bitmap b = PlaylistArtwork.load(art, COVER_PX);
            if (b != null) main.post(() -> cover.setImageBitmap(b));
        });
    }

    private int dp(int v) { return Math.round(v * activity.getResources().getDisplayMetrics().density); }

    /** A cover as tall as it is wide. */
    private static final class SquareImage extends ImageView {
        SquareImage(android.content.Context c) { super(c); }
        @Override protected void onMeasure(int w, int h) { super.onMeasure(w, w); }
    }
}
