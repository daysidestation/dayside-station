package dev.daysidestation.dayside.core.station;

import static org.junit.Assert.*;

import java.io.File;
import java.io.InputStream;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.net.Proxy;
import java.net.ProxySelector;
import java.net.Socket;
import java.net.URI;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.security.KeyStore;
import java.util.Collections;
import java.util.List;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.ScheduledExecutorService;
import javax.net.ssl.KeyManagerFactory;
import javax.net.ssl.SSLContext;
import javax.net.ssl.SSLServerSocket;
import javax.net.ssl.SSLSocket;
import javax.net.ssl.TrustManagerFactory;
import org.junit.After;
import org.junit.Before;
import org.junit.Rule;
import org.junit.Test;
import org.junit.rules.TemporaryFolder;

/** A real TLS server on this machine stands in for the station. */
public class StationCarrierTest {
    @Rule public TemporaryFolder dir = new TemporaryFolder();
    private final ExecutorService pool = Executors.newCachedThreadPool();
    private final ScheduledExecutorService timer = Executors.newSingleThreadScheduledExecutor();
    private SSLContext tls;
    private SSLServerSocket station;
    private volatile String status = "200 OK";
    private volatile String body = "{\"ok\":true,\"server\":\"main\",\"uptime\":3}";

    @Before public void setUp() throws Exception {
        File store = new File(dir.getRoot(), "station.p12");
        Process made = new ProcessBuilder(System.getProperty("java.home") + "/bin/keytool", "-genkeypair", "-alias", "s",
                "-keyalg", "EC", "-dname", "CN=station.test", "-ext", "san=dns:station.test", "-storetype", "PKCS12",
                "-keystore", store.getPath(), "-storepass", "for-this-test").redirectErrorStream(true).start();
        made.getInputStream().readAllBytes();
        assertEquals(0, made.waitFor());
        KeyStore keys = KeyStore.getInstance("PKCS12");
        try (InputStream in = Files.newInputStream(store.toPath())) { keys.load(in, "for-this-test".toCharArray()); }
        KeyManagerFactory own = KeyManagerFactory.getInstance(KeyManagerFactory.getDefaultAlgorithm());
        own.init(keys, "for-this-test".toCharArray());
        TrustManagerFactory trust = TrustManagerFactory.getInstance(TrustManagerFactory.getDefaultAlgorithm());
        KeyStore trusted = KeyStore.getInstance(KeyStore.getDefaultType());
        trusted.load(null, null);
        trusted.setCertificateEntry("s", keys.getCertificate("s"));
        trust.init(trusted);
        tls = SSLContext.getInstance("TLS");
        tls.init(own.getKeyManagers(), trust.getTrustManagers(), null);
        station = (SSLServerSocket) tls.getServerSocketFactory().createServerSocket(0, 50, InetAddress.getByName("127.0.0.1"));
        pool.execute(() -> {
            while (!station.isClosed()) try {
                Socket client = station.accept();
                pool.execute(() -> {
                    try (Socket c = client) {
                        StringBuilder head = new StringBuilder();
                        for (int b; head.indexOf("\r\n\r\n") < 0 && (b = c.getInputStream().read()) >= 0; ) head.append((char) b);
                        c.getOutputStream().write(("HTTP/1.1 " + status + "\r\nContent-Length: " + body.length() + "\r\nConnection: close\r\n\r\n" + body).getBytes());
                    } catch (Exception refused) { }
                });
            } catch (Exception closed) { }
        });
    }

    @After public void tearDown() throws Exception {
        station.close();
        pool.shutdownNow();
        timer.shutdownNow();
    }

    private StationPlace place() { return new StationPlace("127.0.0.1", station.getLocalPort()); }

    @Test public void onlyTheRightCertificateProvesTheStation() {
        assertEquals(StationCheck.Answer.READY, StationCheck.certificate("station.test", tls.getSocketFactory(), timer).at(place(), 3000));
        assertEquals("another name", StationCheck.Answer.NONE,
                StationCheck.certificate("other.test", tls.getSocketFactory(), timer).at(place(), 3000));
        assertEquals("an issuer this device does not trust", StationCheck.Answer.NONE,
                StationCheck.certificate("station.test", (javax.net.ssl.SSLSocketFactory) javax.net.ssl.SSLSocketFactory.getDefault(), timer).at(place(), 3000));
        status = "503 Restarting";
        assertEquals(StationCheck.Answer.HERE, StationCheck.certificate("station.test", tls.getSocketFactory(), timer).at(place(), 3000));
    }

    /** What stands in front of the station away from home holds its certificate, and is not it. */
    @Test public void aSignInPageOrARefusalIsNotTheStation() {
        StationCheck check = StationCheck.certificate("station.test", tls.getSocketFactory(), timer);
        body = "<!DOCTYPE html><html><title>Sign in</title></html>";
        for (String answer : new String[] { "200 OK", "302 Found\r\nLocation: https://sign-in.test/", "401 Unauthorized", "403 Forbidden", "404 Not Found" }) {
            status = answer;
            assertEquals(answer, StationCheck.Answer.NONE, check.at(place(), 3000));
        }
        status = "502 Bad Gateway";
        assertEquals("its proxy, while it restarts", StationCheck.Answer.HERE, check.at(place(), 3000));
    }

