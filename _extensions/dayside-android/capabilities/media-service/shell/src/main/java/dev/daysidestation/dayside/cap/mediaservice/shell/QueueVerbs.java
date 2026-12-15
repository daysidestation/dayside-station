package dev.daysidestation.dayside.cap.mediaservice.shell;

import android.app.Activity;
import android.os.SystemClock;
import android.util.Log;

import androidx.media3.common.MediaItem;

import dev.daysidestation.dayside.cap.mediaservice.shell.QueueModel.Region;

import org.json.JSONObject;

import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * The queue verbs as the screens call them (Browse, Now playing), each with its snackbar
 * and Undo (spec §2). In process: the media service's QueueController is read directly,
 * so the snackbar names the real place before the item has even resolved.
 */
final class QueueVerbs {
    private static final String TAG = "Dayside-Queue";
    private static final ExecutorService IO = Executors.newSingleThreadExecutor(r -> {
        Thread t = new Thread(r, "Dayside-queue-verbs");
        t.setDaemon(true);
        return t;
    });

    private QueueVerbs() { }

    /**
     * Play next or Add to queue from a row's menu. False when the media service is not
     * running (the caller then adds through its controller, which starts it).
     */
    static boolean enqueue(Activity activity, String mediaId, boolean next, String name) {
        QueueController q = QueueController.live();
        if (q == null || q.model().size() == 0) return false;
        QueueModel<MediaItem> m = q.model();
        int position = next ? m.nextBlock() + 1 : m.count(Region.QUEUED) + 1;
        final boolean[] undone = { false };
        final QueueModel.Added[] added = { null };
        // The place is known now; the item lands there when it has resolved.
        QueueSnackbar.show(activity, QueueRows.added(next, position, 1, false), () -> {
            undone[0] = true;
            QueueController live = QueueController.live();
            if (added[0] != null && live != null) live.undo(added[0], next ? "next" : "end");
        });
        q.add(mediaId, next, name, () -> undone[0], a -> {
            added[0] = a;
            if (a == null && !undone[0]) QueueSnackbar.show(activity, "Could not add " + (name == null ? "it" : name), null);
        });
        return true;
    }

    // ── a new source, announced on Now playing ─────────────────────────────

    private static String noticeText;
    private static long noticeAt;
    private static boolean noticeUndo;
    /** The item this phone last handed to a screen (handOff): it plays there now, paused here. */
    private static volatile MediaItem handedItem;

    /**
     * A tap, Play or Shuffle from a list: Now playing opens and shows "Playing … · your 4
     * queued stay" at once, with Undo. Only when something was playing before.
     */
    static void notePlay(String label) {
        QueueController q = QueueController.live();
        if (q == null || q.model().nowIndex() < 0) { noticeText = null; return; }
        noticeText = QueueRows.playing(label, q.model().count(Region.QUEUED));
        noticeAt = SystemClock.elapsedRealtime();
        // What it replaced was handed to a screen and plays on there: nothing was lost here, so nothing to undo.
        noticeUndo = !replacesHandedOff(q.model().nowEntry() == null ? null : q.model().nowEntry().item, handedItem, q.isPlaying());
    }

    /** The phone's item was the one handed to a screen and the phone is not playing it: replacing it loses nothing. */
    static boolean replacesHandedOff(Object now, Object handed, boolean playingHere) {
        return now != null && now == handed && !playingHere;
    }

    /** Shows the notice a list's tap left (Now playing's onResume). */
    static void showPending(Activity activity) {
        String text = noticeText;
        long at = noticeAt;
        noticeText = null;
        if (text == null || SystemClock.elapsedRealtime() - at > 3_000) return;
        QueueSnackbar.show(activity, text, !noticeUndo ? null : () -> {
            QueueController q = QueueController.live();
            if (q != null) q.undoReplace(at);
        });
    }

    /** The source's name for a play request from a list: a track names its list; a container names itself. */
    static String label(String mediaId, String name, String pageTitle, String searchWords) {
        boolean track = mediaId != null && mediaId.startsWith("p:");
        if (!track) return name == null ? "" : name;
        if (searchWords != null && !searchWords.trim().isEmpty()) return "search: " + searchWords.trim();
        return pageTitle == null || pageTitle.isEmpty() ? (name == null ? "" : name) : pageTitle;
    }

    // ── Play on a screen (spec §7) ──────────────────────────────────────────

    /** The content a screen loads for the phone's source: its list when there is one, else the item playing. */
    static String screenContent(String sourceId, String nowMediaId) {
        String s = sourceId == null ? "" : sourceId;
        if (s.startsWith("p:") && s.indexOf('|') > 0) {
            String list = s.substring(s.indexOf('|') + 1);
            return list.startsWith("c:") ? list.substring(2) : list;
        }
        if (s.startsWith("c:")) return BrowseActivity.contentIdOf(s);
        return BrowseActivity.contentIdOf(nowMediaId);
    }

    /** What was handed to a screen, for its Starting frame: the item playing here at the hand-off. */
    static final class Handed {
        final String title, subtitle, art;
        /** The load as sent (a Move's Try again sends it again, its moveId on it); null before it was built. */
        JSONObject request;
        /** The item handed (its content id), where it was (ms), its length (ms, 0 unknown), and whether it was paused. */
        String contentId = "";
        long positionMs, durationMs;
        boolean paused;
        Handed(String title, String subtitle, String art) {
            this.title = title == null ? "" : title;
            this.subtitle = subtitle == null ? "" : subtitle;
            this.art = art == null ? "" : art;
        }
    }

    /** The screen's answer to a hand-off: its reply, or null when home could not be reached. Called on a background thread. */
    interface Answered { void on(JSONObject reply); }

