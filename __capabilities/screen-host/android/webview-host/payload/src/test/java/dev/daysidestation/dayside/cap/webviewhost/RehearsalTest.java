package dev.daysidestation.dayside.cap.webviewhost;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertThrows;
import static org.junit.Assert.assertTrue;

import org.json.JSONObject;
import org.junit.Test;

public class RehearsalTest {
    private static final String PAGE = "https://dayside.test/piano", API = "https://dayside.test/api/v1/";
    private final Rehearsal rules = new Rehearsal();

    private void showing(JSONObject answers) {
        rules.begin(PAGE, answers, 1_000);
        rules.pageAsked();
    }

    @Test public void stopsWhatWouldChangeSomethingAndSaysWhat() throws Exception {
        showing(new JSONObject());
        assertFalse(rules.stops("GET", API + "a"));
        assertTrue(rules.stops("POST", API + "a?x=1"));
        assertTrue(rules.stops("DELETE", API + "b"));
        assertEquals("[\"POST /api/v1/a\",\"DELETE /api/v1/b\"]", rules.told().getJSONArray("stopped").toString().replace("\\/", "/"));
    }

    @Test public void thePageBeforeItAndThePageAfterItAreReal() {
        rules.begin(PAGE, new JSONObject(), 1_000);
        assertFalse("the page that is leaving may still save", rules.stops("POST", API + "a"));
        rules.pageAsked();
        rules.ending();
        assertTrue("the rehearsed page on its way out may not", rules.stops("POST", API + "a"));
        assertTrue(rules.refuses("reboot"));
        rules.pageAsked();
        assertFalse(rules.stops("POST", API + "a"));
        assertFalse(rules.refuses("reboot"));
    }

    @Test public void aSecondOneLeavesNoGap() {
        showing(new JSONObject());
        rules.begin(PAGE + "/games", new JSONObject(), 2_000);
        assertTrue(rules.stops("POST", API + "a"));
        rules.ending();
        rules.begin(PAGE, new JSONObject(), 3_000);
        assertTrue(rules.stops("POST", API + "a"));
    }

    @Test public void answersInThePlaceOfTheStation() throws Exception {
        showing(new JSONObject("{\"/api/v1/a\":{\"n\":1},\"/api/v1/a?x=1\":[2],\"/api/v1/c\":\"word\"}"));
        assertEquals("[2]", rules.answer(API + "a?x=1"));
        assertEquals("{\"n\":1}", rules.answer(API + "a?x=2"));
        assertEquals("\"word\"", rules.answer(API + "c"));
        assertNull(rules.answer(API + "b"));
        assertThrows(IllegalArgumentException.class, () -> rules.begin(PAGE, new JSONObject("{\"/piano\":1}"), 1_000));
    }

    @Test public void aPageMayOnlyReadWhatTheAppKnows() {
        showing(new JSONObject());
        for (String read : new String[] { "capabilities", "volume", "pianoStatus", "portalVolumeRead" }) assertFalse(read, rules.refuses(read));
        for (String acts : new String[] { "launch", "screen", "reboot", "restartApp", "pianoSend", "pianoSeq", "pinMedia", "somethingNew" }) assertTrue(acts, rules.refuses(acts));
    }

    @Test public void itIsOverByItselfAndKeptByUse() {
        showing(new JSONObject());
        assertFalse(rules.over(1_000 + Rehearsal.MOST_MS - 1));
        rules.used(100_000);
        assertFalse(rules.over(1_000 + Rehearsal.MOST_MS));
        assertTrue(rules.over(100_000 + Rehearsal.MOST_MS));
    }

    @Test public void aPersonEndsItAndHasTheDeviceForFiveMinutes() {
        assertFalse("there was none to end", rules.person(500));
        assertEquals("child_active", rules.refusal(1_000));
        assertNull(rules.refusal(500 + Rehearsal.THEIRS_MS));
        showing(new JSONObject());
        assertTrue(rules.person(400_000));
    }
}
