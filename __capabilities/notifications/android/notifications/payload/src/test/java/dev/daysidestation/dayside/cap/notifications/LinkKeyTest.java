package dev.daysidestation.dayside.cap.notifications;

import static org.junit.Assert.*;

import org.junit.Rule;
import org.junit.Test;
import org.junit.rules.TemporaryFolder;

import java.io.File;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;

public class LinkKeyTest {
    @Rule public TemporaryFolder tmp = new TemporaryFolder();

    @Test public void createsAKeyOnceAndKeepsIt() throws Exception {
        File f = new File(tmp.newFolder(), "state/link-key");
        String first = LinkKey.loadOrCreate(f);
        assertEquals(32, first.length());
        assertTrue(first.matches("[0-9a-f]{32}"));
        assertEquals(first, LinkKey.loadOrCreate(f));
    }

    @Test public void replacesAKeyThatIsTooShortToTrust() throws Exception {
        File f = new File(tmp.newFolder(), "link-key");
        Files.write(f.toPath(), "abc".getBytes(StandardCharsets.UTF_8));
        assertEquals(32, LinkKey.loadOrCreate(f).length());
    }

    @Test public void twoInstallsDoNotShareAKey() throws Exception {
        assertNotEquals(LinkKey.loadOrCreate(new File(tmp.newFolder(), "a")), LinkKey.loadOrCreate(new File(tmp.newFolder(), "b")));
    }

    @Test public void aKeyThatCannotBeStoredStillWorksForThisRun() throws Exception {
        File notADirectory = tmp.newFile("occupied");
        String key = LinkKey.loadOrCreate(new File(notADirectory, "link-key"));
        assertTrue(key.matches("[0-9a-f]{32}"));
    }

    @Test public void rotatingMakesANewKeyAndRemembersTheOneBefore() throws Exception {
        File f = new File(tmp.newFolder(), "state/link-key");
        String first = LinkKey.loadOrCreate(f);
        LinkKey.Rotation r = LinkKey.rotate(f, 1_000);
        assertEquals(first, r.previous);
        assertTrue(r.current.matches("[0-9a-f]{32}"));
        assertNotEquals(first, r.current);
        assertEquals("the new key is the stored one", r.current, LinkKey.loadOrCreate(f));
        assertEquals("", LinkKey.rotate(new File(tmp.newFolder(), "fresh"), 1_000).previous);
    }

    @Test public void theKeyBeforeAndTheReplacementTimeSurviveARestart() throws Exception {
        File f = new File(tmp.newFolder(), "state/link-key");
        String first = LinkKey.load(f, 1_000).current;
        LinkKey.Rotation r = LinkKey.rotate(f, 50_000);
        LinkKey.Rotation read = LinkKey.load(f, 60_000);
        assertEquals(r.current, read.current);
        assertEquals(first, read.previous);
        assertEquals(50_000, read.rotatedAtMs);
        assertTrue(read.previousHonoured(50_000 + LinkKey.PREVIOUS_KEY_MS - 1));
        assertFalse(read.previousHonoured(50_000 + LinkKey.PREVIOUS_KEY_MS));
    }

    @Test public void aStartNeverReplacesTheKey() throws Exception {
        File f = new File(tmp.newFolder(), "state/link-key");
        LinkKey.Rotation made = LinkKey.atStart(f, 1_000);
        assertEquals("", made.previous);
        long year = 365L * 24 * 60 * 60 * 1000;
        assertEquals("a year on", made.current, LinkKey.atStart(f, 1_000 + year).current);
        assertEquals("with the clock set back", made.current, LinkKey.atStart(f, 0).current);
    }

    @Test public void aKeyFromABuildWithoutStateIsDatedByItsFile() throws Exception {
        File f = new File(tmp.newFolder(), "link-key");
        Files.write(f.toPath(), "0123456789abcdef0123456789abcdef".getBytes(StandardCharsets.UTF_8));
        assertTrue(f.setLastModified(2_000_000L));
        LinkKey.Rotation read = LinkKey.load(f, 2_500_000L);
        assertEquals("0123456789abcdef0123456789abcdef", read.current);
        assertEquals("", read.previous);
        assertEquals(2_000_000L, read.rotatedAtMs);
        assertFalse(read.previousHonoured(2_500_000L));
    }

    @Test public void aKeyIsNeverItsOwnPrevious() {
        LinkKey.Rotation same = new LinkKey.Rotation("a".repeat(32), "a".repeat(32), 0);
        assertFalse(same.previousHonoured(1));
    }
}
