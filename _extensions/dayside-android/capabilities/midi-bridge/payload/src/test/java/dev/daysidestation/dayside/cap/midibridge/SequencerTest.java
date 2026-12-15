package dev.daysidestation.dayside.cap.midibridge;

import static org.junit.Assert.*;

import org.json.JSONArray;
import org.json.JSONObject;
import org.junit.Before;
import org.junit.Test;

import java.util.ArrayList;
import java.util.List;

/** The sequencer on a fake clock, driven step by step: no thread, no Android. */
public class SequencerTest {
    static final long MS = 1_000_000L;

    static final class FakeClock implements Sequencer.Clock {
        long nanos = 5_000 * MS, epoch = 1_800_000_000_000L;
        @Override public long nanos() { return nanos; }
        @Override public long epochMs() { return epoch + (nanos - 5_000 * MS) / MS; }
        void advance(long ms) { nanos += ms * MS; }
    }

    /** Every write, with the fake time it happened at. */
    static final class Port implements Sequencer.Output {
        final List<String> writes = new ArrayList<>();
        final List<Long> at = new ArrayList<>();
        final FakeClock clock;
        boolean fail;
        Port(FakeClock clock) { this.clock = clock; }
        @Override public boolean write(byte[] b) {
            StringBuilder sb = new StringBuilder();
            for (byte x : b) sb.append(String.format("%02X ", x & 0xFF));
            writes.add(sb.toString().trim());
            at.add((clock.nanos - 5_000 * MS) / MS);
            return !fail;
        }
    }

    FakeClock clock;
    Port port;
    List<JSONObject> frames;
    List<Boolean> power;
    EchoLedger echo;
    Sequencer seq;

    @Before public void setUp() {
        clock = new FakeClock();
        port = new Port(clock);
        frames = new ArrayList<>();
        power = new ArrayList<>();
        echo = new EchoLedger(new TimingStats(60_000));
        seq = new Sequencer(clock, port, frames::add, power::add, echo);
    }

    static JSONArray rows(int[]... rs) {
        JSONArray a = new JSONArray();
        for (int[] r : rs) {
            JSONArray row = new JSONArray();
            for (int v : r) row.put(v);
            a.put(row);
        }
        return a;
    }

    /** Runs the sequencer until {@code untilMs} (fake), waking exactly when it asks to. */
    void runUntil(long untilMs) {
        long end = 5_000 * MS + untilMs * MS;
        while (true) {
            long next = seq.step(clock.nanos);
            if (next == Long.MAX_VALUE || next > end) { clock.nanos = Math.max(clock.nanos, end); seq.step(clock.nanos); return; }
            clock.nanos = Math.max(clock.nanos, next);
        }
    }

    JSONObject lastFrame(String type) {
        for (int i = frames.size() - 1; i >= 0; i--) if (type.equals(frames.get(i).optString("type"))) return frames.get(i);
        return null;
    }

    @Test public void firesEachNoteAtItsTimeFromOneAnchor() throws Exception {
        seq.load("tok", "take", 0, 1, rows(new int[]{0, 0x90, 60, 80}, new int[]{500, 0x80, 60, 0},
                new int[]{500, 0x90, 62, 70}, new int[]{1000, 0x80, 62, 0}));
        seq.play("tok", null, null);
        runUntil(2000);
        assertEquals(List.of("90 3C 50", "80 3C 00 90 3E 46", "80 3E 00"), port.writes);
        assertEquals(List.of(0L, 500L, 1000L), port.at);
        assertEquals(Sequencer.State.ENDED, seq.state());
        JSONObject ended = lastFrame("seq.ended");
        assertEquals("end", ended.getString("reason"));
        assertEquals(4, ended.getJSONObject("summary").getInt("events"));
        assertEquals(1, ended.getJSONObject("summary").getInt("coalesced"));
        assertEquals(List.of(true, false), power);
    }

    @Test public void lateWakeFiresAtOnceAndCountsTheLateness() throws Exception {
        seq.load("tok", "take", 0, 1, rows(new int[]{100, 0x90, 60, 80}, new int[]{200, 0x80, 60, 0}));
        seq.play("tok", null, null);
        clock.advance(130);           // woke 30 ms after the note was due
        seq.step(clock.nanos);
        assertEquals("90 3C 50", port.writes.get(0));
        runUntil(1000);
        JSONObject late = lastFrame("seq.ended").getJSONObject("summary").getJSONObject("late");
        assertEquals(30, late.getInt("max"));
    }