    @Test(timeout = 10_000) public void aMachineThatNeverAnswersIsGivenUpInTime() throws Exception {
        try (java.net.ServerSocket mute = new java.net.ServerSocket(0, 5, InetAddress.getByName("127.0.0.1"))) {
            long start = System.nanoTime();
            assertEquals(StationCheck.Answer.NONE, StationCheck.certificate("station.test", tls.getSocketFactory(), timer)
                    .at(new StationPlace("127.0.0.1", mute.getLocalPort()), 400));
            assertTrue((System.nanoTime() - start) / 1_000_000 < 3000);
        }
    }

    private StationCarrier carrier(StationPlace at) throws Exception {
        StationFinder finder = new StationFinder("station.test", 443, new File(dir.getRoot(), "s.json"),
                (p, ms) -> StationCheck.Answer.READY, new StationFinder.Network() {
            @Override public List<StationPlace> announced() { return at == null ? Collections.emptyList() : Collections.singletonList(at); }
            @Override public List<String> resolve() { return Collections.emptyList(); }
            @Override public List<String> neighbours() { return Collections.emptyList(); }
        }, pool, System::currentTimeMillis, p -> { }, false);
        return new StationCarrier("station.test", 443, finder, pool);
    }

    private static String ask(Socket s, String request) throws Exception {
        s.getOutputStream().write((request + "\r\n\r\n").getBytes(StandardCharsets.US_ASCII));
        StringBuilder head = new StringBuilder();
        for (int b; head.indexOf("\r\n\r\n") < 0 && (b = s.getInputStream().read()) >= 0; ) head.append((char) b);
        return head.toString();
    }

    @Test(timeout = 10_000) public void carriesACallersOwnTlsToTheStation() throws Exception {
        try (StationCarrier carrier = carrier(place()); Socket s = new Socket("127.0.0.1", carrier.port())) {
            assertTrue(ask(s, "CONNECT station.test:443 HTTP/1.1\r\nHost: station.test:443").startsWith("HTTP/1.1 200"));
            try (SSLSocket secure = (SSLSocket) tls.getSocketFactory().createSocket(s, "station.test", 443, true)) {
                secure.getOutputStream().write("GET / HTTP/1.1\r\n\r\n".getBytes());
                assertTrue(new String(secure.getInputStream().readAllBytes()).endsWith("}"));
            }
        }
    }

    /** Android tries the station's outside address by itself when the carrier found no way (2026-12-27, on an emulator). */
    @Test(timeout = 10_000) public void aDeviceThatLeavesHomeNeverGoesStraightToTheStation() throws Exception {
        CarriedOnly only = new CarriedOnly(tls.getSocketFactory(), "station.test"::equals);
        only.createSocket(connected("127.0.0.1"), "station.test", 443, true).close();
        only.createSocket(connected("127.0.0.1"), "other.test", 443, true).close();
        for (String to : new String[] { "203.0.113.9", "10.0.0.5" }) {
            assertThrows(java.net.ConnectException.class, () -> only.createSocket(connected(to), "station.test", 443, true));
        }
        assertThrows(java.net.ConnectException.class, () -> only.createSocket("station.test", 443));
    }

    /** A connected socket that says it leads to {@code address}. */
    private Socket connected(String address) throws Exception {
        InetAddress says = InetAddress.getByName(address);
        Socket s = new Socket() { @Override public InetAddress getInetAddress() { return says; } };
        s.connect(new InetSocketAddress("127.0.0.1", station.getLocalPort()));
        return s;
    }

    @Test(timeout = 10_000) public void reachesNothingButTheStation() throws Exception {
        try (StationCarrier carrier = carrier(place())) {
            for (String[] c : new String[][] { { "CONNECT other.test:443 HTTP/1.1", "403" }, { "CONNECT station.test:22 HTTP/1.1", "403" },
                    { "GET http://station.test/ HTTP/1.1", "404" } }) {
                try (Socket s = new Socket("127.0.0.1", carrier.port())) { assertTrue(c[0], ask(s, c[0]).startsWith("HTTP/1.1 " + c[1])); }
            }
        }
        try (StationCarrier carrier = carrier(null); Socket s = new Socket("127.0.0.1", carrier.port())) {
            assertTrue(ask(s, "CONNECT station.test:443 HTTP/1.1").startsWith("HTTP/1.1 502"));
        }
    }

    @Test public void theAppsRequestsTakeItOnlyWhileItRuns() throws Exception {
        ProxySelector before = ProxySelector.getDefault();
        String[] origin = { "https://station.test" };
        StationRoute.start(new File(dir.getRoot(), "r.json"), () -> origin[0], () -> false, line -> { });
        try {
            Proxy first = ProxySelector.getDefault().select(new URI("https://station.test/api/v1/x")).get(0);
            assertEquals(Integer.parseInt(StationRoute.forPage()[1]), ((InetSocketAddress) first.address()).getPort());
            assertEquals("station.test:443", StationRoute.forPage()[0]);
            for (String other : new String[] { "https://other.test/", "http://station.test/", "https://station.test:8443/" })
                assertEquals(other, before.select(new URI(other)), ProxySelector.getDefault().select(new URI(other)));
            origin[0] = "";
            assertNull(StationRoute.forPage());
            assertSame(before, ProxySelector.getDefault());
            origin[0] = "https://station.test";
            assertNotNull(StationRoute.forPage());
        } finally {
            StationRoute.stop();
        }
        assertSame(before, ProxySelector.getDefault());
        assertNull(StationRoute.forPage());
    }
}
