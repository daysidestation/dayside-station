package dev.daysidestation.dayside.cap.midibridge;

import static org.junit.Assert.*;

import android.media.midi.MidiReceiver;

import dev.daysidestation.dayside.core.CoreRuntime;
import dev.daysidestation.dayside.core.spi.NoteListener;
import dev.daysidestation.dayside.core.spi.PianoTransport;
import dev.daysidestation.dayside.core.testing.TestCore;

import org.json.JSONArray;
import org.json.JSONObject;
import org.junit.Before;
import org.junit.Rule;
import org.junit.Test;
import org.junit.rules.TemporaryFolder;

import java.util.ArrayList;
import java.util.List;

/**
 * The read port's side of the transport: echoes of played notes are dropped before
 * anyone sees them, the recorder takes every channel message with its event time, and
 * controllers carry their time to the page.
 */
public class BridgeCaptureTest {
    @Rule public TemporaryFolder tmp = new TemporaryFolder();

    CoreRuntime core;
    MidiBridgeCapability midi;
    MidiLink link;
    MidiReceiver receiver;
    PianoTransport transport;
    final List<String> bus = new ArrayList<>();
    final List<Long> ccTimes = new ArrayList<>();

    @Before public void setUp() throws Exception {
        core = TestCore.create(tmp.newFolder());
        midi = new MidiBridgeCapability();
        midi.register(core);
        link = MidiLink.forTest(new MidiConfig(core.settings()), core.notes(), core.socket());
        midi.useLinkForTest(link);
        receiver = link.receiverForTest();
        transport = core.services().find(PianoTransport.class);
        core.notes().subscribe(new NoteListener() {
            @Override public void noteOn(int note, int velocity, long epochMs) { bus.add("on " + note); }
            @Override public void noteOff(int note, long epochMs) { bus.add("off " + note); }
            @Override public void controlChange(int c, int v, int ch, long epochMs) { bus.add("cc " + c + " " + v); ccTimes.add(epochMs); }
        });
    }

    /** One chunk with a timestamp {@code agoMs} before now, as Android stamps it. */
    void midi(long agoMs, int... bytes) throws Exception {
        byte[] b = new byte[bytes.length];
        for (int i = 0; i < bytes.length; i++) b[i] = (byte) bytes[i];
        receiver.onSend(b, 0, b.length, System.nanoTime() - agoMs * 1_000_000L);
    }

    @Test public void controllersCarryTheirEventTime() throws Exception {
        long before = System.currentTimeMillis();
        midi(400, 0xB0, 64, 127);
        assertEquals(List.of("cc 64 127"), bus);
        long t = ccTimes.get(0);
        assertTrue("stamped at the event, ~400 ms ago, not on arrival", t <= before - 350 && t >= before - 500);
    }

    @Test public void theRecorderTakesEveryChannelMessageWithItsEventTime() throws Exception {
        JSONObject started = transport.call("tok", "rec.start", null);
        assertTrue(started.getBoolean("ok"));
        long start = started.getLong("startEpochMs");
        Thread.sleep(20);
        midi(0, 0xB0, 64, 127);
        midi(0, 0x90, 60, 80);
        midi(0, 0xE0, 0, 64);           // pitch bend, recorded though nobody else reads it
        midi(0, 0xC0, 5);               // program change: two bytes
        midi(0, 0x80, 60, 0);
        JSONObject r = transport.call("tok", "rec.stop", null);
        JSONArray rows = r.getJSONArray("rows");
        assertEquals(5, rows.length());
        assertEquals(0xB0, rows.getJSONArray(0).getInt(1));
        assertEquals(2, rows.getJSONArray(3).length() - 1);   // [t, status, d1]
        assertTrue(rows.getJSONArray(0).getInt(0) >= 15);
        assertEquals(0, r.getInt("untimed"));
        assertTrue(start > 0);
    }

    @Test public void anUntimedChunkIsCounted() throws Exception {
        transport.call("tok", "rec.start", null);
        byte[] b = { (byte) 0x90, 60, 80 };
        receiver.onSend(b, 0, 3, 0L);
        assertEquals(1, transport.call("tok", "rec.stop", null).getInt("untimed"));
    }

    @Test public void echoesOfPlayedNotesAreDroppedBeforeTheBusAndTheRecorder() throws Exception {
        Sequencer seq = midi.sequencerForTest();
        JSONArray rows = new JSONArray().put(new JSONArray().put(0).put(0x90).put(60).put(80))
                .put(new JSONArray().put(200).put(0x80).put(60).put(0));
        assertTrue(transport.call("tok", "seq.load", new JSONObject().put("id", "t").put("rows", rows)).getBoolean("ok"));
        transport.call("tok", "rec.start", null);
        transport.call("tok", "seq.play", null);
        // The test link has no port, so the write fails and the sequencer pauses, but the
        // note was registered in the echo ledger before the write, as on the device.
        seq.step(System.nanoTime());
        midi(0, 0x90, 60, 80);            // the piano's echo
        midi(0, 0x80, 60, 0);             // and its note-off
        midi(0, 0x90, 62, 80);            // a real key
        assertEquals(List.of("on 62"), bus);
        assertEquals(1, transport.call("tok", "rec.stop", null).getInt("events"));
    }

    @Test public void releaseDropsTheOwnersRecording() throws Exception {
        transport.call("tok", "rec.start", null);
        midi(0, 0x90, 60, 80);
        transport.release("tok");
        assertEquals("idle", transport.call("tok", "rec.status", null).getString("state"));
        assertEquals(0, transport.call("tok", "rec.stop", null).getInt("events"));
    }

    @Test public void framesReachListeners() throws Exception {
        List<JSONObject> got = new ArrayList<>();
        transport.listen(got::add);
        transport.call("tok", "rec.start", null);
        assertEquals("rec.state", got.get(got.size() - 1).getString("type"));
        assertEquals("recording", got.get(got.size() - 1).getString("state"));
    }

    @Test public void unknownMethodsAreRefused() throws Exception {
        assertFalse(transport.call("tok", "seq.nope", null).getBoolean("ok"));
    }
}