    @Test public void deadlinesDoNotDriftOverAThousandNotes() throws Exception {
        int[][] r = new int[2000][];
        for (int i = 0; i < 1000; i++) {
            r[2 * i] = new int[]{i * 37, 0x90, 60 + (i % 12), 64};
            r[2 * i + 1] = new int[]{i * 37 + 20, 0x80, 60 + (i % 12), 0};
        }
        seq.load("tok", "long", 0, 1, rows(r));
        seq.play("tok", null, null);
        runUntil(40_000);
        assertEquals(2000, port.writes.size());
        assertEquals(999L * 37 + 20, (long) port.at.get(port.at.size() - 1));
    }

    @Test public void halfSpeedDoublesEveryGap() throws Exception {
        seq.load("tok", "take", 0, 1, rows(new int[]{0, 0x90, 60, 80}, new int[]{400, 0x80, 60, 0}));
        seq.play("tok", null, 0.5);
        runUntil(2000);
        assertEquals(List.of(0L, 800L), port.at);
    }

    @Test public void speedChangeMidPlayKeepsThePosition() throws Exception {
        seq.load("tok", "take", 0, 1, rows(new int[]{0, 0x90, 60, 80}, new int[]{1000, 0x80, 60, 0}));
        seq.play("tok", null, null);
        runUntil(400);
        seq.setSpeed("tok", 2.0);     // 600 ms of take left, at double speed: 300 ms
        runUntil(2000);
        assertEquals(700L, (long) port.at.get(1));
    }

    @Test public void pauseReleasesHeldNotesAndSustainThenResumes() throws Exception {
        seq.load("tok", "take", 0, 1, rows(new int[]{0, 0xB0, 64, 127}, new int[]{0, 0x90, 60, 80},
                new int[]{1000, 0x80, 60, 0}, new int[]{1200, 0xB0, 64, 0}));
        seq.play("tok", null, null);
        runUntil(300);
        seq.pause("tok");
        assertEquals("note-off and pedal up in one write", "80 3C 00 B0 40 00", port.writes.get(port.writes.size() - 1));
        assertEquals(0, seq.heldCount());
        clock.advance(5000);
        assertEquals("nothing fires while paused", Long.MAX_VALUE, seq.step(clock.nanos));
        seq.play("tok", null, null);
        assertEquals("the pedal is restored at the resume point", "B0 40 7F", port.writes.get(port.writes.size() - 1));
    }

    @Test public void seekChasesControllersAndDoesNotResound() throws Exception {
        seq.load("tok", "take", 0, 1, rows(new int[]{0, 0xB0, 64, 127}, new int[]{0, 0x90, 60, 80},
                new int[]{5000, 0x80, 60, 0}, new int[]{6000, 0xB0, 64, 0}, new int[]{7000, 0x90, 64, 90},
                new int[]{7500, 0x80, 64, 0}));
        seq.play("tok", null, null);
        runUntil(100);
        port.writes.clear();
        seq.seek("tok", 3000);
        // Held C4 released and the pedal reset, then the pedal put back (it is down at 3 s). C4 is not re-pressed.
        assertEquals(List.of("80 3C 00 B0 40 00", "B0 40 7F"), port.writes);
        seq.seek("tok", 6500);
        assertEquals("past the pedal-up, the chase lifts it", "B0 40 00", port.writes.get(port.writes.size() - 1));
        port.writes.clear();
        runUntil(100 + 1000);   // 6.5 s + 0.5 s → the 7 s note
        assertEquals("90 40 5A", port.writes.get(0));
    }

    @Test public void aFailedWritePausesWithReasonLink() throws Exception {
        seq.load("tok", "take", 0, 1, rows(new int[]{0, 0x90, 60, 80}, new int[]{500, 0x80, 60, 0}));
        seq.play("tok", null, null);
        port.fail = true;
        seq.step(clock.nanos);
        assertEquals(Sequencer.State.PAUSED, seq.state());
        assertEquals("link", lastFrame("seq.state").getString("reason"));
        assertEquals("link", lastFrame("seq.ended").getString("reason"));
        assertEquals(1, lastFrame("seq.ended").getJSONObject("summary").getInt("writesFailed"));
    }

    @Test public void releaseByTheOwnerStopsAndReleasesButNotByAnother() throws Exception {
        seq.load("tok", "take", 0, 1, rows(new int[]{0, 0x90, 60, 80}, new int[]{5000, 0x80, 60, 0}));
        seq.play("tok", null, null);
        runUntil(100);
        seq.release("someone-else");
        assertEquals(Sequencer.State.PLAYING, seq.state());
        seq.release("tok");
        assertEquals(Sequencer.State.IDLE, seq.state());
        assertEquals("80 3C 00", port.writes.get(port.writes.size() - 1));
        assertEquals("release", lastFrame("seq.ended").getString("reason"));
    }

