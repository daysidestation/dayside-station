package dev.daysidestation.dayside.cap.notifications;

import static org.junit.Assert.*;

import org.junit.Test;

import java.util.Collections;
import java.util.Set;

public class DeepLinkTest {
    private static final String KEY = "0123456789abcdef0123456789abcdef";
    private static final Set<String> SITE = Collections.singleton("https://kiosk.example");
    private static final Set<String> NO_SITE = Collections.emptySet();

    private static DeepLink parse(String raw) { return DeepLink.parse(raw, SITE); }

    @Test public void parsesAnOpenLink() throws Exception {
        DeepLink l = parse("dayside://open?path=%2Fmedia%2Fchannels&x=a%20b");
        assertEquals("open", l.kind);
        assertEquals("", l.arg);
        assertEquals("/media/channels", l.query.get("path"));
        assertEquals("a b", l.query.get("x"));
        assertFalse(l.needsKey());
        assertTrue(l.authorized(null));
    }

    @Test public void parsesTheArgumentAfterTheKind() {
        assertEquals("feed", parse("dayside://bookmark/feed").arg);
        assertEquals("play", parse("dayside://media/play?id=plex:123").arg);
        assertEquals("plex:123", parse("dayside://media/play?id=plex:123").query.get("id"));
    }

    @Test public void actionsAndMemosNeedTheInstallKey() {
        DeepLink bare = parse("dayside://action/lights-off");
        assertTrue(bare.needsKey());
        assertFalse(bare.authorized(KEY));
        assertFalse(parse("dayside://action/lights-off#k=wrong").authorized(KEY));
        assertTrue(parse("dayside://action/lights-off#k=" + KEY).authorized(KEY));
        assertTrue(parse("dayside://memo/new#k=" + KEY).authorized(KEY));
        assertFalse("no key on this install means nothing keyed is allowed",
                parse("dayside://memo/new#k=").authorized(""));
        assertFalse(parse("dayside://memo/new#k=short").authorized("short"));
    }

    @Test public void theKeyNeverTravelsOnToTheHandler() {
        DeepLink l = parse("dayside://action/lights-off?dim=1#k=" + KEY);
        assertEquals("lights-off", l.arg);
        assertEquals("1", l.handlerQuery().get("dim"));
        assertFalse(l.handlerQuery().containsKey("k"));
    }

    @Test public void refusesOtherSchemesAndUnknownKinds() {
        for (String bad : new String[] { null, "", "dayside:open", "dayside://wifi/x", "dayside://",
                "intent://open#Intent;end", "dayside://open?path=%ZZ", "file:///sdcard/x", "content://x/y",
                "javascript:alert(1)", "data:text/html,x", "about:blank", "dayside://user@open?path=/x",
                "dayside://open:8080?path=/x", "dayside://open?path=/x#" + "y".repeat(5000) }) {
            try { parse(bad); fail("accepted " + bad); } catch (IllegalArgumentException expected) { }
        }
    }

    @Test public void aRefusalNeverRepeatsWhatTheLinkSaid() {
        // The reason goes into a log that leaves the device; a link can hold a key or anything a stranger typed.
        try {
            parse("dayside://s3cr3t-kind/x#k=" + KEY);
            fail("accepted");
        } catch (IllegalArgumentException e) {
            assertFalse(e.getMessage(), e.getMessage().contains("s3cr3t"));
            assertFalse(e.getMessage(), e.getMessage().contains(KEY));
        }
    }

    @Test public void theSchemeAndKindAreNotCaseSensitive() {
        assertEquals("open", parse("DAYSIDE://Open?path=/x").kind);
    }

    @Test public void aLinkOfTheHouseholdSiteIsAnOpenLinkForItsPath() {
        DeepLink l = parse("https://kiosk.example/media/channels?tab=recent#top");
        assertEquals("open", l.kind);
        assertEquals("/media/channels?tab=recent#top", l.query.get("path"));
        assertFalse(l.needsKey());
        assertEquals("/", parse("https://kiosk.example").query.get("path"));
        assertEquals("/", parse("HTTPS://KIOSK.EXAMPLE/").query.get("path"));
    }

    @Test public void aWebLinkOnAnyOtherOriginIsRefused() {
        for (String bad : new String[] { "https://evil.example/media", "https://kiosk.example.evil.example/",
                "https://kiosk.example@evil.example/", "https://evil.example/?u=https://kiosk.example/",
                "http://kiosk.example/media", "https://kiosk.example:8443/media", "https://kiosk.example\\@evil.example/",
                "https:///media", "https://", "https:kiosk.example" }) {
            try { parse(bad); fail("accepted " + bad); } catch (IllegalArgumentException expected) { }
        }
        try { DeepLink.parse("https://kiosk.example/media", NO_SITE); fail("accepted with no site configured"); }
        catch (IllegalArgumentException expected) { }
    }

    // ── a link that does more than open a page needs the install key ─────────

