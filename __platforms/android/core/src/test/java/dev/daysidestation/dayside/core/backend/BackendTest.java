package dev.daysidestation.dayside.core.backend;

import static org.junit.Assert.*;

import dev.daysidestation.dayside.core.SettingsRegistry;
import dev.daysidestation.dayside.core.SettingsRegistry.Type;

import org.junit.Before;
import org.junit.Rule;
import org.junit.Test;
import org.junit.rules.TemporaryFolder;

import java.io.File;

public class BackendTest {
    @Rule public TemporaryFolder tmp = new TemporaryFolder();
    private SettingsRegistry settings;

    @Before public void setUp() throws Exception {
        settings = new SettingsRegistry(new File(tmp.newFolder(), "overrides.json"));
    }

    private Backend backend() { return Backend.from(settings, "phone"); }
    @Test public void phonePinRejectsCleartextAndChangedOrigins() {
        Backend phone = Backend.from(settings, "phone", false, "https://home.example");
        settings.set(Backend.BASE_URL, "https://home.example:443");
        assertEquals("https://home.example/api", phone.url("/api"));
        for (String bad : new String[]{"http://home.example","https://home.example.evil","https://home.example:8443"}) {
            settings.set(Backend.BASE_URL, bad);
            assertFalse(phone.configured());
            message(() -> phone.url("/api"));
        }
    }

    @Test public void phoneCredentialLookupUsesTheActualPinnedHttpsRequestOrigin() {
        java.util.List<String> lookups = new java.util.ArrayList<>();
        Class<dev.daysidestation.dayside.api.ShellServices> type = dev.daysidestation.dayside.api.ShellServices.class;
        dev.daysidestation.dayside.api.ShellServices shell = type.cast(java.lang.reflect.Proxy.newProxyInstance(
                type.getClassLoader(), new Class<?>[] { type }, (proxy, method, args) -> {
                    if (method.getName().equals("phoneOrigin")) return "https://home.example";
                    if (method.getName().equals("phoneCredential")) {
                        lookups.add((String) args[0]);
                        return "synthetic-token";
                    }
                    throw new AssertionError(method);
                }));
        assertEquals("synthetic-token", Backend.phoneCredentialForUrl(shell, "https://home.example/api/v1/device/playing"));
        for (String bad : new String[] { "http://home.example/api/v1/device/playing", "https://home.example.evil/api/v1/device/playing",
                "https://home.example:8443/api/v1/device/playing", "https://home.example@evil.example/api/v1/device/playing", "//home.example/api/v1/device/playing" }) {
            assertEquals("", Backend.phoneCredentialForUrl(shell, bad));
        }
        assertEquals(java.util.Collections.singletonList("https://home.example"), lookups);
    }

    private static String message(Runnable r) {
        try { r.run(); } catch (RuntimeException e) { return e.getMessage(); }
        fail("expected an exception");
        return null;
    }

    @Test public void usesTheExplicitBaseUrlWithoutItsPath() {
        Backend b = backend();
        settings.set(Backend.BASE_URL, "https://kiosk.example:3111/ignored");
        assertEquals("https://kiosk.example:3111", b.baseUrl());
        assertEquals("https://kiosk.example:3111/api/v1/list/", b.url("/api/v1/list/"));
    }

    @Test public void fallsBackToTheOriginOfTheStartUrl() {
        settings.declare("webview.startUrl", Type.STRING, "https://kiosk.example/feed?x=1");
        assertEquals("https://kiosk.example", backend().baseUrl());
    }

    @Test public void failsWhenNothingIsConfigured() {
        Backend b = backend();
        assertTrue(message(b::baseUrl).contains("backend not configured"));
        assertFalse(b.configured());
    }

    @Test public void aBaseUrlThatIsNotAnHttpUrlIsRefusedWhenItIsSet() {
        backend();
        for (String bad : new String[] { "{phone_backend_url}", "kiosk.example", "ftp://kiosk.example", "javascript:alert(1)" }) {
            assertTrue(bad, message(() -> settings.set(Backend.BASE_URL, bad)).contains("not an http(s) URL"));
        }
    }

    @Test public void aStartUrlThatIsNotAnHttpUrlIsNamedWhenTheBaseIsAskedFor() {
        settings.declare("webview.startUrl", Type.STRING, "{phone_start_url}");
        assertTrue(message(backend()::baseUrl).contains("not an http(s) URL"));
    }

    @Test public void urlAcceptsOnlyASingleSlashPath() {
        Backend b = backend();
        settings.set(Backend.BASE_URL, "https://kiosk.example");
        for (String bad : new String[] { null, "", "media", "//evil.example/x", "https://evil.example/", "/a\\b", "/a\nb", "/\\evil.example" }) {
            try { b.url(bad); fail("accepted " + bad); } catch (IllegalArgumentException expected) { }
        }
    }

    @Test public void absoluteResolvesRelativeRefsAndRefusesOtherHosts() {
        Backend b = backend();
        settings.set(Backend.BASE_URL, "https://kiosk.example");
        assertEquals("https://kiosk.example/api/v1/proxy/plex/thumb/1", b.absolute("/api/v1/proxy/plex/thumb/1"));
        assertEquals("https://kiosk.example/x", b.absolute("https://kiosk.example/x"));
        assertNull(b.absolute("https://evil.example/x"));
        assertNull("a host that only starts like the backend", b.absolute("https://kiosk.example.evil.example/x"));
        assertNull(b.absolute("https://kiosk.example@evil.example/x"));
        assertNull(b.absolute("//evil.example/x"));
        assertNull(b.absolute(""));
        assertNull(b.absolute(null));
    }

