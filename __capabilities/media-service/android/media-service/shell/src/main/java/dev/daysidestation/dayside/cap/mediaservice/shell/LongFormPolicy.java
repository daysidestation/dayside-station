package dev.daysidestation.dayside.cap.mediaservice.shell;

import android.util.Log;

import androidx.media3.common.MediaItem;
import androidx.media3.common.PlaybackParameters;
import androidx.media3.common.Player;

import java.util.concurrent.Executor;
import java.util.function.BooleanSupplier;
import java.util.function.Supplier;
import java.util.function.LongSupplier;

/**
 * The phone session's rules for long items, kept in the session so Now playing, the
 * notification and the car all get them:
 * <ul>
 * <li>each item plays at the speed home's playback settings layer gives it (ContextSpeed: the
 *     last answer for its collection at once, then home's answer; a speed chosen here is posted
 *     to home once it rests, or when the speed sheet closes). With no answer from home, the speed
 *     memory on this phone decides, as before. Music stays at its decided speed (1x unless home
 *     says otherwise), whoever asks;</li>
 * <li>resuming a long item after a pause steps back a little (LongForm.resumeRewindMs); a
 *     seek while paused, or a new item, cancels that, and so does a start that already stepped
 *     back from home's place for that pause (ResumeStepBack: one step back per resume).</li>
 * </ul>
 */
final class LongFormPolicy implements Player.Listener {
    /** The speeds remembered on this phone before the layer (PrefsSpeedMemory), and the talk stages (TextPrefs). */
    static final String PREFS = "dayside.playback";
    private static final String TAG = "Dayside-Media";

    private final Player player;
    private final BooleanSupplier longForm;
    /** The item playing is a video: its own speed memory, and it seeks (resume rewind) without being long-form audio. */
    private final BooleanSupplier video;
    private final Supplier<String> speedKey;
    private final ContextSpeed speed;
    private final LongSupplier clock;
    /** The session's start step backs (ResumeStepBack): a pause before one has had its step back. */
    private final ResumeStepBack.Ledger stepBacks;
    private long pausedAt;

    LongFormPolicy(Player player, BooleanSupplier longForm, BooleanSupplier video, Supplier<String> speedKey,
                   ContextSpeed.SettingsSource settings, ContextSpeed.Cache cache, ContextSpeed.Local local,
                   Executor speedWork, Executor main, ContextSpeed.Delay delay, LongSupplier clock, ResumeStepBack.Ledger stepBacks) {
        this.player = player;
        this.stepBacks = stepBacks;
        this.longForm = longForm;
        this.video = video;
        this.speedKey = speedKey;
        this.clock = clock;
        this.speed = new ContextSpeed(settings, cache, local, new ContextSpeed.Speed() {
            @Override public float current() { return player.getPlaybackParameters().speed; }
            @Override public void set(float rate) {
                player.setPlaybackSpeed(rate);
                Log.i(TAG, "speed " + LongForm.speedLabel(rate));
            }
        }, speedWork, main, delay, LocalSpeedMigration.PROCESS_STOPPED);
    }

    /** The speed sheet closed (ContextSpeed.ACTION_SETTLE), or the session is ending: a waiting choice is posted now. */
    void settleChoice() { speed.settleChoice(); }

    /** The speed this item should play at now. */
    void apply() { speed.onItem(item()); }

    /** The item playing as the speed policy sees it; null when nothing is. */
    private ContextSpeed.Item item() {
        MediaItem m = player.getCurrentMediaItem();
        if (m == null) return null;
        boolean v = video.getAsBoolean();
        String k = speedKey.get();
        // A play request's tree id ("c:plex:1") is not the item: home is asked once the content id arrives.
        String contentId = NowPlayingActivity.isRequest(m.mediaId) ? "" : m.mediaId;
        return new ContextSpeed.Item(contentId, NodeItems.listId(m), v && !k.isEmpty() ? "video:" + k : k, longForm.getAsBoolean(), v);
    }

    @Override public void onMediaItemTransition(MediaItem item, int reason) {
        pausedAt = 0;
        apply();
    }

    @Override public void onTimelineChanged(androidx.media3.common.Timeline timeline, int reason) { apply(); }

    @Override public void onPlaybackParametersChanged(PlaybackParameters p) {
        // Media3 tells listeners later: ContextSpeed tells its own change, and a stale value, from a choice.
        speed.onSpeedChanged(p.speed);
    }

    @Override public void onPlayWhenReadyChanged(boolean playWhenReady, int reason) {
        if (!playWhenReady) { pausedAt = clock.getAsLong(); return; }
        long was = pausedAt;
        pausedAt = 0;
        if (was <= 0 || !(longForm.getAsBoolean() || video.getAsBoolean())) return;
        // A start since this pause stepped back from home's place already: one step back per resume.
        if (stepBacks != null && stepBacks.remoteSince(currentId(), was)) return;
        long back = LongForm.resumeRewindMs(clock.getAsLong() - was, video.getAsBoolean());
        if (back <= 0) return;
        long to = Math.max(0, player.getCurrentPosition() - back);
        player.seekTo(to);
        Log.i(TAG, "resume rewind " + back / 1000 + " s");
    }

    private String currentId() {
        MediaItem item = player.getCurrentMediaItem();
        return item == null ? "" : item.mediaId;
    }

    @Override public void onPositionDiscontinuity(Player.PositionInfo oldPosition, Player.PositionInfo newPosition, int reason) {
        // A seek while paused chose where to resume: no step back on top of it.
        if (reason == Player.DISCONTINUITY_REASON_SEEK && !player.getPlayWhenReady()) pausedAt = 0;
    }
}
