package dev.daysidestation.dayside.cap.notifications.shell;

import static org.junit.Assert.*;

import org.junit.Test;

public class PrivacyWordsTest {
    @Test public void theStatementNamesTheHomeServersHost() {
        String others = "Where something reaches anyone else, its row says who: Google for positions and call routing, OpenAI for memos.";
        assertEquals("Dayside is self-hosted. What this phone sends goes to your home server (home.example), never to Dayside. "
                + others, PrivacyWords.statement("https://home.example:3111"));
        assertEquals("Dayside is self-hosted. What this phone sends goes to your home server, never to Dayside. "
                + others, PrivacyWords.statement(""));
        assertEquals("home.example", PrivacyWords.host("http://home.example"));
        assertEquals("", PrivacyWords.host("not a url"));
    }

    @Test public void aGrantAskedOnUseIsNotAFault() {
        assertEquals("Asked when used", PrivacyWords.status(false, true, false, true));
        assertEquals("Allowed", PrivacyWords.status(false, true, true, true));
        assertEquals("Off", PrivacyWords.status(true, false, false, true));
    }

    @Test public void anEntryIsOffAllowedOrNotAllowed() {
        assertEquals("Off", PrivacyWords.status(true, false, true));
        assertEquals("Allowed", PrivacyWords.status(true, true, true));
        assertEquals("Allowed", PrivacyWords.status(false, true, true));
        assertEquals("Not allowed", PrivacyWords.status(false, true, false));
        assertEquals("a feature without a switch is never off", "Not allowed", PrivacyWords.status(false, false, false));
    }

    @Test public void locationInPlainWords() {
        assertEquals("Home isn't taking location from this phone yet. The household's setup has to allow it.",
                PrivacyWords.location("refused", "not_allowed"));
        assertEquals("Home didn't accept this phone's sign-in. Location is kept on the phone until it does.",
                PrivacyWords.location("refused", "device_token"));
        assertEquals("Home turned location from this phone down. Location is kept on the phone.",
                PrivacyWords.location("refused", ""));
        assertEquals("Sending to your home server", PrivacyWords.location("sending", ""));
        assertEquals("Off", PrivacyWords.location("off", ""));
        assertEquals("Not recording. Location has to be allowed all the time.", PrivacyWords.location("stopped", ""));
        assertEquals("Not known yet", PrivacyWords.location("", ""));
    }

    @Test public void keysInPlainWords() {
        assertEquals("Device key", PrivacyWords.keyPurpose("device"));
        assertEquals("Fingerprint key", PrivacyWords.keyPurpose("biometric"));
        assertEquals("Key", PrivacyWords.keyPurpose("other"));
        assertEquals("Waiting to be confirmed on the home server.", PrivacyWords.keyStatus("pending"));
        assertEquals("Confirmed.", PrivacyWords.keyStatus("active"));
        assertEquals("Turned off on the home server. The phone asks for a new one.", PrivacyWords.keyStatus("revoked"));
        assertEquals("The home server turned this key down.", PrivacyWords.keyStatus("refused"));
        assertEquals("Not known yet.", PrivacyWords.keyStatus(""));
    }

    @Test public void focusNamesOneCard() {
        assertEquals("permission/nfc", PrivacyWords.focus("permission/nfc"));
        assertEquals("location", PrivacyWords.focus("location"));
        assertEquals("keys", PrivacyWords.focus("keys"));
        assertEquals("anything else is no focus", "", PrivacyWords.focus("permission/../x"));
        assertEquals("", PrivacyWords.focus("wifi"));
        assertEquals("", PrivacyWords.focus(null));
        assertEquals("permission/nfc", PrivacyWords.entryFocus("nfc"));
    }
}
