package dev.daylightstation.daylight.cap.webviewhost;

import static org.junit.Assert.*;

import org.json.JSONObject;
import org.junit.Test;

public class KioskLifecycleLogTest {
    @Test public void destroyedEventCarriesCauseFields() throws Exception {
        KioskLifecycleLog.Facts f = new KioskLifecycleLog.Facts();
        f.finishing = false;
        f.changingConfig = false;
        f.frontPackage = null;
        f.screenOn = false;
        f.keyguardLocked = true;
        f.ramFreeMb = 1216L;
        f.uptimeSec = 10292L;
        JSONObject o = KioskLifecycleLog.event("destroyed", f);
        assertEquals("destroyed", o.getString("event"));
        assertFalse(o.getBoolean("finishing"));
        assertFalse(o.getBoolean("changingConfig"));
        assertTrue("an unknown front package is kept as null, not dropped", o.has("frontPackage"));
        assertTrue(o.isNull("frontPackage"));
        assertFalse(o.getBoolean("screenOn"));
        assertTrue(o.getBoolean("keyguardLocked"));
        assertEquals(1216L, o.getLong("ramFreeMb"));
        assertEquals(10292L, o.getLong("uptimeSec"));
        assertEquals("a destroyed kiosk is a warning", "warn", KioskLifecycleLog.level("destroyed"));
    }

    @Test public void unknownFactsAreJsonNull() throws Exception {
        JSONObject o = KioskLifecycleLog.event("destroyed", new KioskLifecycleLog.Facts());
        for (String key : new String[] { "finishing", "changingConfig", "frontPackage", "screenOn", "keyguardLocked", "ramFreeMb", "uptimeSec" }) {
            assertTrue("missing " + key, o.has(key));
            assertTrue(key + " should be null", o.isNull(key));
        }
        assertFalse("trim fields only on a trim", o.has("trimLevel"));
    }

    @Test public void trimEventNamesLevel() throws Exception {
        KioskLifecycleLog.Facts f = new KioskLifecycleLog.Facts();
        f.trimLevel = 15;
        JSONObject o = KioskLifecycleLog.event("trim", f);
        assertEquals(15, o.getInt("trimLevel"));
        assertEquals("RUNNING_CRITICAL", o.getString("trimName"));
        assertEquals("info", KioskLifecycleLog.level("trim"));
    }

    @Test public void onlyTrimsThatSayMemoryIsShortAreLogged() {
        assertFalse("RUNNING_MODERATE is routine", KioskLifecycleLog.worthLogging(5));
        assertTrue(KioskLifecycleLog.worthLogging(10));
        assertTrue(KioskLifecycleLog.worthLogging(15));
        assertFalse("UI_HIDDEN comes with every hide, which is logged on its own", KioskLifecycleLog.worthLogging(20));
        assertTrue(KioskLifecycleLog.worthLogging(40));
        assertTrue(KioskLifecycleLog.worthLogging(80));
        assertEquals("COMPLETE", KioskLifecycleLog.trimName(80));
        assertEquals("level 33", KioskLifecycleLog.trimName(33));
    }

    @Test public void aDetachWithoutADestroyNamesItsCause() throws Exception {
        KioskLifecycleLog.Facts f = new KioskLifecycleLog.Facts();
        f.cause = "replaced-or-fault";
        JSONObject o = KioskLifecycleLog.event("detached", f);
        assertEquals("replaced-or-fault", o.getString("cause"));
        assertEquals("a payload swap does this every time", "info", KioskLifecycleLog.level("detached"));
    }
}
