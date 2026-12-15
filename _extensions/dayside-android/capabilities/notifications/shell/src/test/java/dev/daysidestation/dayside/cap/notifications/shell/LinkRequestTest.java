package dev.daysidestation.dayside.cap.notifications.shell;

import static org.junit.Assert.*;

import org.json.JSONObject;
import org.junit.Test;

public class LinkRequestTest {
    private static final String VIEW = "android.intent.action.VIEW";

    @Test public void acceptsAViewOfADaysideOrWebLink() throws Exception {
        assertEquals("dayside://bookmark/feed", LinkRequest.accept(VIEW, "dayside://bookmark/feed"));
        assertEquals("https://kiosk.example/media", LinkRequest.accept(VIEW, "https://kiosk.example/media"));
        assertEquals("DAYSIDE://open?path=/x", LinkRequest.accept(VIEW, "DAYSIDE://open?path=/x"));
        assertEquals("dayside://bookmark/feed",
                new JSONObject(LinkRequest.body("dayside://bookmark/feed")).getString("uri"));
    }

    @Test public void dropsEverythingElseBeforeThePayloadIsAsked() {
        assertNull(LinkRequest.accept(VIEW, null));
        assertNull(LinkRequest.accept(VIEW, ""));
        assertNull(LinkRequest.accept(null, "dayside://bookmark/feed"));
        assertNull("only VIEW", LinkRequest.accept("android.intent.action.SEND", "dayside://bookmark/feed"));
        assertNull(LinkRequest.accept("android.intent.action.MAIN", "dayside://bookmark/feed"));
        for (String bad : new String[] { "intent://x#Intent;end", "file:///sdcard/x", "content://x/y", "javascript:alert(1)",
                "data:text/html,x", "about:blank", "dayside:open", "market://details?id=x", "dayside://" + "x".repeat(5000) }) {
            assertNull(bad, LinkRequest.accept(VIEW, bad));
        }
    }
}
