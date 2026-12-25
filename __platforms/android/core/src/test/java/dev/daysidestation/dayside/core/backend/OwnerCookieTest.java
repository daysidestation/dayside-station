package dev.daysidestation.dayside.core.backend;

import static org.junit.Assert.*;

import fi.iki.elonen.NanoHTTPD;
import java.io.File;
import java.io.FileInputStream;
import java.security.KeyStore;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.Map;
import javax.net.ssl.HostnameVerifier;
import javax.net.ssl.HttpsURLConnection;
import javax.net.ssl.KeyManagerFactory;
import javax.net.ssl.SSLContext;
import javax.net.ssl.SSLSocketFactory;
import javax.net.ssl.TrustManagerFactory;
import org.junit.After;
import org.junit.Before;
import org.junit.Rule;
import org.junit.Test;
import org.junit.rules.TemporaryFolder;

/** The owner's session on real requests to a home that answers over https. */
public class OwnerCookieTest {
    @Rule public TemporaryFolder tmp = new TemporaryFolder();
    private final List<Map<String, String>> seen = Collections.synchronizedList(new ArrayList<>());
    private final BackendHttp http = new BackendHttp(() -> "fleet:phone");
    private SSLSocketFactory sockets;
    private HostnameVerifier names;
    private NanoHTTPD home;
    private String base, jar = "theme=dark; dayside_session=one";
    /** The only session home accepts; null accepts every request. */
    private volatile String accepted;
    private int renewals;
    private String next;

    @Before public void setUp() throws Exception {
        File keys = new File(tmp.getRoot(), "keys.p12");
        Process made = new ProcessBuilder(System.getProperty("java.home") + "/bin/keytool", "-genkeypair", "-alias", "home",
                "-keyalg", "RSA", "-dname", "CN=localhost", "-storetype", "PKCS12", "-storepass", "changeit",
                "-keystore", keys.getPath()).redirectErrorStream(true).redirectOutput(new File(tmp.getRoot(), "keytool.log")).start();
        assertEquals(0, made.waitFor());
        KeyStore store = KeyStore.getInstance("PKCS12");
        try (FileInputStream in = new FileInputStream(keys)) { store.load(in, "changeit".toCharArray()); }
        KeyManagerFactory own = KeyManagerFactory.getInstance(KeyManagerFactory.getDefaultAlgorithm());
        own.init(store, "changeit".toCharArray());
        TrustManagerFactory trust = TrustManagerFactory.getInstance(TrustManagerFactory.getDefaultAlgorithm());
        trust.init(store);
        SSLContext tls = SSLContext.getInstance("TLS");
        tls.init(own.getKeyManagers(), trust.getTrustManagers(), null);
        sockets = HttpsURLConnection.getDefaultSSLSocketFactory();
        names = HttpsURLConnection.getDefaultHostnameVerifier();
        HttpsURLConnection.setDefaultSSLSocketFactory(tls.getSocketFactory());
        HttpsURLConnection.setDefaultHostnameVerifier((host, session) -> true);
        home = new NanoHTTPD("127.0.0.1", 0) {
            @Override public Response serve(IHTTPSession request) {
                seen.add(new java.util.HashMap<>(request.getHeaders()));
                try { if (request.getMethod() == Method.POST) request.parseBody(new java.util.HashMap<>()); }
                catch (Exception unread) { throw new AssertionError(unread); }
                boolean in = accepted == null || ("dayside_session=" + accepted).equals(request.getHeaders().get("cookie"));
                return newFixedLengthResponse(in ? Response.Status.OK : Response.Status.UNAUTHORIZED, "application/json", "{}");
            }
        };
        home.makeSecure(tls.getServerSocketFactory(), null);
        home.start(5000, false);
        base = "https://127.0.0.1:" + home.getListeningPort();
        OwnerCookie.provide(new OwnerCookie.Session() {
            @Override public String origin() { return base; }
            @Override public String cookies() { return jar; }
            @Override public boolean renew() {
                renewals++;
                if (next == null) return false;
                jar = "dayside_session=" + next;
                return true;
            }
        });
        // The JDK does not show the handler a request's own Cookie or Authorization, Android does. The handler has its own test.
        assertSame(OwnerCookie.DOWNLOADS, java.net.CookieHandler.getDefault());
        java.net.CookieHandler.setDefault(null);
    }

    @After public void tearDown() {
        OwnerCookie.provide(null);
        if (home != null) home.stop();
        if (sockets != null) HttpsURLConnection.setDefaultSSLSocketFactory(sockets);
        if (names != null) HttpsURLConnection.setDefaultHostnameVerifier(names);
    }

    private String last(String header) { return seen.get(seen.size() - 1).get(header); }

    @Test public void aReadCarriesTheSessionAndNothingElseFromTheJar() throws Exception {
        http.get(base + "/api/v1/device/playing");
        assertEquals("dayside_session=one", last("cookie"));
        assertEquals("fleet:phone", last("x-dayside-device"));
    }

    /** The JDK drops Origin and Sec-Fetch-Site on the way out, Android does not: looked at before they are sent. */
    private Map<String, String> dressed(String method) throws Exception {
        Map<String, String> set = new java.util.HashMap<>();
        java.net.HttpURLConnection c = new java.net.HttpURLConnection(new java.net.URL(base + "/api/v1/intake")) {
            @Override public void setRequestProperty(String name, String value) { set.put(name, value); }
            @Override public void connect() { }
            @Override public void disconnect() { }
            @Override public boolean usingProxy() { return false; }
        };
        c.setRequestMethod(method);
        assertTrue(OwnerCookie.on(c));
        return set;
    }

