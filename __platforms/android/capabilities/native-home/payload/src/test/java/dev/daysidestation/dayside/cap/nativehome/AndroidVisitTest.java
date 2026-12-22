package dev.daysidestation.dayside.cap.nativehome;

import static org.junit.Assert.*;
import org.junit.Test;

public class AndroidVisitTest {
    @Test public void cannotExtend() {
        AndroidVisit v = new AndroidVisit();
        assertTrue(v.begin(100L));
        assertFalse(v.begin(200L));
        assertTrue(v.active(300099L));
        assertFalse(v.active(300100L));
        assertFalse(new AndroidVisit().active(200L));
    }
}
