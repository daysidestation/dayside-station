package dev.daysidestation.dayside.cap.pushreceiver;

import dev.daysidestation.dayside.core.spi.AttentionNotices;

import org.json.JSONException;
import org.json.JSONObject;

/**
 * AttentionNotices over the push renderer: a local card (a sticker tap's answer) is
 * written as a push on the wire and shown by the same renderer, so it is clamped by the
 * same AttentionRenderer rules. Its timeout becomes the card's lifetime.
 */
final class LocalAttention implements AttentionNotices {
    private final PushRenderer renderer;

    LocalAttention(PushRenderer renderer) {
        this.renderer = renderer;
    }

    @Override public boolean show(Notice notice) {
        if (notice == null || notice.title == null || notice.title.isEmpty()) return false;
        try {
            return renderer.post(wire(notice)).shown;
        } catch (RuntimeException | JSONException failed) {
            return false;
        }
    }

    /** The notice as a push.notification body. */
    static JSONObject wire(Notice n) throws JSONException {
        String id = n.id == null || n.id.isEmpty() ? "local" : n.id;
        int timeout = Math.max(0, n.timeoutSec);
        JSONObject presentation = new JSONObject().put("tag", id).put("channel", JSONObject.NULL);
        if (timeout > 0) presentation.put("ttlSeconds", timeout);
        return new JSONObject()
                .put("id", id)
                .put("title", n.title)
                .put("body", n.body == null ? "" : n.body)
                .put("attention", new JSONObject()
                        .put("level", n.attention == null ? Attention.HEADS_UP : n.attention)
                        .put("vibration", n.vibration == null ? VibrationCatalog.NONE : n.vibration)
                        .put("timeoutSec", timeout))
                .put("presentation", presentation);
    }
}
