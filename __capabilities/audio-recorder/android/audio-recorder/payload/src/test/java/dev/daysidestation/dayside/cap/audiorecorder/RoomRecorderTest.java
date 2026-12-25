package dev.daysidestation.dayside.cap.audiorecorder;

import static org.junit.Assert.*;

import dev.daysidestation.dayside.core.backend.Http;

import org.json.JSONObject;
import org.junit.Before;
import org.junit.Rule;
import org.junit.Test;
import org.junit.rules.TemporaryFolder;

import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.RandomAccessFile;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;

public class RoomRecorderTest {
    /** 48 kHz AAC: 1024 samples a frame. */
    private static final double FRAME_MS = 1024 * 1000 / 48000.0;

    @Rule public TemporaryFolder tmp = new TemporaryFolder();

    private static final class FakeMic implements Microphone {
        Listener listener;
        boolean open;
        boolean refuses;
        @Override public int sampleRate() { return 48000; }
        @Override public int channels() { return 1; }
        @Override public void start(Listener l) throws IOException {
            if (refuses) throw new IOException("in use");
            listener = l;
            open = true;
        }
        @Override public void stop() { open = false; }
    }

    private File root;
    private long now = 1_800_000_000_000L;
    private long free = 10_000_000_000L;
    private boolean awake;
    private boolean refuses;
    private final List<FakeMic> mics = new ArrayList<>();
    private final List<String> said = new ArrayList<>();
    private int ready;

    @Before public void folder() throws Exception { root = tmp.newFolder(); }

    private RoomRecorder recorder() {
        return new RoomRecorder(root, () -> { FakeMic m = new FakeMic(); m.refuses = refuses; mics.add(m); return m; },
                () -> now, () -> free, on -> awake = on, (event, level, data) -> said.add(event + " " + data), () -> ready++);
    }

    private FakeMic mic() { return mics.get(mics.size() - 1); }

    /** Play sound into the recorder for this long, clock and all. */
    private void play(FakeMic mic, long ms) throws IOException {
        byte[] frame = new byte[300];
        long start = now;
        for (int i = 0; i * FRAME_MS < ms; i++) { now = start + (long) (i * FRAME_MS); mic.listener.frame(frame, frame.length); }
        now = start + ms;
    }

    private static void until(java.util.function.BooleanSupplier done) throws InterruptedException {
        for (int i = 0; i < 1000 && !done.getAsBoolean(); i++) Thread.sleep(10);
        assertTrue("in time", done.getAsBoolean());
    }

    private static long frames(File piece) throws IOException {
        try (RandomAccessFile f = new RandomAccessFile(piece, "r")) {
            long[] scan = Adts.scan(f);
            assertEquals("whole frames only", f.length(), scan[1]);
            return scan[0];
        }
    }

    @Test public void aRecordingIsKeptInOneMinutePiecesWithNothingLostBetweenThem() throws Exception {
        RoomRecorder r = recorder();
        assertNull(r.start());
        assertTrue(awake);
        assertNull("starting twice is one recording", r.start());
        play(mic(), 150_000);
        assertTrue(r.status().getBoolean("recording"));
        assertEquals(150_000, r.status().getLong("elapsedMs"), 30);
        assertTrue(r.stop());
        assertFalse(awake);
        assertFalse(mic().open);
        Recording kept = Recording.all(root).get(0);
        assertEquals("stopped", kept.reason());
        assertEquals(3, kept.waiting().size());
        long frames = 0;
        for (File piece : kept.waiting()) frames += frames(piece);
        assertEquals(kept.durationMs(), frames * 1024 * 1000 / 48000);
        assertFalse("nothing to stop", r.stop());
    }

    @Test public void aCrashKeepsWhatWasOnDiskAndTheSameRecordingGoesOn() throws Exception {
        RoomRecorder first = recorder();
        first.start();
        play(mic(), 70_000);
        String id = first.status().getString("id");
        // The app dies: what was flushed is there, with a frame torn in half at the end.
        File part = new File(new File(root, id), "00001.part");
        assertTrue("written while recording", part.length() > 0);
        try (FileOutputStream torn = new FileOutputStream(part, true)) { torn.write(Adts.header(300, 48000, 1)); torn.write(new byte[20]); }
        for (File f : new File(root, id).listFiles()) assertTrue(f.setLastModified(now));
        now += 20_000;
        RoomRecorder second = recorder();
        second.resume();
        assertTrue(second.status().getBoolean("recording"));
        assertEquals(id, second.status().getString("id"));
        long before = second.status().getLong("elapsedMs");
        assertTrue("at most the seconds since the last sync are lost: " + before, before > 65_000);
        play(mic(), 10_000);
        second.stop();
        Recording kept = Recording.all(root).get(0);
        assertEquals(before + 10_000, kept.durationMs(), 50);
        for (File piece : kept.waiting()) frames(piece);
    }

