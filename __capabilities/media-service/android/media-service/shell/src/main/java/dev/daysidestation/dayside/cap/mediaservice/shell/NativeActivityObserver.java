package dev.daysidestation.dayside.cap.mediaservice.shell;

import androidx.media3.common.MediaItem;
import androidx.media3.common.Player;
import java.util.function.Consumer;
import java.util.function.LongSupplier;
import java.util.function.Supplier;
import org.json.JSONObject;

/** Only sample Media3 on its application thread. The sender receives detached JSON. */
final class NativeActivityObserver implements Player.Listener {
    private final String instance;
    private final Supplier<String> newSession;
    private final LongSupplier elapsed;
    private final Consumer<JSONObject> send;
    private Player source;
    private String activitySession;

    NativeActivityObserver(Player source, String instance, Supplier<String> newSession,
                           LongSupplier elapsed, Consumer<JSONObject> send) {
        this.source = source;
        this.instance = instance;
        this.newSession = newSession;
        this.elapsed = elapsed;
        this.send = send;
    }

    @Override public void onPlaybackStateChanged(int state) { sample(); }
    @Override public void onIsPlayingChanged(boolean playing) { sample(); }
    @Override public void onPlayWhenReadyChanged(boolean ready, int reason) { sample(); }
    @Override public void onMediaItemTransition(MediaItem item, int reason) { sample(); }

    void exit() {
        source = null;
        sample();
    }

    void sample() {
        try {
            JSONObject sample = new JSONObject().put("instanceId",instance).put("sample",elapsed.getAsLong());
            MediaItem item = source == null ? null : source.getCurrentMediaItem();
            if (item != null && !item.mediaId.isEmpty() && !NowPlayingActivity.isRequest(item.mediaId)
                    && (source.getPlaybackState() == Player.STATE_READY || source.getPlaybackState() == Player.STATE_BUFFERING)) {
                if (activitySession == null) activitySession = newSession.get();
                int repeat = source.getRepeatMode();
                sample.put("sessionId",activitySession).put("contentId",item.mediaId)
                        .put("format",(NodeItems.isVideo(item) || NodeItems.hasPicture(item)) ? "video" : "audio")
                        .put("state",source.isPlaying() ? "playing" : source.getPlayWhenReady() ? "buffering" : "paused")
                        .put("position",Math.max(0,source.getCurrentPosition()) / 1000.0)
                        .put("volume",Math.round(100 * source.getVolume()))
                        .put("shuffle",source.getShuffleModeEnabled())
                        .put("repeat",repeat == Player.REPEAT_MODE_ALL ? "all" : repeat == Player.REPEAT_MODE_ONE ? "one" : "off");
                if (source.getDuration() > 0) sample.put("duration",source.getDuration()/1000.0);
                if (item.mediaMetadata.title != null) sample.put("title",item.mediaMetadata.title.toString());
            } else {
                if (activitySession == null) return;
                activitySession = null;
            }
            send.accept(sample);
        } catch (org.json.JSONException invalid) { /* A partial observation cannot replace the live set. */ }
    }
}
