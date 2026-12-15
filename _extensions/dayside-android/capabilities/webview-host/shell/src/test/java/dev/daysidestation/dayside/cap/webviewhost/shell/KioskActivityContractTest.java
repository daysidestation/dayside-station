package dev.daysidestation.dayside.cap.webviewhost.shell;

import static org.junit.Assert.*;

import dev.daysidestation.dayside.api.KioskHost;

import org.junit.Test;

public class KioskActivityContractTest {
    @Test public void theClassNameThePayloadAndLockdownUseIsThisClass() {
        assertEquals("dev.daysidestation.dayside.cap.webviewhost.shell.KioskActivity", KioskActivity.class.getName());
    }

    @Test public void itIsAKioskHostPublishedUnderTheContractName() {
        assertTrue(KioskHost.class.isAssignableFrom(KioskActivity.class));
        assertEquals("kiosk-activity", KioskHost.COMPONENT);
    }
}