    @Test public void oneCutOffLongAgoIsClosedNotContinued() throws Exception {
        RoomRecorder first = recorder();
        first.start();
        play(mic(), 30_000);
        String id = first.status().getString("id");
        for (File f : new File(root, id).listFiles()) assertTrue(f.setLastModified(now));
        now += RoomRecorder.RESUME_MS + 1;
        RoomRecorder second = recorder();
        second.resume();
        assertFalse(second.status().getBoolean("recording"));
        assertEquals("interrupted", second.status().getJSONObject("last").getString("reason"));
        assertTrue(Recording.all(root).get(0).finished());
    }

    @Test public void anUpdateOfTheAppCarriesTheRecordingOver() throws Exception {
        RoomRecorder first = recorder();
        first.start();
        play(mic(), 5_000);
        first.suspend();
        assertFalse(awake);
        for (File dir : root.listFiles()) for (File f : dir.listFiles()) assertTrue(f.setLastModified(now));
        RoomRecorder second = recorder();
        second.resume();
        assertTrue(second.status().getBoolean("recording"));
        assertEquals(5_000, second.status().getLong("elapsedMs"), 30);
    }

    @Test public void itEndsBySayingWhyWhenTheDiskRunsLowOrTimeIsUp() throws Exception {
        RoomRecorder r = recorder();
        r.start();
        free = RoomRecorder.STOP_FREE - 1;
        play(mic(), 61_000);
        until(() -> r.current() == null);
        assertEquals("storage_low", r.status().getJSONObject("last").getString("reason"));
        assertEquals("storage_low", r.start());
        free = 10_000_000_000L;
        assertNull(r.start());
        play(mic(), RoomRecorder.MAX_MS + 1_000);
        until(() -> r.current() == null);
        assertEquals("time_limit", r.status().getJSONObject("last").getString("reason"));
    }

    @Test public void aMicrophoneThatDropsOutIsOpenedAgain() throws Exception {
        RoomRecorder r = recorder();
        r.start();
        play(mic(), 2_000);
        int opened = mics.size();
        mic().listener.failed("gone");
        until(() -> mics.size() > opened && mic().open);
        play(mic(), 2_000);
        r.stop();
        assertEquals(4_000, Recording.all(root).get(0).durationMs(), 50);
        assertTrue(said.toString().contains("recorder.microphone-back"));
    }

    @Test public void aRefusedMicrophoneLeavesNothingBehind() throws Exception {
        refuses = true;
        RoomRecorder r = recorder();
        assertEquals("microphone_unavailable", r.start());
        assertFalse(awake);
        assertFalse(r.status().getBoolean("recording"));
        assertEquals(0, root.listFiles().length);
    }

    private static final class FakeStation implements Http {
        final List<String> got = new ArrayList<>();
        int answer = 200;
        String refuse = "nothing";
        @Override public Reply get(String url) { return new Reply(200, ""); }
        @Override public Reply postJson(String url, String json) { got.add(url); return new Reply(url.contains(refuse) ? 400 : answer, json); }
        @Override public Reply postFile(String url, String type, File file, Map<String, String> headers) throws IOException {
            assertEquals("audio/aac", type);
            assertEquals(Sender.sha256(file), headers.get("X-Dayside-Sha256"));
            got.add(url);
            return new Reply(url.contains(refuse) ? 400 : answer, "");
        }
    }

    private Sender sender(RoomRecorder r, FakeStation station) {
        return new Sender(root, r, station, path -> path, (event, level, data) -> said.add(event));
    }

    @Test public void piecesGoWhileItRecordsAndAreDeletedOnlyOnceStored() throws Exception {
        RoomRecorder r = recorder();
        FakeStation station = new FakeStation();
        Sender s = sender(r, station);
        r.start();
        String base = Sender.PATH + r.status().getString("id");
        play(mic(), 125_000);
        station.answer = 503;
        assertFalse(s.sendAll());
        JSONObject report = new JSONObject();
        s.report(report);
        assertEquals("kept while the station cannot take them", 2, report.getInt("waiting"));
        station.answer = 200;
        station.got.clear();
        assertTrue(s.sendAll());
        assertEquals(java.util.Arrays.asList(base + "/pieces/0", base + "/pieces/1"), station.got);
        r.stop();
        station.got.clear();
        assertTrue(s.sendAll());
        assertEquals(java.util.Arrays.asList(base + "/pieces/2", base + "/finish"), station.got);
        assertEquals("nothing left here", 0, root.listFiles().length);
    }

    @Test public void oneRefusedRecordingDoesNotHoldBackTheNext() throws Exception {
        RoomRecorder r = recorder();
        FakeStation station = new FakeStation();
        r.start();
        station.refuse = r.status().getString("id");
        play(mic(), 1_000);
        r.stop();
        now += 5_000;
        r.start();
        play(mic(), 1_000);
        r.stop();
        assertFalse(sender(r, station).sendAll());
        assertEquals("the refused one is kept", 1, root.listFiles().length);
        assertEquals(station.refuse, root.listFiles()[0].getName());
    }
}
