package dev.daysidestation.dayside.shell;

import static org.junit.Assert.assertEquals;
import org.junit.Test;
import java.util.function.Supplier;
import dev.daysidestation.dayside.api.ShellComponents;

public class ResumedWindowTest {
    @Test public void alreadyResumedWindowSurvivesColdPayloadAttachmentAndLatePause() {
        ResumedWindow tracker = new ResumedWindow();
        Object first = new Object();
        String next = "second";
        tracker.resume(first);
        Supplier<?> attached = (Supplier<?>) ShellComponents.get("resumed-window");
        assertEquals(Object.class.getName(),attached.get());
        tracker.resume(next);
        tracker.pause(first);
        assertEquals(String.class.getName(),attached.get());
        tracker.pause(next);
        assertEquals("",attached.get());
    }
}
