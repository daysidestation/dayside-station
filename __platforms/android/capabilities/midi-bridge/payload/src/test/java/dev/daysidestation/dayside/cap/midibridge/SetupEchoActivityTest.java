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
 * Every page load sends the piano its instrument setup (local control, bank select,
 * voice, reverb, chorus, volume), and the piano echoes some of it back. Those echoes
 * landed in the doctor's "MIDI since the last check", so for about one check after each
 * reload an empty room read 3 to 6 bytes of activity. Here a real link counts the bytes,
 * the real DoctorEnv hands them to the doctor, and the setup is written to the link the
 * way the port writes it.
 */
public class SetupEchoActivityTest {
    @Rule public TemporaryFolder tmp = new TemporaryFolder();

    private final PianoDoctorTest.FakeEnv env = new PianoDoctorTest.FakeEnv();
    private final PianoDoctorTest.Lines lines = new PianoDoctorTest.Lines();
    private final PianoDoctor doctor = new PianoDoctor(env, lines);
    private MidiLink link;
    private MidiReceiver receiver;

    /** The page's setup on load, as the log store shows it going out (2026-12-15). */
    private static final int[][] SETUP = {
        { 0xB0, 0x7A, 0x7F },   // local control on
        { 0xB0, 0x00, 0x01 },   // bank MSB
        { 0xB0, 0x20, 0x00 },   // bank LSB
        { 0xC0, 0x00 },         // voice
        { 0xB0, 0x5B, 0x40 },   // reverb
        { 0xB0, 0x5D, 0x00 },   // chorus
        { 0xB0, 0x07, 0x7F },   // volume
    };

    @Before public void setUp() throws Exception {
        CoreRuntime core = TestCore.create(tmp.newFolder());
        link = MidiLink.forTest(new MidiConfig(core.settings()), core.notes(), core.socket());
        receiver = link.receiverForTest();
        // The link's clock is the doctor's: a minute between checks is a minute for the ledger too.
        link.clockForTest(() -> env.now);
        DoctorEnv real = new DoctorEnv(null, null, null, () -> link);
        env.bytesFrom = real::bytesIn;
        env.allBytesFrom = real::allBytesIn;
        // The probe echoes too; that half was settled by ProbeEchoActivityTest.
        env.echoLands = () -> midi(0x90, Loopback.PROBE_NOTE, Loopback.PROBE_VELOCITY, 0x80, Loopback.PROBE_NOTE, 0);
    }

    private static byte[] bytes(int... b) {
        byte[] out = new byte[b.length];
        for (int i = 0; i < b.length; i++) out[i] = (byte) b[i];
        return out;
    }

    private void midi(int... b) {
        byte[] d = bytes(b);
        try { receiver.onSend(d, 0, d.length, System.nanoTime()); } catch (Exception e) { throw new AssertionError(e); }
    }

    /** What reached the piano: the write path's own port send. */
    private final java.util.List<byte[]> wire = new java.util.ArrayList<>();

    private void write(byte[] b) { assertTrue(link.writeForTest(wire::add, b)); }

    private void pageSendsSetup() { for (int[] m : SETUP) write(bytes(m)); }

    private DoctorCheck minuteLater() {
        env.now += PianoDoctor.INTERVAL_MS;
        doctor.tick();
        return doctor.latest();
    }

    @Test public void theSetupEchoAfterAReloadReadsIdle() {
        doctor.tick();
        pageSendsSetup();
        // The piano echoes part of it: volume with its status, then the voice.
        midi(0xB0, 0x07, 0x7F);
        midi(0xC0, 0x00);
        DoctorCheck c = minuteLater();
        assertEquals("ok", c.verdict);
        assertEquals("the page's own setup coming back is not someone playing", 0, c.bytesInSinceLast);
        assertEquals("the next check reads idle too", 0, minuteLater().bytesInSinceLast);
        assertEquals("the setup did go out on the wire", SETUP.length, wire.size());
    }

    @Test public void aSetupEchoUnderRunningStatusSplitAcrossChunksReadsIdle() {
        doctor.tick();
        pageSendsSetup();
        midi(0xB0, 0x5B, 0x40, 0x5D, 0x00);   // reverb, then chorus on running status
        midi(0x07, 0x7F);                     // volume in the next chunk, still on running status
        assertEquals(0, minuteLater().bytesInSinceLast);
    }

    /**
     * Seen on the tablet 2026-12-16: the last message of a setup burst sat in the link and
     * came back 15 s later, flushed out just ahead of the next probe's echo. A late echo is
     * still the echo.
     */
    @Test public void aSetupTailFlushedOutByTheNextProbeReadsIdle() {
        doctor.tick();
        pageSendsSetup();
        midi(0xB0, 0x7A, 0x7F);
        midi(0xC0, 0x00);
        Runnable probeEcho = env.echoLands;
        env.echoLands = () -> {
            midi(0xB0, 0x5D, 0x00);   // the stale tail, pushed out a minute after it was written
            probeEcho.run();
        };
        assertEquals(0, minuteLater().bytesInSinceLast);
        env.echoLands = probeEcho;
        assertEquals("the tail landed after that check read the count: the next one reads idle",
                0, minuteLater().bytesInSinceLast);
    }

    @Test public void theSameControlLongAfterTheSetupCounts() {
        doctor.tick();
        write(bytes(0xB0, 0x5D, 0x00));
        env.now += ControlEchoLedger.WINDOW_MS + 1;
        midi(0xB0, 0x5D, 0x00);   // no echo is that late: a person
        assertEquals(3, minuteLater().bytesInSinceLast);
    }

    @Test public void aPedalPressedRightAfterTheSetupStillReadsBusy() {
        doctor.tick();
        pageSendsSetup();
        // The echo and a child's pedal down and up, sharing chunks and running status.
        midi(0xB0, 0x07, 0x7F, 0x40, 0x7F);
        midi(0x40, 0x00);
        assertEquals("the pedal's 4 bytes count, the echo's 3 do not", 4, minuteLater().bytesInSinceLast);
    }

    @Test public void aSoundChangedAtThePanelStillReadsBusy() {
        doctor.tick();
        pageSendsSetup();
        midi(0xC0, 0x00);         // the echo of the page's voice
        midi(0xC0, 0x05);         // a child picks another sound
        midi(0xB0, 0x07, 0x50);   // and turns the volume: not the value the page sent
        assertEquals(5, minuteLater().bytesInSinceLast);
    }

    @Test public void eachSendExcusesOneEchoOnly() {
        doctor.tick();
        write(bytes(0xB0, 0x07, 0x7F));
        midi(0xB0, 0x07, 0x7F);   // the echo
        midi(0xB0, 0x07, 0x7F);   // the same message again: the page sent it once
        assertEquals(3, minuteLater().bytesInSinceLast);
    }

    @Test public void aControlThePageNeverSentAlwaysCounts() {
        doctor.tick();
        midi(0xB0, 0x07, 0x7F);
        midi(0xC0, 0x00);
        assertEquals(5, minuteLater().bytesInSinceLast);
    }

    @Test public void theEchoStillCountsAsThePianoAnswering() {
        doctor.tick();
        long all = link.midiInBytes();
        pageSendsSetup();
        midi(0xB0, 0x07, 0x7F);
        assertEquals("every byte still reaches the evidence count", all + 3, link.midiInBytes());
    }
}
