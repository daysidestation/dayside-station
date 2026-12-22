package dev.daysidestation.dayside.cap.mediaservice.shell;

import dev.daysidestation.dayside.shellkit.SeriesLine;

import android.app.Activity;
import android.graphics.Bitmap;
import android.content.res.ColorStateList;
import android.text.InputType;
import android.text.TextUtils;
import android.view.Gravity;
import android.view.MotionEvent;
import android.view.View;
import android.view.ViewConfiguration;
import android.view.ViewGroup;
import android.widget.AbsListView;
import android.widget.BaseAdapter;
import android.widget.EditText;
import android.widget.FrameLayout;
import android.widget.ImageButton;
import android.widget.ImageView;
import android.widget.LinearLayout;
import android.widget.ListView;
import android.widget.TextView;

import androidx.media3.common.MediaItem;
import androidx.media3.common.Player;
import androidx.media3.session.MediaController;

import dev.daysidestation.dayside.cap.mediaservice.shell.QueueModel.End;
import dev.daysidestation.dayside.cap.mediaservice.shell.QueueModel.Region;
import dev.daysidestation.dayside.cap.mediaservice.shell.QueueRows.Kind;
import dev.daysidestation.dayside.cap.mediaservice.shell.QueueRows.Row;
import dev.daysidestation.dayside.shellkit.CoverGlyph;
import dev.daysidestation.dayside.shellkit.DaysideTheme;
import dev.daysidestation.dayside.shellkit.ItemSheet;
import dev.daysidestation.dayside.shellkit.DaysideTheme.Type;
import dev.daysidestation.dayside.shellkit.DrivingRadioSettings;
import dev.daysidestation.dayside.shellkit.Buttons;
import dev.daysidestation.dayside.shellkit.ListItem;
import dev.daysidestation.dayside.shellkit.Relations;
import dev.daysidestation.dayside.shellkit.Space;
import dev.daysidestation.dayside.shellkit.UiTelemetry;

import org.json.JSONArray;
import org.json.JSONObject;

import java.util.ArrayList;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.function.Supplier;

/**
 * Now playing → Queue (spec §4): sections with headers, History collapsed, drag the handle
 * to reorder, swipe left to remove with Undo, a sheet per row, Clear queued, and in the ⋮
 * Clear all but now playing and Save as playlist; the end card last. It reads the media
 * service's queue in process and redraws in place as the player moves (the scroll stays).
 * Rows are a ListView, so a 900-track playlist draws only what is on screen.
 *
 * A screen's queue (the remote) has no regions here: its items, Now playing and Up next.
 */
final class QueueStage {
    private final Activity activity;
    private final Supplier<DaysideTheme> theme;
    private final PayloadMedia media = new PayloadMedia();
    private final ExecutorService io = Executors.newSingleThreadExecutor(r -> {
        Thread t = new Thread(r, "Dayside-queue-screen");
        t.setDaemon(true);
        return t;
    });
    private final android.os.Handler main = new android.os.Handler(android.os.Looper.getMainLooper());
    private final float d;

    private final LinearLayout root;
    private final TextView title, status;
    private final ImageButton more, back;
    /** ‹: back to the player (Now playing closes the queue stage). */
    private Runnable onClose;
    private final ListView list;
    private final View dropLine;
    private final Adapter adapter = new Adapter();

    private List<Row> rows = new ArrayList<>();
    private boolean historyOpen;
    private final Set<Long> openGroups = new HashSet<>();
    private String shownKey = "";
    private MediaController controller;
    private boolean remote;
    private final Map<String, Boolean> offlineMemo = new HashMap<>();
    private boolean online = true;

    QueueStage(Activity activity, Supplier<DaysideTheme> theme) {
        this.activity = activity;
        this.theme = theme;
        this.d = activity.getResources().getDisplayMetrics().density;
        DaysideTheme t = theme.get();
        root = new LinearLayout(activity);
        root.setOrientation(LinearLayout.VERTICAL);
        // Now playing lays the queue into the page margin by a flat item's padding: the heading,
        // the status and the section lines take that padding, the rows are flat ListItems.
        // One header (2026-12-11): ‹ Queue and its ⋮. The player's header (its view switcher) is not over it:
        // the queue is the page while it is open, and Back or ‹ returns to the player.
        LinearLayout head = new LinearLayout(activity);
        head.setGravity(Gravity.CENTER_VERTICAL);
        head.setPaddingRelative(dp(ListItem.FLAT_INSET_DP - Space.M), 0, dp(ListItem.FLAT_INSET_DP - Space.M), 0);
        back = new ImageButton(activity);
        back.setImageResource(R.drawable.dayside_np_back);
        back.setBackground(t.pressable(null));
        back.setContentDescription("Back to Now playing");
        UiTelemetry.tag(back, "queue.back");
        back.setOnClickListener(v -> { if (onClose != null) onClose.run(); });
        head.addView(back, new LinearLayout.LayoutParams(dp(48), dp(48)));
        title = t.text(activity, "Queue", Type.TITLE, t.ink, true);
        if (android.os.Build.VERSION.SDK_INT >= 28) title.setAccessibilityHeading(true);   // API 28+; minSdk is 26
        head.addView(title, new LinearLayout.LayoutParams(0, -2, 1));
        more = new ImageButton(activity);
        more.setImageResource(R.drawable.dayside_np_more);
        more.setBackground(t.pressable(null));
        more.setContentDescription("Queue options");
        more.setTooltipText("Queue options");
        UiTelemetry.tag(more, "queue.more");
        more.setOnClickListener(v -> openMore());
        head.addView(more, new LinearLayout.LayoutParams(dp(48), dp(48)));
        root.addView(head);
        status = t.text(activity, "", Type.LABEL, t.inkMuted, false);
        status.setVisibility(View.GONE);
        status.setPaddingRelative(dp(ListItem.FLAT_INSET_DP), 0, dp(ListItem.FLAT_INSET_DP), dp(Space.S));
        root.addView(status);
        FrameLayout frame = new FrameLayout(activity);
        list = new ListView(activity);
        list.setDivider(null);
        list.setVerticalScrollBarEnabled(false);
        list.setSelector(new android.graphics.drawable.ColorDrawable(0));
        list.setAdapter(adapter);
        list.setOverScrollMode(View.OVER_SCROLL_NEVER);
        frame.addView(list, new FrameLayout.LayoutParams(-1, -1));
        dropLine = new View(activity);
        dropLine.setBackgroundColor(t.primary);
        dropLine.setVisibility(View.GONE);
        frame.addView(dropLine, new FrameLayout.LayoutParams(-1, Math.max(2, dp(2))));
        root.addView(frame, new LinearLayout.LayoutParams(-1, 0, 1));
        restyle();
    }

