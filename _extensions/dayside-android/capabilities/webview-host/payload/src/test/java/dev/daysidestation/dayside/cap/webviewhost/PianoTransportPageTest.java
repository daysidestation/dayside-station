package dev.daysidestation.dayside.cap.webviewhost;

import static org.junit.Assert.*;

import dev.daysidestation.dayside.core.spi.PianoTransport;

import org.json.JSONArray;
import org.json.JSONObject;
import org.junit.Test;

import java.util.ArrayList;
import java.util.List;

/** The page's side of the bridge sequencer and recorder. */
public class PianoTransportPageTest {

    /** Records every call; answers ok. */
    static final class FakeTransport implements PianoTransport {
        final List<String> calls = new ArrayList<>();
        @Override public JSONObject call(String owner, String method, JSONObject arg) {
            calls.add(owner + " " + method + " " + (arg == null ? "null" : arg.toString()));
            try { return new JSONObject().put("ok", true).put("method", method); } catch (Exception e) { return null; }
        }
        @Override public void release(String owner) { calls.add("release " + owner); }
        @Override public void listen(Listener l) { }
        @Override public void unlisten(Listener l) { }
    }

    @Test public void controllersReachThePageWithTheirEventTime() throws Exception {
        PianoPage page = new PianoPage("doc", () -> { });
        page.controlChange(64, 127, 0, 1_800_000_000_123L);
        page.controlChange(64, 0, 0);
        JSONArray frames = new JSONArray(page.drain());
        assertEquals(1_800_000_000_123L, frames.getJSONObject(0).getLong("t"));
        assertFalse("no time, no t", frames.getJSONObject(1).has("t"));
    }

    @Test public void transportFramesQueueInOrderWithNotes() throws Exception {
        int[] wakes = { 0 };
        PianoPage page = new PianoPage("doc", () -> wakes[0]++);
        page.noteOn(60, 80, 1000, 0);
        page.offerFrame(new JSONObject().put("type", "seq.state").put("state", "playing"));
        JSONArray frames = new JSONArray(page.drain());
        assertEquals("note.on", frames.getJSONObject(0).getString("type"));
        assertEquals("seq.state", frames.getJSONObject(1).getString("type"));
        assertEquals(1, wakes[0]);
    }

    @Test public void seqPassesTheOwnerMethodAndArgument() throws Exception {
        FakeTransport t = new FakeTransport();
        String r = PianoPage.seq(t, "doc", "{\"m\":\"seq.seek\",\"a\":{\"ms\":1500}}");
        assertTrue(new JSONObject(r).getBoolean("ok"));
        assertEquals("doc seq.seek {\"ms\":1500}", t.calls.get(0));
    }

    @Test public void seqRefusesOtherMethodsAndOversizedArguments() throws Exception {
        FakeTransport t = new FakeTransport();
        assertEquals("", PianoPage.seq(t, "doc", "{\"m\":\"restartApp\"}"));
        assertEquals("", PianoPage.seq(null, "doc", "{\"m\":\"seq.play\"}"));
        StringBuilder big = new StringBuilder("{\"m\":\"seq.load\",\"a\":{\"x\":\"");
        while (big.length() <= PianoPage.SEQ_ARG_MAX) big.append("0123456789");
        big.append("\"}}");
        assertEquals("", PianoPage.seq(t, "doc", big.toString()));
        assertTrue(t.calls.isEmpty());
    }

    @Test public void theShimOffersSeqOnThePiano() {
        String js = BridgeScript.shim("tok", "p3-kiosk", "piano");
        assertTrue(js.contains("seq:function(m,a){var r=c('pianoSeq'"));
        // Other devices build the object but never expose it: no piano getter.
        assertFalse(BridgeScript.shim("tok", "p3-kiosk", "portal").contains("get piano()"));
    }
}