    @Test public void playedNotesAreRegisteredAsEchoesToDrop() throws Exception {
        seq.load("tok", "take", 0, 1, rows(new int[]{0, 0x90, 60, 80}, new int[]{300, 0x80, 60, 0}));
        seq.play("tok", null, null);
        runUntil(400);
        long due = clock.epoch;   // the note was due at the anchor
        EchoLedger.Match m = echo.onNoteOn(60, due + 120);
        assertNotNull(m);
        assertTrue(m.drop);
        assertEquals(120, m.rttMs);
        assertTrue("the echo's note-off goes with it", echo.onNoteOff(60, due + 400));
    }

    @Test public void heartbeatFramesCarryTheAnchorWhilePlaying() throws Exception {
        seq.load("tok", "take", 0, 1, rows(new int[]{0, 0x90, 60, 80}, new int[]{3000, 0x80, 60, 0}));
        seq.play("tok", null, null);
        int before = frames.size();
        runUntil(2500);
        long heartbeats = frames.subList(before, frames.size()).stream()
                .filter(f -> "seq.state".equals(f.optString("type"))).count();
        assertEquals(2, heartbeats);
        JSONObject f = lastFrame("seq.state");
        assertTrue(f.getBoolean("playing"));
        assertEquals(2000, f.getLong("posMs"));
        assertEquals(clock.epoch + 2000, f.getLong("anchorEpochMs"));
    }

    @Test public void loadsInPartsAndRejectsBadRows() throws Exception {
        JSONObject r = seq.load("tok", "t", 0, 2, rows(new int[]{0, 0x90, 60, 80}));
        assertFalse(r.getBoolean("loaded"));
        r = seq.load("tok", "t", 1, 2, rows(new int[]{100, 0xC0, 5}, new int[]{200, 0x80, 60, 0}));
        assertTrue(r.getBoolean("loaded"));
        assertEquals(3, r.getInt("events"));
        assertEquals(200, r.getLong("durationMs"));

        assertFalse(seq.load("tok", "x", 0, 1, rows(new int[]{0, 0xF0, 1, 2})).getBoolean("ok"));
        assertFalse(seq.load("tok", "x", 1, 2, rows(new int[]{0, 0x90, 1, 2})).getBoolean("ok"));
        assertEquals("a refused load leaves the take", 3, seq.status().getInt("events"));
    }

    @Test public void aTwoByteMessageIsWrittenAsTwoBytes() throws Exception {
        seq.load("tok", "t", 0, 1, rows(new int[]{0, 0xC0, 5}));
        seq.play("tok", null, null);
        runUntil(10);
        assertEquals("C0 05", port.writes.get(0));
    }

    @Test public void playAfterTheEndStartsOver() throws Exception {
        seq.load("tok", "t", 0, 1, rows(new int[]{0, 0x90, 60, 80}, new int[]{100, 0x80, 60, 0}));
        seq.play("tok", null, null);
        runUntil(200);
        assertEquals(Sequencer.State.ENDED, seq.state());
        port.writes.clear();
        seq.play("tok", null, null);
        seq.step(clock.nanos);
        assertEquals("90 3C 50", port.writes.get(0));
    }

    // ── keep, open takes, queue, trim (2026-12-09) ─────────────────────────────

    @Test public void pauseAndStopLeaveTheKeptPitchesSounding() throws Exception {
        seq.load("tok", "demo", 0, 1, rows(new int[]{0, 0x90, 60, 80}, new int[]{0, 0x90, 64, 80}, new int[]{5000, 0x80, 60, 0}, new int[]{5000, 0x80, 64, 0}));
        seq.play("tok", null, null);
        runUntil(100);
        port.writes.clear();
        seq.pause("tok", new int[]{60});
        assertEquals(List.of("80 40 00"), port.writes);   // 64 released, 60 left to the page
        assertEquals(0, seq.heldCount());
        seq.play("tok", null, null);
        port.writes.clear();
        seq.stop("tok", new int[]{60, 64});
        assertTrue(port.writes.isEmpty());
    }

    @Test public void anOpenTakeWaitsAtItsEndAndQueuedRowsPlayOnTheSameAnchor() throws Exception {
        JSONObject loaded = seq.load("tok", "bars", 0, 1, rows(new int[]{0, 0x90, 60, 80}, new int[]{400, 0x80, 60, 0}), true);
        assertTrue(loaded.getBoolean("open"));
        seq.play("tok", null, null);
        runUntil(1000);
        assertEquals(Sequencer.State.PLAYING, seq.state());        // past its last row, still playing
        JSONObject q = seq.queue("tok", "bars", rows(new int[]{1500, 0x90, 62, 70}, new int[]{1900, 0x80, 62, 0}), false);
        assertEquals(0, q.getInt("late"));
        runUntil(3000);
        assertEquals(List.of(0L, 400L, 1500L, 1900L), port.at);   // the queued bar landed on the original anchor
        assertEquals(Sequencer.State.PLAYING, seq.state());
    }

