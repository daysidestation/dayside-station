package dev.daysidestation.dayside.cap.mediaservice.shell;

import static org.junit.Assert.*;

import org.junit.Test;

/** The queue snackbar on Now playing: Undo only for a tap, and only when something was lost. */
public class QueueNoticeTest {
    /** Phone 385: the queue's line is the one Notice; Now playing keeps its controls clear as its anchor. */
    @Test public void theQueueLineIsTheOneNotice() throws Exception {
        String src = new String(java.nio.file.Files.readAllBytes(java.nio.file.Paths.get(
                "src/main/java/dev/daysidestation/dayside/cap/mediaservice/shell/QueueSnackbar.java")), java.nio.charset.StandardCharsets.UTF_8);
        assertTrue(src.contains("Notice.show(activity"));
        String np = new String(java.nio.file.Files.readAllBytes(java.nio.file.Paths.get(
                "src/main/java/dev/daysidestation/dayside/cap/mediaservice/shell/NowPlayingActivity.java")), java.nio.charset.StandardCharsets.UTF_8);
        assertTrue(np.contains("implements dev.daysidestation.dayside.shellkit.Notice.Anchor"));
        assertTrue(np.contains("@Override public int noticeClearance()"));
    }

    @Test public void replacingTheItemHandedToAScreenLosesNothing() {
        Object handed = new Object();
        assertTrue(QueueVerbs.replacesHandedOff(handed, handed, false));
        assertFalse("it plays here again", QueueVerbs.replacesHandedOff(handed, handed, true));
        assertFalse("another item", QueueVerbs.replacesHandedOff(new Object(), handed, false));
        assertFalse(QueueVerbs.replacesHandedOff(null, null, false));
    }
}
