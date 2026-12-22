package dev.daysidestation.dayside.cap.pushreceiver;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import dev.daysidestation.dayside.core.spi.AttentionNotices;

import org.json.JSONObject;
import org.junit.Test;

import java.util.ArrayList;
import java.util.List;

public class LocalAttentionTest {
    static final class Recorder implements PushRenderer {
        final List<JSONObject> posted = new ArrayList<>();
        boolean shown = true;

        @Override public Result post(JSONObject n) {
            posted.add(n);
            Attention a = Attention.of(n);
            return shown ? new Result(true, a.level, a.level, null) : Result.notShown(a.level, "notifications_off");
        }

        @Override public void cancel(String id) { }

        @Override public void dismiss(String tag) { }

        @Override public void outcome(String tag, String notificationId, String text) { }

        @Override public void restore(String tag) { }
    }

    private static AttentionNotices.Notice notice(String title) {
        AttentionNotices.Notice n = new AttentionNotices.Notice();
        n.id = "nfc-tap";
        n.title = title;
        n.attention = "heads-up";
        n.vibration = "tick";
        n.timeoutSec = 4;
        return n;
    }

    @Test public void aNoticeIsShownAsAPushWithItsLevelVibrationAndLifetime() throws Exception {
        Recorder r = new Recorder();
        assertTrue(new LocalAttention(r).show(notice("TV: ambience")));
        JSONObject n = r.posted.get(0);
        assertEquals("nfc-tap", n.getString("id"));
        assertEquals("TV: ambience", n.getString("title"));
        Attention a = Attention.of(n);
        assertEquals("heads-up", a.level);
        assertEquals("tick", a.vibration);
        assertEquals(4, n.getJSONObject("presentation").getInt("ttlSeconds"));
        assertEquals("nfc-tap", n.getJSONObject("presentation").getString("tag"));
    }

    @Test public void noTimeoutLeavesTheCard() throws Exception {
        AttentionNotices.Notice n = notice("Garage opening");
        n.timeoutSec = 0;
        JSONObject wire = LocalAttention.wire(n);
        assertFalse(wire.getJSONObject("presentation").has("ttlSeconds"));
    }

    @Test public void notShownOrNoTitleIsFalse() {
        Recorder r = new Recorder();
        r.shown = false;
        assertFalse(new LocalAttention(r).show(notice("TV: ambience")));
        assertFalse(new LocalAttention(new Recorder()).show(notice("")));
        assertFalse(new LocalAttention(new Recorder()).show(null));
    }
}