    View view() { return root; }

    /** Opens a place a row's item leads to (GoTo), on what Now playing controls. */
    private java.util.function.BiConsumer<Relations.Target, MediaItem> goToOpener = (to, item) -> { };

    void onGoTo(java.util.function.BiConsumer<Relations.Target, MediaItem> open) { goToOpener = open; }

    /** ‹ in the queue's header: back to the player. */
    void onClose(Runnable close) { this.onClose = close; }

    /** The list shows its first row at the top: a swipe down there may close Now playing. */
    boolean atTop() { return !list.canScrollVertically(-1); }

    private int dp(int v) { return (int) (v * d); }

    private QueueController queue() { return remote ? null : QueueController.live(); }

    /**
     * The queue can be edited (swipe to remove, a row's Remove): always this phone's own; a screen's only while it
     * offers COMMAND_CHANGE_MEDIA_ITEMS (a hub speaker's config.locked "queueEdit" takes it away; a tap still jumps).
     */
    private boolean editable() {
        if (queue() != null) return true;
        MediaController c = controller;
        return c != null && c.isConnected() && c.isCommandAvailable(Player.COMMAND_CHANGE_MEDIA_ITEMS);
    }

    /** The colours follow the cover (Now playing re-themes): called on each fill. */
    private void restyle() {
        DaysideTheme t = theme.get();
        title.setTextColor(t.ink);
        status.setTextColor(t.inkMuted);
        more.setImageTintList(ColorStateList.valueOf(t.ink));
        back.setImageTintList(ColorStateList.valueOf(t.ink));
        dropLine.setBackgroundColor(t.primary);
    }

    // ── filling ─────────────────────────────────────────────────────────────

    /** Redraws only when something shown changed; the scroll position stays. */
    void fill(MediaController c, boolean isRemote) {
        controller = c;
        remote = isRemote;
        restyle();
        QueueController q = queue();
        more.setVisibility(q != null && q.model().size() > 0 ? View.VISIBLE : View.GONE);
        String line = q == null ? "" : q.status();
        status.setText(line);
        status.setVisibility(line.isEmpty() ? View.GONE : View.VISIBLE);
        String key;
        if (q != null) {
            online = q.online();
            key = q.model().rev() + "|" + q.model().nowIndex() + "|" + historyOpen + "|" + openGroups + "|" + online
                    + "|" + q.end() + "|" + q.ended() + "|" + (c != null && c.isPlaying());
        } else {
            int count = c == null ? 0 : c.getMediaItemCount();
            key = "r|" + count + "|" + (c == null ? -1 : c.getCurrentMediaItemIndex()) + "|" + (c != null && c.isPlaying())
                    + "|" + (c == null || c.getCurrentMediaItem() == null ? "" : c.getCurrentMediaItem().mediaId)
                    + "|" + editable();
        }
        if (key.equals(shownKey)) return;
        shownKey = key;
        offlineMemo.clear();
        rows = q != null ? QueueRows.build(q.model(), historyOpen, openGroups) : flatRows(c);
        adapter.notifyDataSetChanged();
    }

    /** A screen's queue: no regions to show, its items in order. */
    private static List<Row> flatRows(MediaController c) {
        List<Row> out = new ArrayList<>();
        int count = c == null ? 0 : c.getMediaItemCount();
        int now = c == null ? -1 : c.getCurrentMediaItemIndex();
        if (count == 0 || now < 0) return out;
        // What plays now is the strip under the queue, not a row (QueueRows).
        if (now + 1 < count) out.add(new Row(Kind.HEADER, Region.SOURCE, now + 1, count - now - 1, "Up next", 0));
        for (int i = now + 1; i < count; i++) out.add(new Row(Kind.ITEM, Region.SOURCE, i, 1, "", 0));
        return out;
    }

    /** Opening the queue: what comes next in view, History above it (only then; it never jumps while open). */
    void scrollToNow() {
        for (int i = 0; i < rows.size(); i++) {
            Row r = rows.get(i);
            if (r.kind == Kind.HEADER && r.region != Region.HISTORY) {
                final int at = i;
                list.post(() -> list.setSelectionFromTop(at, dp(8)));
                return;
            }
        }
    }

    void onResume() { }

    private MediaItem itemAt(int index) {
        QueueController q = queue();
        if (q != null) return index >= 0 && index < q.model().size() ? q.model().at(index).item : null;
        MediaController c = controller;
        return c != null && index >= 0 && index < c.getMediaItemCount() ? c.getMediaItemAt(index) : null;
    }