    @Test public void theDeviceHeaderDefaultsToTheFleetId() {
        Backend b = backend();
        assertEquals("fleet:phone", b.deviceHeader());
        settings.set(Backend.DEVICE, "browser:abc123");
        assertEquals("browser:abc123", b.deviceHeader());
    }

    /** An emulator never speaks as the device whose build it runs (2026-12-01). */
    @Test public void anEmulatorsHeaderIsItsOwnForTheDefaultAndASetIdentity() throws Exception {
        Backend b = Backend.from(settings, "phone", true);
        assertTrue(b.onEmulator());
        assertEquals("fleet:phone-emulator", b.deviceHeader());
        settings.set(Backend.DEVICE, "fleet:phone");
        assertEquals("a set identity is renamed too", "fleet:phone-emulator", b.deviceHeader());
        settings.set(Backend.DEVICE, "browser:abc123");
        assertEquals("browser:abc123-emulator", b.deviceHeader());
        settings.set(Backend.DEVICE, "fleet:phone-emulator");
        assertEquals("never twice", "fleet:phone-emulator", b.deviceHeader());
    }

    @Test public void anEmulatorsHeaderStaysWithinWhatTheBackendAccepts() throws Exception {
        String longId = new String(new char[96]).replace('\0', 'a');
        Backend b = Backend.from(settings, longId, true);
        String header = b.deviceHeader();
        assertTrue(header, header.matches("fleet:[A-Za-z0-9._-]{1,96}") && header.endsWith("-emulator"));
    }

    @Test public void aDeviceIsNotAnEmulator() {
        Backend b = Backend.from(settings, "phone", false);
        assertFalse(b.onEmulator());
        assertEquals("fleet:phone", b.deviceHeader());
    }

    @Test public void theEmulatorRulesReadBuildFields() {
        assertTrue(dev.daysidestation.dayside.core.Emulator.is("google/sdk_gphone64_arm64/emu64a:13/TE1A", "ranchu", "sdk_gphone64_arm64", "sdk_gphone64_arm64"));
        assertTrue(dev.daysidestation.dayside.core.Emulator.is("generic/x", "", "", ""));
        assertFalse("the owner's phone", dev.daysidestation.dayside.core.Emulator.is("samsung/e1quew/e1q:17/CP2A.260605.016", "qcom", "e1quew", "SM-S921U"));
        assertFalse(dev.daysidestation.dayside.core.Emulator.is(null, null, null, null));
        assertFalse("a JVM test is not an emulator unless forced", dev.daysidestation.dayside.core.Emulator.running());
    }

    @Test public void aDeviceHeaderTheBackendWouldRefuseIsRefusedWhenItIsSet() {
        backend();
        for (String bad : new String[] { "phone", "fleet:", "other:x", "fleet:a b", "browser:a\nb" }) {
            assertTrue(bad, message(() -> settings.set(Backend.DEVICE, bad)).contains("identity.device"));
        }
    }

    @Test public void aSecondCapabilityCanAskForTheBackendToo() {
        backend();
        Backend second = backend();
        settings.set(Backend.USER, "example-user");
        assertEquals("example-user", second.user());
    }

    @Test public void theUserIsANameAndNothingElse() {
        backend();
        for (String bad : new String[] { "a b", "a&b=c", "a/b", "a?b", "x".repeat(65) }) {
            assertTrue(bad, message(() -> settings.set(Backend.USER, bad)).contains("identity.user"));
        }
    }

    // ── pages a link may open ─────────────────────────────────────────────────

    @Test public void aPagePathIsAPlainPathWithAnOptionalQueryAndFragment() {
        for (String ok : new String[] { "/", "/feed", "/media/channels", "/library?tab=recent&x=a%20b", "/call#room", "/a.b/c_d-e~f/",
                "/library/item/plex:1", "/library/item/files/a%20b/100%25%23.mp3", "/library/item/files/caf%C3%A9(1)!.mp3" }) {
            assertEquals(ok, Backend.pagePath(ok));
        }
    }

    @Test public void aPagePathNeverReachesTheApi() {
        // A dayside://open link can be fired by any web page or app on the phone, and the
        // backend trusts the phone by its address. A link must not be a way to make the
        // app send a request to an API route.
        for (String bad : new String[] { "/api", "/api/", "/api/v1/home/scenes/all-off", "/API/v1/x", "/Api/x",
                "/%61pi/v1/x", "/./api/v1/x", "/x/../api/v1/x", "/x/%2e%2e/api/v1/x", "/api?x=1", "/api#x", "/;/api/v1", "/a%2f..%2fapi/v1", "/x/%2E%2e/api/v1/x", "/%2fapi/v1", "/:/api", "/api:/v1", "/x%5c..%5capi" }) {
            try { Backend.pagePath(bad); fail("accepted " + bad); } catch (IllegalArgumentException expected) { }
        }
    }

    @Test public void aPagePathIsNeverAnotherHostOrAnotherScheme() {
        for (String bad : new String[] { null, "", "feed", "//evil.example/", "/\\evil.example", "https://evil.example/",
                "javascript:alert(1)", "intent://x#Intent;end", "file:///etc/hosts", "content://x", "/a b", "/a\nb",
                "/a/../b", "/a/./b", "/a//b", "/a/%2e/b", "/a%", "/a%2", "/a%zz", "/a%00b", "/a%0Ab", "/a%7Fb", "/a'b", "/feed?x=<script>", "/feed?x=\"", "/" + "x".repeat(2100) }) {
            try { Backend.pagePath(bad); fail("accepted " + bad); } catch (IllegalArgumentException expected) { }
        }
    }
}