    @Test public void queuedRowsAlreadyDueFireAtOnceAndAreCountedLate() throws Exception {
        seq.load("tok", "bars", 0, 1, rows(new int[]{0, 0x90, 60, 80}), true);
        seq.play("tok", null, null);
        runUntil(1000);
        JSONObject q = seq.queue("tok", "bars", rows(new int[]{800, 0x80, 60, 0}, new int[]{1200, 0x90, 62, 70}), false);
        assertEquals(1, q.getInt("late"));
        seq.step(clock.nanos);
        assertEquals("80 3C 00", port.writes.get(port.writes.size() - 1));
    }

    @Test public void queueRefusesAnotherTakeAndBadRows() throws Exception {
        seq.load("tok", "bars", 0, 1, rows(new int[]{0, 0x90, 60, 80}), true);
        assertFalse(seq.queue("tok", "other", rows(new int[]{10, 0x90, 60, 80}), false).getBoolean("ok"));
        assertFalse(seq.queue("tok", "bars", rows(new int[]{10, 0x10, 60, 80}), false).getBoolean("ok"));
    }

    @Test public void endingAnOpenTakeLetsItFinishAfterItsLastRow() throws Exception {
        seq.load("tok", "bars", 0, 1, rows(new int[]{0, 0x90, 60, 80}), true);
        seq.play("tok", null, null);
        seq.queue("tok", "bars", rows(new int[]{300, 0x80, 60, 0}), true);
        runUntil(1000);
        assertEquals(Sequencer.State.ENDED, seq.state());
        assertEquals("end", lastFrame("seq.ended").getString("reason"));
    }

    @Test public void trimDropsWhatHasNotFiredAndClosesWhatWouldHaveSounded() throws Exception {
        seq.load("tok", "bars", 0, 1, rows(
                new int[]{0, 0xB0, 64, 127},           // pedal down
                new int[]{0, 0x90, 60, 80},
                new int[]{900, 0x90, 64, 80},          // starts before the cut, its off is after
                new int[]{1500, 0x80, 60, 0},
                new int[]{1500, 0x80, 64, 0},
                new int[]{1500, 0xB0, 64, 0},
                new int[]{1600, 0x90, 67, 80}), true);
        seq.play("tok", null, null);
        runUntil(500);
        JSONObject t = seq.trim("tok", 1000);
        assertEquals(4, t.getInt("removed"));
        assertEquals(3, t.getInt("closed"));                 // 60, 64 and the pedal
        seq.queue("tok", "bars", rows(new int[]{1000, 0x90, 72, 90}), false);
        port.writes.clear(); port.at.clear();
        runUntil(2000);
        assertEquals(List.of("90 40 50", "80 3C 00 80 40 00 B0 40 00 90 48 5A"), port.writes);
        assertEquals(List.of(900L, 1000L), port.at);
    }

    @Test public void statusNamesTheFeaturesThePageMayUse() throws Exception {
        JSONArray f = seq.status().getJSONArray("features");
        List<String> names = new ArrayList<>();
        for (int i = 0; i < f.length(); i++) names.add(f.getString(i));
        assertEquals(List.of("keep", "open", "queue", "trim"), names);
    }

    @Test public void aClosedTakeStillEndsAndClampsAsBefore() throws Exception {
        seq.load("tok", "take", 0, 1, rows(new int[]{0, 0x90, 60, 80}, new int[]{200, 0x80, 60, 0}));
        seq.play("tok", null, null);
        runUntil(1000);
        assertEquals(Sequencer.State.ENDED, seq.state());
        assertEquals(200, seq.status().getInt("posMs"));
    }

    @Test public void anEmptyOpenTakePlaysAndTakesItsRowsAsTheyAreQueued() throws Exception {
        assertTrue(seq.load("tok", "live", 0, 1, new JSONArray(), true).getBoolean("ok"));
        assertTrue(seq.play("tok", 0.0, null).getBoolean("ok"));
        runUntil(200);
        seq.queue("tok", "live", rows(new int[]{320, 0x99, 37, 100}, new int[]{380, 0x89, 37, 0}), false);
        runUntil(1000);
        assertEquals(List.of(320L, 380L), port.at);
        assertEquals(Sequencer.State.PLAYING, seq.state());
        seq.stop("tok");
        assertEquals(Sequencer.State.IDLE, seq.state());
    }
}