    private boolean playsOffline(MediaItem item) {
        QueueController q = queue();
        if (q == null || item == null) return false;
        Boolean known = offlineMemo.get(item.mediaId);
        if (known == null) { known = q.playsOffline(item); offlineMemo.put(item.mediaId, known); }
        return known;
    }

    // ── rows ────────────────────────────────────────────────────────────────

    private final class Adapter extends BaseAdapter {
        @Override public int getCount() { return rows.size(); }
        @Override public Object getItem(int position) { return rows.get(position); }
        @Override public long getItemId(int position) { return position; }
        @Override public int getViewTypeCount() { return Kind.values().length; }
        @Override public int getItemViewType(int position) { return rows.get(position).kind.ordinal(); }
        @Override public boolean isEnabled(int position) { return false; }

        @Override public View getView(int position, View convert, ViewGroup parent) {
            Row r = rows.get(position);
            switch (r.kind) {
                case HEADER: return header(r);
                case GROUP: return group(r);
                case BOOK: return book(r);
                case END: return endCard();
                default: return item(r, position);
            }
        }
    }

    /**
     * A section's header: its name (13 sp), and on its right what is left in it, muted ("12 left · 4 h 12 min").
     * History keeps Show/Hide; clearing what you added is the ⋮'s.
     */
    private View header(Row r) {
        DaysideTheme t = theme.get();
        LinearLayout row = new LinearLayout(activity);
        row.setGravity(Gravity.CENTER_VERTICAL);
        row.setMinimumHeight(dp(r.region == Region.HISTORY ? 48 : ItemPage.LIST_HEADER_DP));
        row.setPaddingRelative(dp(ListItem.FLAT_INSET_DP), dp(r.region == Region.HISTORY ? 0 : Space.S),
                dp(ListItem.FLAT_INSET_DP - (r.region == Region.HISTORY ? Space.M : 0)), dp(Space.XS));
        TextView h = t.text(activity, r.text, Type.LABEL, t.ink, true);
        h.setTextSize(android.util.TypedValue.COMPLEX_UNIT_SP, ItemPage.META_SP);
        if (android.os.Build.VERSION.SDK_INT >= 28) h.setAccessibilityHeading(true);   // API 28+; minSdk is 26
        h.setMaxLines(1);
        h.setEllipsize(TextUtils.TruncateAt.END);
        row.addView(h, new LinearLayout.LayoutParams(0, -2, 1));
        QueueController q = queue();
        if (q != null && r.region == Region.HISTORY) {
            row.addView(textAction(historyOpen ? "Hide" : "Show", "queue.history", () -> {
                historyOpen = !historyOpen;
                fill(controller, remote);
            }));
        } else if (r.region != Region.NOW) {
            long ms = 0;
            for (int i = r.index; i < r.index + r.count; i++) ms += NodeItems.durationMs(itemAt(i), 0);
            String sum = QueueRows.summary(r.count, ms);
            if (!sum.isEmpty()) {
                TextView left = t.text(activity, sum, Type.LABEL, t.inkMuted, false);
                left.setTextSize(android.util.TypedValue.COMPLEX_UNIT_SP, ItemPage.META_SP);
                left.setMaxLines(1);
                left.setPaddingRelative(dp(Space.M), 0, 0, 0);
                row.addView(left);
            }
        }
        return row;
    }

    /** A section's action (Show, Clear queued): a text button in the cover's theme. */
    private TextView textAction(String words, String tag, Runnable run) {
        DaysideTheme t = theme.get();
        TextView b = Buttons.text(activity, words);
        t.style(b, Type.LABEL, t.ink, true);
        b.setBackground(t.pressable(null));
        UiTelemetry.tag(b, tag);
        b.setOnClickListener(v -> run.run());
        return b;
    }

