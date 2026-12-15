package dev.daysidestation.dayside.cap.mediaservice.shell;

/**
 * Home's playback settings layer as the speed and quality policies ask it ({@link ContextSpeed.SettingsSource},
 * {@link #quality()}): through the payload's media port, which holds the backend client. Blocking; call it off
 * the main thread. Anything but an answer (no payload yet, a home without the route, no network) is "no
 * answer", never an exception. Both policies ask on an item change: the second within {@link #REUSE_MS} reads
 * the first's reply, so an item costs one GET.
 */
final class PayloadSettings implements ContextSpeed.SettingsSource {
    static final long WAIT_MS = 6000;
    static final long REUSE_MS = 5000;

    private final PayloadMedia media;
    private String lastKey;
    private String lastReply;
    private long lastAt;

    PayloadSettings(PayloadMedia media) { this.media = media; }

    /** The reply for the item, or a reply asked for it a moment ago. */
    private String reply(ContextSpeed.Item item) throws Exception {
        String key = item.contentId + "|" + item.listId;
        long now = android.os.SystemClock.elapsedRealtime();
        synchronized (this) {
            if (key.equals(lastKey) && now - lastAt < REUSE_MS) return lastReply;
        }
        String r = media.playbackSettings(item.contentId, item.listId, WAIT_MS);
        synchronized (this) { lastKey = key; lastReply = r; lastAt = now; }
        return r;
    }

    @Override public ContextSpeed.Answer resolve(ContextSpeed.Item item) {
        if (item.contentId.isEmpty()) return null;
        try { return ContextSpeed.Answer.parse(reply(item)); }
        catch (Exception noAnswer) { return null; }
    }

    @Override public ContextSpeed.Saved choose(ContextSpeed.Item item, String scope, float rate) {
        if (item.contentId.isEmpty()) return ContextSpeed.Saved.NO_ANSWER;
        try { return ContextSpeed.Saved.parse(media.playbackChoice(item.contentId, item.listId, scope, rate, WAIT_MS)); }
        catch (Exception noAnswer) { return ContextSpeed.Saved.NO_ANSWER; }
    }

    /** The same layer for quality (ContextQuality). */
    ContextQuality.SettingsSource quality() {
        return new ContextQuality.SettingsSource() {
            @Override public ContextQuality.Answer resolve(ContextSpeed.Item item) {
                if (item.contentId.isEmpty()) return null;
                try { return ContextQuality.Answer.parse(reply(item)); }
                catch (Exception noAnswer) { return null; }
            }

            @Override public ContextSpeed.Saved choose(ContextSpeed.Item item, String scope, String quality) {
                if (item.contentId.isEmpty()) return ContextSpeed.Saved.NO_ANSWER;
                // A new choice changes the answer: the next ask goes to home.
                synchronized (PayloadSettings.this) { lastKey = null; }
                try { return ContextSpeed.Saved.parse(media.playbackQualityChoice(item.contentId, item.listId, scope, quality, WAIT_MS)); }
                catch (Exception noAnswer) { return ContextSpeed.Saved.NO_ANSWER; }
            }
        };
    }
}
