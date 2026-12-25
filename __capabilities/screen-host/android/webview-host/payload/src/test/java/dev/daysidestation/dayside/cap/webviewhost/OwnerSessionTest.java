package dev.daysidestation.dayside.cap.webviewhost;

import static org.junit.Assert.*;

import dev.daysidestation.dayside.core.backend.Http;
import java.io.IOException;
import java.lang.reflect.Proxy;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.Map;
import org.junit.Test;

public class OwnerSessionTest {
    private static final class FakeSite implements OwnerSession.Site {
        boolean owned = true;
        String origin = "https://home.example";
        String cookies;
        final List<String> set = new ArrayList<>();
        @Override public boolean owned() { return owned; }
        @Override public String origin() { return origin; }
        @Override public String credential() { return "device-secret"; }
        @Override public String cookies() { return cookies; }
        @Override public void setCookie(String cookie) { set.add(cookie); }
    }

    private final FakeSite site = new FakeSite();
    private final List<String> urls = new ArrayList<>();
    private Map<String, String> sent;

    @SuppressWarnings("unchecked")
    private OwnerSession answering(Http.Reply reply) {
        return new OwnerSession(site, (Http) Proxy.newProxyInstance(Http.class.getClassLoader(), new Class<?>[] { Http.class }, (p, m, a) -> {
            assertEquals("postJson", m.getName());
            urls.add((String) a[0]);
            sent = (Map<String, String>) a[2];
            if (reply == null) throw new IOException("no route");
            return reply;
        }));
    }

    @Test public void anOwnedDeviceTakesTheSessionHomeGivesIt() {
        String cookie = "dayside_session=abc; Path=/; HttpOnly; Secure";
        OwnerSession s = answering(new Http.Reply(200, "{}", Collections.singletonMap("Set-Cookie", cookie)));
        assertTrue(s.mustWait());
        assertEquals(OwnerSession.Outcome.SIGNED_IN, s.signIn());
        assertEquals(Collections.singletonList("https://home.example/api/v1/auth/device-session"), urls);
        assertEquals("Bearer device-secret", sent.get("Authorization"));
        assertFalse(sent.containsKey("Cookie"));
        assertEquals(Collections.singletonList(cookie), site.set);
    }

    @Test public void aSessionThatStillWorksIsShownAndKept() {
        site.cookies = "other=1; dayside_session=abc";
        OwnerSession s = answering(new Http.Reply(200, "{}"));
        assertFalse("the page does not wait", s.mustWait());
        assertEquals(OwnerSession.Outcome.KEPT, s.signIn());
        assertEquals(site.cookies, sent.get("Cookie"));
        assertTrue(site.set.isEmpty());
    }

    @Test public void onlyHomesOwnWordMeansLost() {
        assertEquals(OwnerSession.Outcome.LOST, answering(new Http.Reply(403, "{\"code\":\"device_lost\"}")).signIn());
        assertEquals(OwnerSession.Outcome.REFUSED, answering(new Http.Reply(403, "{\"code\":\"forbidden\"}")).signIn());
        assertTrue(site.set.isEmpty());
    }

    @Test public void aHouseholdDeviceNeverAsksAndNeverWaits() {
        site.owned = false;
        OwnerSession s = answering(new Http.Reply(200, "{}"));
        assertFalse(s.mustWait());
        assertEquals(OwnerSession.Outcome.NOT_OWNED, s.signIn());
        assertTrue(urls.isEmpty());
    }

    @Test public void theCredentialNeverGoesOverPlainHttp() {
        site.origin = "http://home.example";
        assertEquals(OwnerSession.Outcome.NOT_OWNED, answering(new Http.Reply(200, "{}")).signIn());
        assertTrue(urls.isEmpty());
    }

    @Test public void aRefusalOrNoAnswerSetsNothing() {
        assertEquals(OwnerSession.Outcome.REFUSED, answering(new Http.Reply(401, "{}",
                Collections.singletonMap("Set-Cookie", "dayside_session=x"))).signIn());
        assertEquals(OwnerSession.Outcome.UNREACHABLE, answering(null).signIn());
        assertTrue(site.set.isEmpty());
    }

    @Test public void onlyTheSessionCookieCounts() {
        assertFalse(OwnerSession.holdsCookie(null));
        assertFalse(OwnerSession.holdsCookie("dayside_session="));
        assertFalse(OwnerSession.holdsCookie("x_dayside_session=abc"));
        assertTrue(OwnerSession.holdsCookie("dayside_session=abc"));
    }
}
