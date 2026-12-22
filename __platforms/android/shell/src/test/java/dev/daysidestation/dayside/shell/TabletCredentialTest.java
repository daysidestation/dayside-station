package dev.daysidestation.dayside.shell;

import org.junit.Test;
import static org.junit.Assert.*;

public class TabletCredentialTest {
    @Test public void onlyPinnedKioskOriginAndFleetIdentity() {
        String pin = "https://example.org";
        assertNull(TabletCredential.key("", pin, "tab"));
        assertNull(TabletCredential.key("http://example.org","http://example.org","tab"));
        assertNull(TabletCredential.key(pin, pin + ".evil","tab"));
        assertNotNull(TabletCredential.key(pin, pin,"tab"));
        assertNotEquals(TabletCredential.key(pin,pin,"tab"), TabletCredential.key(pin,pin,"tab-emulator"));
    }
}