    /**
     * A queue row is the season list's episode row (EpisodeRow): the still with its number top-left and its
     * length bottom-right, the title in two lines beside it, the row the season list's pitch. No state glyph,
     * no ⋮ and no handle of its own: a hold opens its sheet (Play now, Play next, Remove, Details), a swipe left
     * removes it with Undo, and only "Added by you" has drag handles (QueueRows.draggable).
     */
    private View item(Row r, int position) {
        DaysideTheme t = theme.get();
        MediaItem item = itemAt(r.index);
        QueueController q = queue();
        LinearLayout row = new LinearLayout(activity);
        row.setGravity(Gravity.CENTER_VERTICAL);
        row.setMinimumHeight(dp(ItemPage.ROW_DP));
        row.setPaddingRelative(dp(ListItem.FLAT_INSET_DP), dp(ItemPage.ROW_PAD_DP), dp(ListItem.FLAT_INSET_DP - Space.M), dp(ItemPage.ROW_PAD_DP));
        SeriesLine series = NodeItems.series(item);
        long durSec = NodeItems.durationMs(item, 0) / 1000;
        boolean picture = item != null && (NodeItems.isVideo(item) || series != null);
        ImageView thumb = new ImageView(activity);
        // A video's still is 16:9; a track's cover is square at the row's height (54 dp).
        int w = picture ? ItemPage.THUMB_W_DP : ItemPage.THUMB_H_DP;
        FrameLayout still = EpisodeRow.still(activity, t, w, 0f, ItemPage.badge(durSec, 0, false), series == null ? 0 : series.episode(), thumb);
        row.addView(still, new LinearLayout.LayoutParams(dp(w), dp(ItemPage.THUMB_H_DP)));
        loadThumb(thumb, item == null || item.mediaMetadata.artworkUri == null ? "" : item.mediaMetadata.artworkUri.toString(), picture);
        CharSequence name = item == null ? "" : item.mediaMetadata.title != null ? item.mediaMetadata.title : item.mediaId;
        boolean kept = q != null && item != null && playsOffline(item);
        boolean needsNet = q != null && !online && !kept;
        CharSequence by = item == null ? null : item.mediaMetadata.artist;
        // An item of a shared playlist the service refuses: the screen skips it, so it never looks playable here.
        boolean refused = item != null && ShareUnavailable.has(item.mediaId);
        // Under the title only what the title does not say: a track's artist, a state. An episode's "Episode 2 of
        // 31 · season" is not repeated on every row (its number is the badge, its season the section's name).
        String byLine = refused ? ShareUnavailable.WORDS : needsNet ? "Needs a connection" : r.region == Region.RADIO
                ? (TextUtils.isEmpty(by) ? "Radio" : "Radio · " + by) : series != null ? "" : by == null ? "" : by.toString();
        String qualityMark = item == null ? "" : QualityBadge.queueMark(NodeItems.quality(item), NodeItems.qualityOptions(item));
        if (!qualityMark.isEmpty()) byLine = byLine.isEmpty() ? qualityMark : byLine + " · " + qualityMark;
        LinearLayout text = new LinearLayout(activity);
        text.setOrientation(LinearLayout.VERTICAL);
        text.setPaddingRelative(dp(12), 0, dp(8), 0);
        TextView title = t.text(activity, name, Type.BODY, t.ink, false);
        title.setTextSize(android.util.TypedValue.COMPLEX_UNIT_SP, ItemPage.SECONDARY_SP);
        title.setMaxLines(byLine.isEmpty() ? 2 : 1);
        title.setEllipsize(TextUtils.TruncateAt.END);
        title.setIncludeFontPadding(false);
        text.addView(title);
        if (!byLine.isEmpty()) {
            TextView sub = t.text(activity, byLine, Type.LABEL, t.inkMuted, false);
            sub.setTextSize(android.util.TypedValue.COMPLEX_UNIT_SP, ItemPage.META_SP);
            sub.setMaxLines(1);
            sub.setEllipsize(TextUtils.TruncateAt.END);
            sub.setPadding(0, dp(2), 0, 0);
            text.addView(sub);
        }
        row.addView(text, new LinearLayout.LayoutParams(0, -2, 1));
        if (kept) {
            ImageView off = new ImageView(activity);
            off.setImageResource(R.drawable.dayside_q_offline);
            off.setImageTintList(ColorStateList.valueOf(t.inkMuted));
            off.setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_NO);
            LinearLayout.LayoutParams ol = new LinearLayout.LayoutParams(dp(18), dp(18));
            ol.setMarginEnd(dp(Space.XS));
            row.addView(off, ol);
        }
        if (needsNet || refused) row.setAlpha(0.45f);
        if (q != null && QueueRows.draggable(r.region)) {
            ImageView handle = new ImageView(activity);
            handle.setImageResource(R.drawable.dayside_q_drag);
            handle.setImageTintList(ColorStateList.valueOf(t.inkMuted));
            handle.setScaleType(ImageView.ScaleType.CENTER);
            handle.setContentDescription("Drag to reorder");
            UiTelemetry.tag(handle, "queue.drag");
            handle.setOnTouchListener((v, e) -> drag(e, position, r));
            handle.setTag(R.id.dayside_np_own_drag, Boolean.TRUE);
            row.addView(handle, new LinearLayout.LayoutParams(dp(44), dp(48)));
        }
        row.setBackground(t.pressable(null));
        StringBuilder spoken = new StringBuilder();
        if (series != null && series.episode() > 0) spoken.append(series.episode()).append(". ");
        spoken.append(name);
        String length = QueueRows.length(durSec * 1000);
        if (!length.isEmpty()) spoken.append(", ").append(length);
        if (!byLine.isEmpty()) spoken.append(", ").append(byLine);
        if (kept) spoken.append(", On this phone");
        row.setContentDescription(spoken);
        UiTelemetry.tag(row, r.region == Region.HISTORY ? "queue.history-row" : "queue.row");
        row.setOnTouchListener(new SwipeTap(row, r));
        // TalkBack's double-tap is a click (touch goes to SwipeTap): the same as a tap on the row.
        row.setOnClickListener(v -> tap(r));
        dev.daysidestation.dayside.shellkit.MoreOptions.attach(row, String.valueOf(name), () -> rowSheet(r));
        return row;
    }

    /** A row's picture: a video's still with its baked-in frame cut away (as the season list draws it), a track's cover. */
    private void loadThumb(ImageView into, String url, boolean still) {
        into.setTag(url);
        if (url.isEmpty()) { into.setImageDrawable(null); return; }
        Bitmap hit = still ? BrowseActivity.TRIMMED.get(url) : dev.daysidestation.dayside.shellkit.PlaylistArtwork.cached(url, 162);
        if (hit != null) { if (still) EpisodeRow.show(into, hit); else into.setImageBitmap(hit); return; }
        io.execute(() -> {
            Bitmap raw = dev.daysidestation.dayside.shellkit.PlaylistArtwork.load(url, still ? 288 : 162);
            Bitmap b = raw == null || !still ? raw : BrowseActivity.trimmed(raw);
            if (b != null && still) BrowseActivity.TRIMMED.put(url, b);
            if (b != null) main.post(() -> {
                if (activity.isDestroyed() || !url.equals(into.getTag())) return;
                if (still) EpisodeRow.show(into, b); else into.setImageBitmap(b);
            });
        });
    }

    private View group(Row r) {
        DaysideTheme t = theme.get();
        ImageView expand = new ImageView(activity);
        expand.setImageResource(R.drawable.dayside_np_expand);
        expand.setImageTintList(ColorStateList.valueOf(t.inkMuted));
        expand.setScaleType(ImageView.ScaleType.CENTER_INSIDE);
        ListItem row = new ListItem(activity, t).leading(new View(activity), 24).headline(r.text).trailing(expand);
        t.style(row.headlineView(), Type.BODY, t.ink, false);
        row.describe("Show the " + r.count + " tracks");
        UiTelemetry.tag(row, "queue.group");
        row.setOnClickListener(v -> { openGroups.add(r.group); fill(controller, remote); });
        return row;
    }

    /** A book is one row: its part, and the time left in it. */
    private View book(Row r) {
        DaysideTheme t = theme.get();
        QueueController q = queue();
        MediaItem item = itemAt(r.index);
        // A passive ListItem: it shows where the book is, the rows above and below are the places to go.
        ImageView mark = new ImageView(activity);
        boolean playing = controller != null && controller.isPlaying();
        mark.setImageResource(playing ? R.drawable.dayside_np_play : R.drawable.dayside_np_pause);
        mark.setImageTintList(ColorStateList.valueOf(t.primary));
        mark.setScaleType(ImageView.ScaleType.FIT_CENTER);
        mark.setPadding(dp(2), dp(2), dp(2), dp(2));
        CharSequence album = item == null ? null : item.mediaMetadata.albumTitle;
        CharSequence name = !TextUtils.isEmpty(album) ? album : item == null ? "" : item.mediaMetadata.title;
        ListItem row = new ListItem(activity, t).leading(mark, 24).headline(name).passive();
        t.style(row.headlineView(), Type.BODY, t.primary, true);
        if (q != null && item != null) {
            int parts = Math.max(r.count, q.model().sourceAll().size());
            int part = Math.max(1, q.model().at(r.index).order + 1);
            long left = -q.position();
            for (int i = r.index; i < r.index + r.count && i < q.model().size(); i++) left += NodeItems.durationMs(itemAt(i), 0);
            // Its words are home's for the item ("Poem 70 of 74", "in this poem collection"); the time is the book's.
            dev.daysidestation.dayside.shellkit.Lexicon.Words w = NodeItems.media(item).words();
            StringBuilder s = new StringBuilder();
            if (parts > 1) s.append(w.ordinal(part, parts));
            if (left > 0) s.append(s.length() > 0 ? " · " : "").append(QueueRows.left(left)).append(" in ").append(w.thisCollection());
            if (s.length() > 0) row.supporting(s.toString(), 1);
        }
        UiTelemetry.tag(row, "queue.book");
        return row;
    }

    // ── the end card (spec §6) ──────────────────────────────────────────────

    private View endCard() {
        DaysideTheme t = theme.get();
        QueueController q = queue();
        LinearLayout card = new LinearLayout(activity);
        card.setOrientation(LinearLayout.VERTICAL);
        card.setPadding(0, dp(Space.L), 0, dp(Space.XL));
        if (q == null) return card;
        QueueModel<MediaItem> m = q.model();
        if (q.ended()) {
            card.addView(endHeading("Finished"));
            card.addView(choice(R.drawable.dayside_np_replay, "Play again", false, "queue.end.again", q::playAgainFromStart));
        }
        card.addView(endHeading("Then"));
        End end = q.end();
        card.addView(choice(R.drawable.dayside_q_stop, "Stop", end == End.STOP, "queue.end.stop", () -> choose(End.STOP)));
        if (m.sourceLong()) {
            int queued = m.count(Region.QUEUED);
            if (queued > 0) card.addView(choice(R.drawable.dayside_q_next, "Then: your " + queued + " queued",
                    end == End.KEEP_PLAYING, "queue.end.queued", () -> choose(End.KEEP_PLAYING)));
        } else {
            if (q.radioAvailable()) card.addView(choice(R.drawable.dayside_q_radio, "Keep playing similar",
                    end == End.KEEP_PLAYING, "queue.end.radio", () -> choose(End.KEEP_PLAYING)));
            card.addView(choice(R.drawable.dayside_np_repeat, "Repeat", end == End.REPEAT, "queue.end.repeat", () -> choose(End.REPEAT)));
        }
        return card;
    }

    /** The end card's section words, over the choices' words. */
    private TextView endHeading(String words) {
        DaysideTheme t = theme.get();
        TextView h = t.text(activity, words, Type.LABEL, t.inkMuted, true);
        h.setPaddingRelative(dp(ListItem.FLAT_INSET_DP), dp(Space.S), dp(ListItem.FLAT_INSET_DP), dp(Space.XS));
        if (android.os.Build.VERSION.SDK_INT >= 28) h.setAccessibilityHeading(true);   // API 28+; minSdk is 26
        return h;
    }

    private void choose(End e) {
        QueueController q = queue();
        if (q == null) return;
        q.setEnd(e);
        fill(controller, remote);
    }

    private View choice(int icon, String words, boolean selected, String tag, Runnable run) {
        DaysideTheme t = theme.get();
        ImageView i = new ImageView(activity);
        i.setImageResource(icon);
        i.setImageTintList(ColorStateList.valueOf(selected ? t.primary : t.inkMuted));
        ListItem row = new ListItem(activity, t).leading(i, 24).headline(words);
        t.style(row.headlineView(), Type.BODY, t.ink, selected);
        if (selected) {
            ImageView check = new ImageView(activity);
            check.setImageResource(R.drawable.dayside_np_check);
            check.setImageTintList(ColorStateList.valueOf(t.primary));
            row.trailing(check);
            ((LinearLayout.LayoutParams) check.getLayoutParams()).width = dp(24);
            ((LinearLayout.LayoutParams) check.getLayoutParams()).height = dp(24);
        }
        row.describe(words + (selected ? ", chosen" : ""));
        UiTelemetry.tag(row, tag);
        row.setOnClickListener(v -> run.run());
        return row;
    }

    // ── taps, swipes, drags ─────────────────────────────────────────────────

    private void tap(Row r) {
        QueueController q = queue();
        if (q != null) {
            if (r.region == Region.HISTORY) q.playAgain(r.index);
            else if (r.region != Region.NOW) q.jump(r.index);
            return;
        }
        MediaController c = controller;
        if (c != null && r.region != Region.NOW && c.isCommandAvailable(Player.COMMAND_SEEK_TO_MEDIA_ITEM)) c.seekToDefaultPosition(r.index);
    }

    private void removeRow(Row r) {
        QueueController q = queue();
        if (q != null) {
            QueueModel.Undo u = q.remove(r.index);
            if (u != null) QueueSnackbar.show(activity, r.region == Region.HISTORY ? "Removed from history" : "Removed from the queue",
                    () -> q.undo(u, "remove"));
            fill(controller, remote);
            return;
        }
        MediaController c = controller;
        if (c != null && c.isCommandAvailable(Player.COMMAND_CHANGE_MEDIA_ITEMS)) c.removeMediaItem(r.index);
    }

    /** A row's tap and its swipe left (remove with Undo), and a long press for its sheet. */
    private final class SwipeTap implements View.OnTouchListener {
        private final View row;
        private final Row r;
        private float x0, y0;
        private boolean swiping, moved, longDone;
        private final int slop = ViewConfiguration.get(activity).getScaledTouchSlop();
        private final Runnable longPress;

        SwipeTap(View row, Row r) {
            this.row = row;
            this.r = r;
            this.longPress = () -> { longDone = true; row.performHapticFeedback(android.view.HapticFeedbackConstants.LONG_PRESS); rowSheet(r); };
        }

        @Override public boolean onTouch(View v, MotionEvent e) {
            boolean swipeable = r.region != Region.NOW && editable();
            switch (e.getActionMasked()) {
                case MotionEvent.ACTION_DOWN:
                    x0 = e.getRawX(); y0 = e.getRawY(); swiping = false; moved = false; longDone = false;
                    v.setPressed(true);
                    main.postDelayed(longPress, ViewConfiguration.getLongPressTimeout());
                    return true;
                case MotionEvent.ACTION_MOVE: {
                    float dx = e.getRawX() - x0, dy = e.getRawY() - y0;
                    if (!moved && (Math.abs(dx) > slop || Math.abs(dy) > slop)) { moved = true; main.removeCallbacks(longPress); v.setPressed(false); }
                    if (!swiping && swipeable && dx < -slop && Math.abs(dx) > Math.abs(dy) * 1.5f) {
                        swiping = true;
                        list.requestDisallowInterceptTouchEvent(true);
                    }
                    if (swiping) row.setTranslationX(Math.min(0, dx));
                    return true;
                }
                case MotionEvent.ACTION_UP: {
                    main.removeCallbacks(longPress);
                    v.setPressed(false);
                    if (swiping) {
                        float dx = e.getRawX() - x0;
                        if (dx < -row.getWidth() * 0.33f) {
                            row.animate().translationX(-row.getWidth()).alpha(0f).setDuration(140)
                                    .withEndAction(() -> { row.setTranslationX(0); row.setAlpha(1f); removeRow(r); }).start();
                        } else {
                            row.animate().translationX(0).setDuration(140).start();
                        }
                    } else if (!moved && !longDone) {
                        // The row's click (tap(r)), so TalkBack and a touch take one path.
                        v.performClick();
                    }
                    return true;
                }
                case MotionEvent.ACTION_CANCEL:
                    main.removeCallbacks(longPress);
                    v.setPressed(false);
                    row.animate().translationX(0).setDuration(120).start();
                    return true;
                default:
                    return false;
            }
        }
    }

    private int dragFrom = -1, dropAt = -1;
    private final int[] listOnScreen = new int[2];

    /** The handle: hold and move the row to its new place; a line shows where it lands. */
    private boolean drag(MotionEvent e, int position, Row r) {
        switch (e.getActionMasked()) {
            case MotionEvent.ACTION_DOWN:
                dragFrom = position;
                dropAt = position;
                list.requestDisallowInterceptTouchEvent(true);
                list.getLocationOnScreen(listOnScreen);
                View me = list.getChildAt(position - list.getFirstVisiblePosition());
                if (me != null) me.setAlpha(0.5f);
                return true;
            case MotionEvent.ACTION_MOVE: {
                float y = e.getRawY() - listOnScreen[1];
                if (y < dp(48)) list.smoothScrollBy(-dp(24), 40);
                else if (y > list.getHeight() - dp(48)) list.smoothScrollBy(dp(24), 40);
                int p = list.pointToPosition(dp(20), (int) Math.max(0, Math.min(list.getHeight() - 1, y)));
                if (p != AbsListView.INVALID_POSITION) {
                    dropAt = p;
                    View target = list.getChildAt(p - list.getFirstVisiblePosition());
                    if (target != null) {
                        dropLine.setVisibility(View.VISIBLE);
                        dropLine.setTranslationY(target.getTop());
                    }
                }
                return true;
            }
            case MotionEvent.ACTION_UP:
            case MotionEvent.ACTION_CANCEL: {
                dropLine.setVisibility(View.GONE);
                for (int i = 0; i < list.getChildCount(); i++) list.getChildAt(i).setAlpha(1f);
                int from = dragFrom, at = dropAt;
                dragFrom = -1;
                if (e.getActionMasked() == MotionEvent.ACTION_UP && at >= 0 && at != from) drop(r, at);
                return true;
            }
            default:
                return false;
        }
    }

    /** Puts the dragged row before the row it was dropped on, in that row's section. */
    private void drop(Row dragged, int at) {
        QueueController q = queue();
        if (q == null || at >= rows.size()) return;
        QueueModel<MediaItem> m = q.model();
        Row target = rows.get(at);
        int before;
        Region region;
        switch (target.kind) {
            case HEADER:
                if (target.region == Region.HISTORY || target.region == Region.NOW) { before = m.nowIndex() + 1; region = firstUpcoming(m); }
                else {
                    before = target.index;
                    // Dropped above "Next from …" with nothing queued: it becomes yours.
                    region = target.region == Region.SOURCE && m.count(Region.QUEUED) == 0 && !m.sourceLong() ? Region.QUEUED : target.region;
                }
                break;
            case END:
                before = m.size();
                region = m.size() > m.nowIndex() + 1 ? m.at(m.size() - 1).region : Region.QUEUED;
                break;
            default:
                if (target.region == Region.HISTORY || target.region == Region.NOW) { before = m.nowIndex() + 1; region = firstUpcoming(m); }
                else { before = target.index; region = target.region; }
        }
        int from = dragged.index;
        int to = from < before ? before - 1 : before;
        if (q.move(from, to, region)) fill(controller, remote);
    }

    private static Region firstUpcoming(QueueModel<MediaItem> m) {
        return m.sourceLong() ? Region.SOURCE : Region.QUEUED;
    }

    // ── sheets ──────────────────────────────────────────────────────────────

    private void rowSheet(Row r) {
        if (r.kind != Kind.ITEM) return;
        MediaItem item = itemAt(r.index);
        if (item == null) return;
        QueueController q = queue();
        String name = item.mediaMetadata.title == null ? "" : item.mediaMetadata.title.toString();
        String by = item.mediaMetadata.artist == null ? "" : item.mediaMetadata.artist.toString();
        String cover = item.mediaMetadata.artworkUri == null ? "" : item.mediaMetadata.artworkUri.toString();
        boolean spoken = NodeItems.longFormKind(item);
        // The shared item sheet (D17): the item first, 24 dp icons, the destructive row last.
        ItemSheet sheet = ItemSheet.of(activity, "Queue")
                .item(cover, dev.daysidestation.dayside.shellkit.CoverFace.glyphKind(NodeItems.isVideo(item), spoken ? CoverGlyph.Kind.BOOK : CoverGlyph.Kind.TRACK), name, by, r.region == Region.HISTORY ? "Played" : r.region == Region.NOW ? "Now playing" : QueueRows.header(r.region, q == null ? "" : q.model().label(), 0));
        if (q != null && r.region == Region.HISTORY) {
            sheet.row(dev.daysidestation.dayside.shellkit.R.drawable.dayside_ic_replay, "Play again", () -> q.playAgain(r.index));
        } else if (r.region != Region.NOW) {
            sheet.row(dev.daysidestation.dayside.shellkit.R.drawable.dayside_ic_play, "Play now", () -> tap(r));
        }
        if (q != null && r.region != Region.NOW && r.region != Region.HISTORY && !spoken) {
            sheet.row(dev.daysidestation.dayside.shellkit.R.drawable.dayside_ic_play_next, "Play next", () -> {
                q.playNextFrom(r.index);
                fill(controller, remote);
            });
        }
        SeriesLine series = NodeItems.series(item);
        String cid = BrowseActivity.contentIdOf(item.mediaId);
        List<Relations.Target> goTo = GoTo.queueList(NodeItems.media(item).relations(), OneSeason.onlySeason(series));
        boolean details = series != null && !cid.isEmpty();
        if (details) {
            // Details: the episode's own page (its description, its course and season).
            sheet.row(dev.daysidestation.dayside.shellkit.R.drawable.dayside_ic_open, "Details",
                    () -> BrowseActivity.open(activity, "level", cid, "episode", name, by, cover));
        }
        if (!goTo.isEmpty()) {
            GoTo.rows(sheet, goTo, to -> goToOpener.accept(to, item));
        } else if (!details && !remote && !spoken) {
            sheet.row(dev.daysidestation.dayside.shellkit.R.drawable.dayside_ic_album, "Go to album", () -> goTo(item, "albums"));
            sheet.row(dev.daysidestation.dayside.shellkit.R.drawable.dayside_ic_person, "Go to artist", () -> goTo(item, "artists"));
        }
        if (r.region != Region.NOW && editable()) {
            sheet.destructive(dev.daysidestation.dayside.shellkit.R.drawable.dayside_ic_delete, r.region == Region.HISTORY ? "Remove from history" : "Remove",
                    () -> removeRow(r));
        }
        sheet.show();
    }

    /** Opens the item's album or artist page, from its own ids; else the search on the name. */
    private void goTo(MediaItem item, String kind) {
        String cid = BrowseActivity.contentIdOf(item.mediaId);
        CharSequence words = "albums".equals(kind) ? item.mediaMetadata.albumTitle : item.mediaMetadata.artist;
        String w = words == null ? "" : words.toString();
        io.execute(() -> {
            JSONObject page = null;
            try {
                JSONObject parents = new JSONObject(media.parents(cid, 6000)).optJSONObject("parents");
                page = parents == null ? null : parents.optJSONObject("albums".equals(kind) ? "album" : "artist");
            } catch (Exception unreachable) { /* the search on the name instead */ }
            JSONObject p = page;
            main.post(() -> {
                if (activity.isFinishing()) return;
                if (p != null && !p.optString("id").isEmpty()) {
                    BrowseActivity.open(activity, "level", p.optString("id"), p.optString("kind"), p.optString("title"), "", "");
                } else if (!w.isEmpty()) {
                    BrowseActivity.search(activity, w, kind);
                }
            });
        });
    }

    /** The screen's ⋮: Save as playlist, Clear all but now playing (moving is Now playing's WHERE, not the queue's). */
    private void openMore() {
        QueueController q = queue();
        if (q == null) return;
        ItemSheet sheet = ItemSheet.of(activity, "Queue")
                .heading("Queue", q.model().label().isEmpty() ? "" : "Next from " + q.model().label());
        sheet.row(R.drawable.dayside_q_save, "Save as playlist", this::savePlaylist);
        if (q.model().count(Region.QUEUED) > 0) {
            sheet.destructive(dev.daysidestation.dayside.shellkit.R.drawable.dayside_ic_clear_all, "Clear " + QueueRows.ADDED.toLowerCase(java.util.Locale.ROOT), () -> {
                QueueModel.Undo u = q.clearQueued();
                if (u != null) QueueSnackbar.show(activity, "Cleared what you added", () -> q.undo(u, "clear"));
                fill(controller, remote);
            });
        }
        if (q.model().size() > q.model().nowIndex() + 1) {
            sheet.destructive(dev.daysidestation.dayside.shellkit.R.drawable.dayside_ic_clear_all, "Clear all but now playing", () -> {
                QueueModel.Undo u = q.clearUpcoming();
                if (u != null) QueueSnackbar.show(activity, "Queue cleared", () -> q.undo(u, "clear"));
                fill(controller, remote);
            });
        }
        sheet.show();
    }

    /** Now playing plus Queued by you plus Next from &lt;source&gt;, as a household list named "Queue <date>". */
    private void savePlaylist() {
        QueueController q = queue();
        if (q == null) return;
        DaysideTheme t = theme.get();
        EditText field = new EditText(activity);
        field.setSingleLine(true);
        field.setInputType(InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_FLAG_CAP_SENTENCES);
        field.setText(QueueRows.playlistName(java.util.Calendar.getInstance()));
        field.setSelectAllOnFocus(true);
        field.setTextColor(t.ink);
        LinearLayout box = new LinearLayout(activity);
        box.setOrientation(LinearLayout.VERTICAL);
        box.setPadding(dp(16), 0, dp(16), dp(8));
        box.addView(t.text(activity, "Name", Type.LABEL, t.inkMuted, false));
        box.addView(field);
        TextView save = t.text(activity, "Save", Type.BODY, t.onPrimary, true);
        save.setGravity(Gravity.CENTER);
        save.setBackground(t.round(t.primary, DaysideTheme.Radius.SMALL));
        save.setMinHeight(dp(48));
        UiTelemetry.tag(save, "queue.save.confirm");
        LinearLayout.LayoutParams sl = new LinearLayout.LayoutParams(-1, -2);
        sl.setMargins(0, dp(12), 0, 0);
        box.addView(save, sl);
        int count = 0;
        QueueModel<MediaItem> m = q.model();
        for (int i = m.nowIndex(); i >= 0 && i < m.size(); i++) if (m.at(i).region != Region.RADIO) count++;
        ItemSheet dialog = ItemSheet.of(activity, "Queue")
                .heading("Save as playlist", count + (count == 1 ? " item" : " items") + ", in queue order")
                .body(box);
        dialog.show();
        save.setOnClickListener(v -> {
            String name = field.getText().toString().trim();
            if (name.isEmpty()) return;
            dialog.dismiss();
            saveAs(name);
        });
    }

    private void saveAs(String name) {
        QueueController q = queue();
        if (q == null) return;
        QueueModel<MediaItem> m = q.model();
        JSONArray items = new JSONArray();
        try {
            for (int i = m.nowIndex(); i >= 0 && i < m.size(); i++) {
                QueueModel.Entry<MediaItem> e = m.at(i);
                if (e.region == Region.RADIO) continue;
                String cid = BrowseActivity.contentIdOf(e.item.mediaId);
                if (cid.isEmpty()) continue;
                items.put(new JSONObject().put("id", cid).put("title", e.item.mediaMetadata.title == null ? "" : e.item.mediaMetadata.title.toString()));
            }
        } catch (Exception broken) { return; }
        final int count = items.length();
        io.execute(() -> {
            String line;
            String id = "";
            try {
                JSONObject reply = new JSONObject(media.savePlaylist(name, items, 15_000));
                id = reply.optString("id");
                line = reply.optBoolean("ok") && !id.isEmpty() ? null : "Could not save the playlist";
            } catch (Exception e) {
                line = "Can't reach home: the playlist was not saved";
            }
            String said = line, made = id;
            main.post(() -> {
                if (!made.isEmpty()) {
                    new DrivingRadioSettings(activity).stage(made, name, false);
                    q.event("queue.save_playlist", "count", count);
                }
                if (said != null && !activity.isFinishing()) QueueSnackbar.show(activity, said, null);
            });
        });
    }
}