    @Test public void aWriteAlsoSaysWhereItComesFrom() throws Exception {
        http.postJson(base + "/api/v1/intake", "{}");
        assertEquals("dayside_session=one", last("cookie"));
        for (String method : new String[] { "POST", "DELETE", "GET" }) {
            assertEquals(method, "GET".equals(method) ? null : base, dressed(method).get("Origin"));
            assertNull(dressed(method).get("Sec-Fetch-Site"));
        }
    }

    @Test public void aRequestInTheDevicesNameCarriesNoSession() throws Exception {
        Map<String, String> device = Collections.singletonMap("Authorization", "Bearer the-device");
        accepted = "two";
        next = "two";
        http.postJson(base + "/api/v1/device/phone/ack", "{}", device);
        assertNull(last("cookie"));
        assertEquals("Bearer the-device", last("authorization"));
        assertEquals(401, http.get(base + "/api/v1/device/phone/commands", device).status);
        assertNull(last("cookie"));
        assertEquals("its 401 is not about the owner", 0, renewals);
    }

    @Test public void onlyHomesOwnHttpsOriginGetsIt() {
        assertEquals("dayside_session=one", OwnerCookie.forUrl(base + "/x"));
        assertNull(OwnerCookie.forUrl("https://elsewhere.example/x"));
        assertNull(OwnerCookie.forUrl(base + "1/x"));
        assertNull(OwnerCookie.forUrl(base.replace("https:", "http:") + "/x"));
        assertNull(OwnerCookie.forUrl(base.replace("https://", "https://a@") + "/x"));
        OwnerCookie.provide(null);
        assertNull("a device nobody owns", OwnerCookie.forUrl(base + "/x"));
    }

    @Test public void aHouseholdScreenLendsItsPairingAndNothingElse() throws Exception {
        OwnerCookie.provide(OwnerCookie.screen(base, () -> jar));
        java.net.CookieHandler.setDefault(null);
        http.get(base + "/api/v1/queue/x");
        assertNull("not paired yet: nothing changes, and a person at its page lends nothing", last("cookie"));
        jar = "dayside_session=person; __Host-dayside_station=dss1~key";
        http.postJson(base + "/api/v1/client-log", "{}", Collections.emptyMap());
        assertEquals("__Host-dayside_station=dss1~key", last("cookie"));
        assertEquals(base, dressed("POST").get("Origin"));
        assertEquals("same-origin", dressed("GET").get("Sec-Fetch-Site"));
        http.postJson(base + "/api/v1/device/den/x", "{}", Collections.singletonMap("Authorization", "Bearer the-device"));
        assertNull(last("cookie"));
        assertNull("elsewhere", OwnerCookie.forUrl("https://elsewhere.example/x"));
        assertNull("its renewal", OwnerCookie.forUrl(base + "/api/v1/device/station/session"));
        assertTrue(handled(base + "/api/v1/device/station/challenge", "Host").isEmpty());
        accepted = "none";
        assertEquals(401, http.get(base + "/api/v1/queue/x").status);
        assertEquals(0, renewals);
    }

    private static Map<String, List<String>> handled(String url, String... headers) throws Exception {
        Map<String, List<String>> sent = new java.util.HashMap<>();
        for (String h : headers) sent.put(h, Collections.singletonList("x"));
        return OwnerCookie.DOWNLOADS.get(new java.net.URI(url), sent);
    }

    @Test public void aDownloadCarriesItToHomeAndNotPastARedirect() throws Exception {
        java.net.CookieHandler.setDefault(OwnerCookie.DOWNLOADS);
        java.net.HttpURLConnection c = (java.net.HttpURLConnection) new java.net.URL(base + "/api/v1/stream/x").openConnection();
        assertEquals(200, c.getResponseCode());
        assertEquals("dayside_session=one", last("cookie"));
        assertEquals(1, handled(base + "/api/v1/stream/x", "Host").size());
        assertTrue(handled("https://elsewhere.example/x", "Host").isEmpty());
        assertTrue(handled(base.replace("https:", "http:") + "/x", "Host").isEmpty());
        assertTrue("the device speaks", handled(base + "/x", "Authorization").isEmpty());
        assertTrue("it has one", handled(base + "/x", "Cookie").isEmpty());
        OwnerCookie.provide(null);
        assertNull(java.net.CookieHandler.getDefault());
    }

    @Test public void aRefusedReadIsAskedOnceMoreWithANewSession() throws Exception {
        accepted = "two";
        next = "two";
        assertEquals(200, http.get(base + "/api/v1/library").status);
        assertEquals(2, seen.size());
        assertEquals(1, renewals);
    }

    @Test public void aPhoneWithNoSessionYetGetsOne() throws Exception {
        jar = null;
        accepted = "two";
        next = "two";
        assertEquals(200, http.get(base + "/api/v1/library").status);
    }

    @Test public void aRefusedWriteIsNotSentAgain() throws Exception {
        accepted = "two";
        next = "two";
        assertEquals(401, http.postJson(base + "/api/v1/intake", "{}").status);
        assertEquals(1, seen.size());
        assertEquals(0, renewals);
    }

    @Test public void homeIsNotAskedForASessionByEveryRefusedRead() throws Exception {
        accepted = "two";
        for (int i = 0; i < 3; i++) assertEquals(401, http.get(base + "/api/v1/library").status);
        assertEquals(3, seen.size());
        assertEquals(1, renewals);
    }
}