    /**
     * Moving from this phone to a screen: the screen gets the source (its list, else the item
     * here), at the place and speed it had here, paused there when it was paused here; this
     * phone pauses with its queue as it was.
     * Returns what was handed (Now playing shows it starting there until the screen has it),
     * or null when nothing was.
     */
    static Handed handOff(Activity activity, String device, PayloadMedia media, Answered answered) {
        return handOff(activity, device, media, false, answered);
    }

    /** A list source: c:… or p:…|list. */
    static boolean listSource(String sourceId) {
        String s = sourceId == null ? "" : sourceId;
        return s.startsWith("c:") || (s.startsWith("p:") && s.indexOf('|') > 0);
    }

    /**
     * Move to… offers Whole queue / Just this <item> for any queue of more than one item (phone 374: a 74-poem
     * readalong list came with a bare source id and showed no toggle).
     */
    static boolean scopeChoice(String sourceId, int queueSize) { return queueSize > 1; }

    /**
     * What Move to… counts (phone 377): the item playing and what follows it, never the history before it (a poem with
     * nine played before it and nothing after offered Whole queue and Just this poem, which did the same).
     * {@code currentIndex} -1: none playing, the whole list.
     */
    static int ahead(int count, int currentIndex) { return Math.max(0, count - Math.max(0, currentIndex)); }

    /**
     * The list a screen loads for Whole queue: a c:/p: source's list, or a bare source of more than one item
     * that is not the item itself (a collection played as a whole); "" when there is none, and the item goes alone.
     */
    static String wholeList(String sourceId, String nowMediaId, int queueSize) {
        if (listSource(sourceId)) return screenContent(sourceId, nowMediaId);
        String s = sourceId == null ? "" : sourceId;
        if (queueSize < 2 || s.isEmpty()) return "";
        String list = BrowseActivity.contentIdOf(s);
        return list.isEmpty() || list.equals(BrowseActivity.contentIdOf(nowMediaId)) ? "" : list;
    }

    /** The scope as the event logs it. */
    static String scopeWord(boolean justItem) { return justItem ? "override" : "default"; }

    /**
     * The load a hand-off sends: a list as "queue" from the item playing here (Whole queue, the default), or the
     * item alone as "play" (Just this…, or a source that is no list).
     */
    static org.json.JSONObject handOffLoad(String device, String sourceId, String nowMediaId, boolean shuffled, boolean justItem, int queueSize) {
        String whole = justItem ? "" : wholeList(sourceId, nowMediaId, queueSize);
        boolean list = !whole.isEmpty();
        String content = list ? whole : BrowseActivity.contentIdOf(nowMediaId);
        return ScreenCommands.load(device, list ? "queue" : "play", content, list && shuffled, list ? BrowseActivity.contentIdOf(nowMediaId) : null);
    }

    /** As above; {@code justItem}: Move to…'s "Just this <item>", one shot. */
    static Handed handOff(Activity activity, String device, PayloadMedia media, boolean justItem, Answered answered) {
        return handOff(activity, device, media, justItem, "", answered);
    }

    /** As above, for a Move: {@code moveId} (MoveState) rides the load, so the target logs the same id. */
    static Handed handOff(Activity activity, String device, PayloadMedia media, boolean justItem, String moveId, Answered answered) {
        QueueController q = QueueController.live();
        if (q == null || q.model().nowEntry() == null) return null;
        MediaItem now = q.model().nowEntry().item;
        String sourceId = q.model().sourceId();
        int queueSize = q.model().ahead();
        boolean list = !wholeList(sourceId, now.mediaId, queueSize).isEmpty();
        String content = screenContent(sourceId, now.mediaId);
        if (content.isEmpty()) return null;
        // Where it was and how fast: read before the pause, the screen starts there at that speed.
        long positionMs = q.position();
        float speed = q.speed();
        boolean paused = !q.isPlaying();
        long durationMs = Math.max(0, q.duration());
        // A list starts at the item playing here, not at its own first item; that item
        // (or the one item) at the place and speed it was playing here.
        androidx.media3.common.MediaMetadata m = now.mediaMetadata;
        CharSequence title = m.title != null ? m.title : m.displayTitle;
        String art = m.artworkUri == null ? "" : m.artworkUri.toString();
        // From this phone: the payload names the source itself; the title and picture go for the target's card.
        final JSONObject request = ScreenCommands.moveLoad(ScreenCommands.handedOff(
                handOffLoad(device, sourceId, now.mediaId, q.model().shuffled(), justItem, queueSize), positionMs, speed, paused),
                moveId, "", "", title == null ? "" : title.toString(), art);
        q.pause();
        handedItem = now;
        q.event("queue.handoff", "with", list && !justItem ? "source" : "item", "scope", scopeWord(justItem), "paused", paused);
        IO.execute(() -> {
            JSONObject reply = null;
            try {
                reply = new JSONObject(media.screenCommand(request, PlayBudget.SCREEN_MS));
                Log.i(TAG, "handoff to a screen: " + (reply.optBoolean("accepted") ? "accepted" : "refused " + reply.optString("code")));
            } catch (Exception failed) {
                Log.w(TAG, "handoff to a screen failed: " + failed.getClass().getSimpleName());
            }
            if (answered != null) answered.on(reply);
        });
        CharSequence by = m.artist != null ? m.artist : m.albumArtist;
        Handed handed = new Handed(title == null ? "" : title.toString(), by == null ? "" : by.toString(), art);
        handed.request = request;
        handed.contentId = TextIds.leafCanonical(BrowseActivity.contentIdOf(now.mediaId));
        handed.positionMs = Math.max(0, positionMs);
        handed.durationMs = durationMs;
        handed.paused = paused;
        return handed;
    }
}
