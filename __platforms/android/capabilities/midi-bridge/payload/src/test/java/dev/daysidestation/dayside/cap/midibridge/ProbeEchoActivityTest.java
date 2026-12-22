package dev.daysidestation.dayside.cap.midibridge;

import static org.junit.Assert.*;

import android.media.midi.MidiReceiver;

import dev.daysidestation.dayside.core.CoreRuntime;
import dev.daysidestation.dayside.core.testing.TestCore;

import org.junit.Before;
import org.junit.Rule;
import org.junit.Test;
import org.junit.rules.TemporaryFolder;

/**
 * The doctor's "MIDI since the last check" is what the backend reads as someone playing.
 * Its own echo probe comes back on the same read port, after the check has read the count,
 * so every idle check used to report the previous probe's echo (6 bytes) as traffic. Here a
 * real link counts the bytes and the real DoctorEnv hands them to the doctor.
 */
public class ProbeEchoActivityTest {
    @Rule public TemporaryFolder tmp = new TemporaryFolder();

    private final PianoDoctorTest.FakeEnv env = new PianoDoctorTest.FakeEnv();
    private final PianoDoctorTest.Lines lines = new PianoDoctorTest.Lines();
    private final PianoDoctor doctor = new PianoDoctor(env, lines);
    private MidiLink link;
    private MidiReceiver receiver;

    @Before public void setUp() throws Exception {
        CoreRuntime core = TestCore.create(tmp.newFolder());
        link = MidiLink.forTest(new MidiConfig(core.settings()), core.notes(), core.socket());
        receiver = link.receiverForTest();
        DoctorEnv real = new DoctorEnv(null, null, null, () -> link);
        env.bytesFrom = real::bytesIn;
        env.allBytesFrom = real::allBytesIn;
        // The piano echoes the probe on channel 1: note-on then its note-off, 6 bytes.
        env.echoLands = () -> midi(0x90, Loopback.PROBE_NOTE, Loopback.PROBE_VELOCITY, 0x80, Loopback.PROBE_NOTE, 0);
    }

    private void midi(int... bytes) {
        byte[] b = new byte[bytes.length];
        for (int i = 0; i < bytes.length; i++) b[i] = (byte) bytes[i];
        try { receiver.onSend(b, 0, b.length, System.nanoTime()); } catch (Exception e) { throw new AssertionError(e); }
    }

    private DoctorCheck minuteLater() {
        env.now += PianoDoctor.INTERVAL_MS;
        doctor.tick();
        return doctor.latest();
    }

    @Test public void anIdleRoomWithTheProbeEchoReadsIdle() {
        doctor.tick();
        long raw = link.midiInBytes();
        for (int i = 0; i < 3; i++) {
            DoctorCheck c = minuteLater();
            assertEquals("ok", c.verdict);
            assertEquals("the doctor's own echo is not someone playing (check " + i + ")", 0, c.bytesInSinceLast);
        }
        assertEquals("the echoes did reach the read port", raw + 18, link.midiInBytes());
    }

    @Test public void realNotesReadBusyAndAreNeverMasked() {
        doctor.tick();
        midi(0x90, 60, 80, 0x80, 60, 0);   // a key, pressed and let go
        assertEquals(6, minuteLater().bytesInSinceLast);
        // Running status: a real note-on, then the echo's note-on riding the same status.
        midi(0x90, 62, 70, Loopback.PROBE_NOTE, Loopback.PROBE_VELOCITY);
        midi(62, 0);
        assertEquals("the real note's 5 bytes count, the echo's 2 do not", 5, minuteLater().bytesInSinceLast);
    }

    @Test public void anEchoSplitAcrossChunksUnderRunningStatusIsStillTheProbe() {
        env.echoLands = () -> { midi(0x90, Loopback.PROBE_NOTE, Loopback.PROBE_VELOCITY); midi(Loopback.PROBE_NOTE, 0); };
        doctor.tick();
        assertEquals(0, minuteLater().bytesInSinceLast);
    }

    @Test public void aSilentPianoIsNotHiddenByThePreviousProbesEcho() {
        env.usbIn = 0; env.usbOut = 100;
        env.autoFix = false;
        doctor.tick();                      // echoes: the piano answers
        env.silentPiano = true;             // now it takes the probe and sends nothing back
        DoctorCheck c = minuteLater();
        assertEquals("piano-silent", c.rawVerdict);
    }

    @Test public void anEchoAfterARepairStillClosesTheIncidentWithinSeconds() throws Exception {
        // A healed link in an empty room: nobody presses a key, but a probe's echo comes back
        // (the backend's own /loopback after its repair). That is the piano answering.
        env.autoFix = false;
        env.echo = DoctorCheck.ECHO_TIMEOUT;   // the link is one-way: probes are lost
        env.now += doctor.tick();              // a suspicion
        doctor.tick();                         // confirmed
        assertNotNull("ble-zombie confirmed", doctor.incident());
        long next = doctor.tick();             // the evidence poll: nothing new yet
        assertEquals(PianoDoctor.FAST_MS, next);
        env.now += next;
        env.echo = DoctorCheck.ECHO_OK;        // the repair worked
        midi(0x90, Loopback.PROBE_NOTE, Loopback.PROBE_VELOCITY, 0x80, Loopback.PROBE_NOTE, 0);
        doctor.tick();
        assertNull("closed on the echo, not on the next minute", doctor.incident());
        assertEquals("evidence", lines.last("piano.doctor.check").getString("source"));
        assertEquals("the echo is still not someone playing", 0, doctor.latest().bytesInSinceLast);
    }
}
