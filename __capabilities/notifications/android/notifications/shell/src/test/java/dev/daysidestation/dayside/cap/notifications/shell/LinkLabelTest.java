package dev.daysidestation.dayside.cap.notifications.shell;

import static org.junit.Assert.*;

import org.junit.Test;

public class LinkLabelTest {
    @Test public void anActionIsNamedByItsId() {
        assertEquals("Lights off", LinkLabel.of("dayside://action/lights-off"));
        assertEquals("your shortcut", LinkLabel.of("dayside://action/"));
    }

    @Test public void capturesAndPagesSayWhatTheyAre() {
        assertEquals("voice memo", LinkLabel.of("dayside://input/voice?x=1"));
        assertEquals("photo", LinkLabel.of("dayside://input/photo"));
        assertEquals("opening Feed", LinkLabel.of("dayside://bookmark/feed"));
        assertEquals("starting your music", LinkLabel.of("dayside://media/play?id=c:1"));
        assertEquals("opening the link", LinkLabel.of("https://example.org/x"));
    }

    /** A shortcut's key rides in the fragment: it is never part of the words on the card. */
    @Test public void theKeyInTheFragmentIsNeverShown() {
        assertEquals("Journal note", LinkLabel.of("dayside://action/journal-note#k=0123abcd"));
        assertEquals("your shortcut", LinkLabel.of("dayside://action/#k=0123abcd"));
        assertEquals("text note", LinkLabel.of("dayside://input/text#k=0123abcd"));
        assertFalse(LinkLabel.of("dayside://bookmark/feed?x=1#k=0123abcd").contains("0123abcd"));
    }

    @Test public void anythingElseIsYourTap() {
        assertEquals("your tap", LinkLabel.of("dayside://"));
        assertEquals("your tap", LinkLabel.of(null));
        assertEquals("your tap", LinkLabel.of("mailto:x"));
    }

    @Test public void longNamesAreCut() {
        assertTrue(LinkLabel.of("dayside://action/" + "a".repeat(80)).length() <= 40);
    }

    @Test public void aSettingsLinkIsThisDevice() {
        assertEquals("This device", LinkLabel.of("dayside://settings/permission/nfc"));
        assertEquals("This device", LinkLabel.of("dayside://settings"));
    }
}