    @Test public void aMediaLinkStartsPlaybackSoItNeedsTheInstallKey() {
        // The link activity is exported: without the key any web page could start playback.
        DeepLink bare = parse("dayside://media/play?id=plex:123");
        assertTrue(bare.needsKey());
        assertFalse(bare.authorized(KEY));
        assertFalse(parse("dayside://media/play?id=plex:123#k=wrong").authorized(KEY));
        DeepLink keyed = parse("dayside://media/play?id=plex:123#k=" + KEY);
        assertTrue(keyed.authorized(KEY));
        assertFalse("the key is not handed on to the handler", keyed.handlerQuery().containsKey("k"));
        assertEquals("plex:123", keyed.handlerQuery().get("id"));
    }

    @Test public void onlyLinksThatShowAPageOfTheSiteGoWithoutTheKey() {
        assertFalse(parse("dayside://open?path=/feed").needsKey());
        assertFalse(parse("dayside://bookmark/feed").needsKey());
        assertFalse(parse("https://kiosk.example/feed").needsKey());
        assertFalse("a settings link only opens Android's own Settings", parse("dayside://settings/permission/full-screen").needsKey());
        for (String effect : new String[] { "dayside://action/lights-off", "dayside://memo/new", "dayside://media/play?id=plex:1",
                "dayside://input/voice?to=journal", "dayside://input/text?to=meal-note", "dayside://input/photo?to=meal-photo",
                "dayside://input/queue", "dayside://input/discard" }) {
            assertTrue(effect, parse(effect).needsKey());
        }
        assertTrue("a kind added later must be put in one list or the other", DeepLink.everyKindIsDecided());
    }

    @Test public void anOpenLinkMayCarryTheKeyAndIsThenKnownToBeTheAppsOwn() {
        assertFalse(parse("dayside://open?path=/feed").presentsKey(KEY));
        assertFalse(parse("dayside://open?path=/feed#k=wrong").presentsKey(KEY));
        assertTrue(parse("dayside://open?path=/feed#k=" + KEY).presentsKey(KEY));
        assertFalse("no key on this install", parse("dayside://open?path=/feed#k=").presentsKey(""));
        assertFalse("a web link never carries it", parse("https://kiosk.example/feed#k=" + KEY).presentsKey(KEY));
    }

    // ── where the key travels ────────────────────────────────────────────────

    /**
     * Android writes "START ... dat=dayside://action/x?k=..." to the system log for a
     * link it starts: everything but the fragment. So the key is carried in the fragment,
     * and a key anywhere else is not a key.
     */
    @Test public void theKeyIsReadFromTheFragmentAndNowhereElse() {
        assertTrue(parse("dayside://action/lights-off#k=" + KEY).authorized(KEY));
        assertTrue(parse("dayside://media/play?id=plex:1#k=" + KEY).authorized(KEY));
        assertFalse("in the query it would be in the log", parse("dayside://action/lights-off?k=" + KEY).authorized(KEY));
        assertFalse(parse("dayside://action/lights-off?k=" + KEY).presentsKey(KEY));
        assertFalse("the fragment must be the key and nothing else", parse("dayside://action/lights-off#x=1&k=" + KEY).authorized(KEY));
        assertFalse(parse("dayside://action/lights-off#" + KEY).authorized(KEY));
        assertFalse("a key in the query is not handed on either", parse("dayside://action/x?k=" + KEY + "#k=" + KEY).handlerQuery().containsKey("k"));
    }

    @Test public void aLinkIsGivenItsKeyInTheFragment() {
        assertEquals("dayside://memo/queue#k=" + KEY, DeepLink.withKey("dayside://memo/queue", KEY));
        assertEquals("dayside://media/play?id=plex:1#k=" + KEY, DeepLink.withKey("dayside://media/play?id=plex:1", KEY));
        assertEquals("a fragment already there is replaced", "dayside://memo/queue#k=" + KEY, DeepLink.withKey("dayside://memo/queue#k=old", KEY));
        assertEquals("no key, no change", "dayside://memo/queue", DeepLink.withKey("dayside://memo/queue", ""));
        assertFalse("what the system logs holds no key", DeepLink.withKey("dayside://memo/queue", KEY).split("#")[0].contains(KEY));
    }
    /** A quick input records, opens the camera or sends what is typed: none of that without this install's key. */
    @Test public void anInputLinkCapturesSomethingSoItNeedsTheInstallKey() {
        DeepLink bare = parse("dayside://input/photo?to=meal-photo");
        assertEquals("input", bare.kind);
        assertEquals("photo", bare.arg);
        assertEquals("meal-photo", bare.query.get("to"));
        assertTrue(bare.needsKey());
        assertFalse(bare.authorized(KEY));
        assertFalse("a key in the query is not a key", parse("dayside://input/photo?to=meal-photo&k=" + KEY).authorized(KEY));
        assertFalse(parse("dayside://input/voice?to=journal#k=wrong").authorized(KEY));
        DeepLink keyed = parse("dayside://input/voice?to=journal#k=" + KEY);
        assertTrue(keyed.authorized(KEY));
        assertEquals("{to=journal}", keyed.handlerQuery().toString());
    }
}
