package dev.daysidestation.dayside.core.station;

import static org.junit.Assert.*;

import java.io.File;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.List;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.atomic.AtomicLong;
import org.junit.After;
import org.junit.Before;
import org.junit.Rule;
import org.junit.Test;
import org.junit.rules.TemporaryFolder;

public class StationFinderTest {
    @Rule public TemporaryFolder dir = new TemporaryFolder();
    private final ExecutorService pool = Executors.newCachedThreadPool();
    private final AtomicLong now = new AtomicLong(1_000_000);
    private final Map<String, StationCheck.Answer> there = new ConcurrentHashMap<>();
    private final List<String> asked = Collections.synchronizedList(new ArrayList<>());
    private volatile List<StationPlace> announced = Collections.emptyList();
    private volatile List<String> dns = Collections.emptyList();
    private volatile List<String> near = Collections.emptyList();
    private final List<String> news = Collections.synchronizedList(new ArrayList<>());
    private File file;
    private interface Hook { void run(String place, int ms) throws Exception; }
    /** Run while a probe waits: for DNS, and for a place to answer. */
    private volatile Runnable onDns = () -> { };
    private volatile Hook onCheck = (place, ms) -> { };

    @Before public void setUp() { file = new File(dir.getRoot(), "station.json"); }
    @After public void tearDown() { pool.shutdownNow(); }

    private volatile boolean local = true, vpn;
    /** How long the home address takes to answer. */
    private volatile int slow;

    private StationFinder finder() { return finder(false); }

    private StationFinder finder(boolean roams) {
        return new StationFinder("station.test", 443, file, (place, ms) -> {
            asked.add(place.toString());
            try { onCheck.run(place.toString(), ms); } catch (Exception stopping) { return StationCheck.Answer.NONE; }
            if (place.home() && ms < slow) return StationCheck.Answer.NONE;
            return there.getOrDefault(place.toString(), StationCheck.Answer.NONE);
        }, new StationFinder.Network() {
            @Override public boolean local() { return local; }
            @Override public boolean vpn() { return vpn; }
            @Override public List<StationPlace> announced() { asked.add("mdns"); return announced; }
            @Override public List<String> resolve() throws Exception {
                asked.add("dns");
                onDns.run();
                if (dns.isEmpty()) throw new java.net.UnknownHostException();
                return dns;
            }
            @Override public List<String> neighbours() { asked.add("search"); return near; }
        }, pool, now::get, place -> news.add(String.valueOf(place)), roams);
    }

    private static String text(StationPlace p) { return String.valueOf(p); }

    @Test public void learnsTheHomeAddressFromDnsAndThenNeedsNoDns() {
        dns = Arrays.asList("203.0.113.9", "10.0.0.5");
        there.put("203.0.113.9:443", StationCheck.Answer.READY);
        there.put("10.0.0.5:443", StationCheck.Answer.READY);
        assertEquals("10.0.0.5:443", text(finder().find()));
        dns = Collections.emptyList();
        asked.clear();
        assertEquals("10.0.0.5:443", text(finder().find()));
        assertEquals(Collections.singletonList("10.0.0.5:443"), asked);
    }

    @Test public void followsTheAnnouncementToAnotherAddressAndRemembersItsDoors() {
        announced = Arrays.asList(new StationPlace("10.0.0.8", 443), new StationPlace("10.0.0.8", 3443), new StationPlace("10.0.0.66", 443));
        there.put("10.0.0.8:443", StationCheck.Answer.READY);
        there.put("10.0.0.8:3443", StationCheck.Answer.READY);
        assertEquals("10.0.0.8:443", text(finder().find()));
        // The proxy stopped, and nothing is announced any more.
        announced = Collections.emptyList();
        there.remove("10.0.0.8:443");
        assertEquals("10.0.0.8:3443", text(finder().find()));
    }

    @Test public void anotherMachineIsNeverUsed() {
        announced = Collections.singletonList(new StationPlace("10.0.0.66", 443));
        dns = Collections.singletonList("10.0.0.67");
        near = Collections.singletonList("10.0.0.68");
        assertNull(finder().find());
        assertFalse(file.exists());
    }

    @Test public void staysWithAStationThatIsRestarting() {
        there.put("10.0.0.5:443", StationCheck.Answer.READY);
        dns = Collections.singletonList("10.0.0.5");
        StationFinder f = finder();
        f.find();
        there.put("10.0.0.5:443", StationCheck.Answer.HERE);
        f.lost();
        asked.clear();
        assertEquals("10.0.0.5:443", text(f.find()));
        assertFalse(asked.contains("dns"));
    }

    @Test public void searchesTheNeighboursLastAndAtMostOnceAMinute() {
        near = Arrays.asList("10.0.0.1", "10.0.0.2");
        StationFinder f = finder();
        assertNull(f.find());
        there.put("10.0.0.2:443", StationCheck.Answer.READY);
        assertNull(f.find());
        now.addAndGet(60_000);
        assertEquals("10.0.0.2:443", text(f.find()));
    }

    @Test public void saysOnceThatTheStationIsLostAndWhenItIsBack() {
        StationFinder f = finder();
        f.find();
        f.lost();
        f.find();
        assertEquals(Collections.singletonList("null"), news);
        dns = Collections.singletonList("10.0.0.5");
        there.put("10.0.0.5:443", StationCheck.Answer.READY);
        f.lost();
        f.find();
        assertEquals(Arrays.asList("null", "10.0.0.5:443"), news);
    }

    @Test public void searchesAgainAtOnceOnAnotherNetwork() {
        StationFinder f = finder();
        assertNull(f.find());
        near = Collections.singletonList("10.0.0.2");
        there.put("10.0.0.2:443", StationCheck.Answer.READY);
        f.networkChanged();
        assertEquals("10.0.0.2:443", text(f.find()));
    }

    @Test public void anOutsideAddressIsUsedButNotSaved() throws Exception {
        dns = Collections.singletonList("203.0.113.9");
        there.put("203.0.113.9:443", StationCheck.Answer.READY);
        assertEquals("203.0.113.9:443", text(finder().find()));
        assertFalse(file.exists());
    }

    @Test public void aFreshAnswerIsNotCheckedAgainForAMinute() {
        dns = Collections.singletonList("10.0.0.5");
        there.put("10.0.0.5:443", StationCheck.Answer.READY);
        StationFinder f = finder();
        f.find();
        asked.clear();
        f.find();
        assertTrue(asked.isEmpty());
        now.addAndGet(60_000);
        f.find();
        assertEquals(Collections.singletonList("10.0.0.5:443"), asked);
    }

    @Test public void aSavedAddressOfAnotherStationIsIgnored() throws Exception {
        java.nio.file.Files.write(file.toPath(), "{\"host\":\"other.test\",\"address\":\"10.0.0.5\",\"ports\":[443]}".getBytes());
        finder().find();
        assertFalse(asked.contains("10.0.0.5:443"));
    }

    @Test public void aDeviceThatLeavesHomeNeverSearchesAStrangersNetwork() {
        near = Collections.singletonList("10.0.0.2");
        there.put("10.0.0.2:443", StationCheck.Answer.READY);
        assertNull(finder(true).find());
        assertFalse(asked.contains("search"));
        assertTrue(asked.contains("mdns"));
    }

    @Test public void onMobileDataOnlyDnsIsAsked() {
        learnHome();
        local = false;
        asked.clear();
        assertNull(finder(true).find());
        assertEquals(Collections.singletonList("dns"), asked);
    }

    @Test public void awayItKeepsTheOutsideWayAndDoesNotWaitForHomeEachMinute() {
        dns = Collections.singletonList("203.0.113.9");
        there.put("203.0.113.9:443", StationCheck.Answer.READY);
        local = false;
        StationFinder f = finder(true);
        assertEquals("203.0.113.9:443", text(f.find()));
        now.addAndGet(60_000);
        asked.clear();
        assertEquals("203.0.113.9:443", text(f.find()));
        assertEquals(Collections.singletonList("203.0.113.9:443"), asked);
    }

    @Test public void backHomeItUsesTheHomeAddressAgainWithNoDns() {
        learnHome();
        dns = Collections.singletonList("203.0.113.9");
        there.put("203.0.113.9:443", StationCheck.Answer.READY);
        there.remove("10.0.0.5:443");
        StationFinder f = finder(true);
        assertEquals("203.0.113.9:443", text(f.find()));
        there.put("10.0.0.5:443", StationCheck.Answer.READY);
        dns = Collections.emptyList();
        f.networkChanged();
        assertEquals("10.0.0.5:443", text(f.find()));
    }

    @Test public void awayWithNoWayHomeItFailsAtOnceForAWhileButNotOnAnotherNetwork() {
        StationFinder f = finder(true);
        assertNull(f.find());
        asked.clear();
        assertNull(f.find());
        assertTrue(asked.isEmpty());
        dns = Collections.singletonList("10.0.0.5");
        there.put("10.0.0.5:443", StationCheck.Answer.READY);
        f.networkChanged();
        assertEquals("10.0.0.5:443", text(f.find()));
    }

    /** 2026-12-27: the VPN was slow to wake on mobile data, and everything went to a sign-in page outside. */
    @Test public void awayAnOutsideAddressThatDoesNotServeIsNoWay() {
        learnHome();
        dns = Collections.singletonList("203.0.113.9");
        there.put("203.0.113.9:443", StationCheck.Answer.HERE);
        there.remove("10.0.0.5:443");
        StationFinder f = finder(true);
        assertNull("a certificate alone is no station outside", f.find());
        there.put("10.0.0.5:443", StationCheck.Answer.READY);
        now.addAndGet(10_000);
        assertEquals("the VPN is up: home again", "10.0.0.5:443", text(f.find()));
    }

    @Test public void overAVpnHomeIsGivenLongerBeforeItIsGivenUp() {
        learnHome();
        vpn = true;
        slow = 3000;
        assertEquals("10.0.0.5:443", text(finder(true).find()));
    }

    @Test public void overAVpnAWorkingOutsideWayIsUsedAtOnceAndLeftForHomeInSeconds() throws Exception {
        learnHome();
        vpn = true;
        dns = Collections.singletonList("203.0.113.9");
        there.put("203.0.113.9:443", StationCheck.Answer.READY);
        there.remove("10.0.0.5:443");
        StationFinder f = finder(true);
        assertEquals("203.0.113.9:443", text(f.find()));
        there.put("10.0.0.5:443", StationCheck.Answer.READY);
        // A VPN carries no announcement: only the address kept from before finds home.
        for (int i = 0; i < 100 && !"10.0.0.5:443".equals(text(f.find())); i++) { now.addAndGet(200); Thread.sleep(10); }
        assertEquals("10.0.0.5:443", text(f.find()));
    }

    /** A screen that stays at home asks for nothing more than before, and gives nothing more time. */
    @Test public void aScreenAtHomeStartsAsItDid() {
        learnHome();
        vpn = true;
        asked.clear();
        assertEquals("10.0.0.5:443", text(finder().find()));
        assertEquals(Collections.singletonList("10.0.0.5:443"), asked);
        slow = 3000;
        asked.clear();
        assertNull(finder().find());
        assertEquals("the saved address once", 1, Collections.frequency(asked, "10.0.0.5:443"));
    }

    /** The network changes while each of the first {@code changes} probes waits for DNS, which gives each its own address. */
    private StationFinder movingAt(int changes) {
        local = false;
        for (int i = 1; i <= 4; i++) there.put("203.0.113." + i + ":443", StationCheck.Answer.READY);
        StationFinder[] f = new StationFinder[1];
        java.util.concurrent.atomic.AtomicInteger probe = new java.util.concurrent.atomic.AtomicInteger();
        onDns = () -> {
            int i = probe.incrementAndGet();
            dns = Collections.singletonList("203.0.113." + i);
            if (i <= changes) f[0].networkChanged();
        };
        return f[0] = finder(true);
    }

    @Test public void aChangeDuringTheFirstOrSecondProbeIsAnsweredByTheNextOne() {
        for (int changes = 1; changes <= 2; changes++) {
            news.clear();
            String fresh = "203.0.113." + (changes + 1) + ":443";
            assertEquals(fresh, text(movingAt(changes).find()));
            assertEquals("only what was found on this network is told", Collections.singletonList(fresh), news);
        }
    }

    @Test public void aChangeDuringAllThreeProbesIsNotFoundAndTheNextCallLooksAtOnce() {
        StationFinder f = movingAt(3);
        assertNull(f.find());
        assertEquals(Collections.emptyList(), news);
        assertEquals("203.0.113.4:443", text(f.find()));
    }

    @Test(timeout = 10_000) public void everyCallerWaitingDuringAChangeGetsTheNewAnswer() throws Exception {
        there.put("203.0.113.1:443", StationCheck.Answer.READY);
        there.put("203.0.113.2:443", StationCheck.Answer.READY);
        dns = Collections.singletonList("203.0.113.1");
        local = false;
        java.util.concurrent.CountDownLatch asking = new java.util.concurrent.CountDownLatch(1), go = new java.util.concurrent.CountDownLatch(1);
        onCheck = (place, ms) -> { if (place.equals("203.0.113.1:443")) { asking.countDown(); go.await(); } };
        StationFinder f = finder(true);
        java.util.concurrent.Future<StationPlace> one = pool.submit(f::find);
        asking.await();
        java.util.concurrent.Future<StationPlace> two = pool.submit(f::find);
        dns = Collections.singletonList("203.0.113.2");
        f.networkChanged();
        java.util.concurrent.Future<StationPlace> three = pool.submit(f::find);
        go.countDown();
        for (java.util.concurrent.Future<StationPlace> each : Arrays.asList(one, two, three)) assertEquals("203.0.113.2:443", text(each.get()));
        assertEquals(Collections.singletonList("203.0.113.2:443"), news);
    }

    @Test(timeout = 10_000) public void aBackgroundSearchThatEndsOnAnotherNetworkIsDroppedEverywhere() throws Exception {
        there.put("203.0.113.9:443", StationCheck.Answer.READY);
        there.put("10.9.8.7:443", StationCheck.Answer.READY);
        dns = Collections.singletonList("203.0.113.9");
        announced = Collections.singletonList(new StationPlace("10.9.8.7", 443));
        java.util.concurrent.CountDownLatch asking = new java.util.concurrent.CountDownLatch(1), go = new java.util.concurrent.CountDownLatch(1);
        onCheck = (place, ms) -> { if (place.equals("10.9.8.7:443")) { asking.countDown(); go.await(); } };
        StationFinder f = finder(true);
        f.find();
        asking.await();
        local = false;
        f.networkChanged();
        assertEquals("203.0.113.9:443", text(f.find()));
        go.countDown();
        pool.shutdown();
        assertTrue(pool.awaitTermination(5, java.util.concurrent.TimeUnit.SECONDS));
        assertEquals("203.0.113.9:443", text(f.find()));
        assertFalse(news.contains("10.9.8.7:443"));
        assertFalse(file.exists());
    }

    /** Home is saved, and DNS gives an outside address that serves. */
    private void homeSavedAndAWayOutside() {
        dns = Collections.singletonList("10.9.8.7");
        there.put("10.9.8.7:443", StationCheck.Answer.READY);
        finder(true).find();
        news.clear();
        dns = Collections.singletonList("203.0.113.9");
        there.put("203.0.113.9:443", StationCheck.Answer.READY);
    }

    @Test public void aVpnThatComesUpDuringALookIsNotAnsweredWithTheOldNetwork() {
        homeSavedAndAWayOutside();
        local = false;
        StationFinder f = finder(true);
        onDns = () -> { if (!local) { local = true; f.networkChanged(); } };
        assertEquals("10.9.8.7:443", text(f.find()));
    }

    @Test(timeout = 10_000) public void theTryForHomeOverAVpnIsDroppedWhenItEndsOnAnotherNetwork() throws Exception {
        homeSavedAndAWayOutside();
        there.remove("10.9.8.7:443");
        vpn = true;
        java.util.concurrent.CountDownLatch asking = new java.util.concurrent.CountDownLatch(1), go = new java.util.concurrent.CountDownLatch(1);
        onCheck = (place, ms) -> { if (place.equals("10.9.8.7:443") && ms > 1500) { asking.countDown(); go.await(); } };
        StationFinder f = finder(true);
        assertEquals("203.0.113.9:443", text(f.find()));
        asking.await();
        local = vpn = false;
        f.networkChanged();
        assertEquals("203.0.113.9:443", text(f.find()));
        there.put("10.9.8.7:443", StationCheck.Answer.READY);
        go.countDown();
        pool.shutdown();
        assertTrue(pool.awaitTermination(5, java.util.concurrent.TimeUnit.SECONDS));
        assertEquals("203.0.113.9:443", text(f.find()));
        assertFalse(news.contains("10.9.8.7:443"));
    }

    /** The same network: the background try has found home while the lookup still waits for DNS. */
    @Test(timeout = 10_000) public void aLookupDoesNotReplaceTheHomeAddressFoundWhileItRan() {
        homeSavedAndAWayOutside();
        vpn = true;
        slow = 2000;
        onDns = () -> { while (!news.contains("10.9.8.7:443")) Thread.onSpinWait(); };
        StationFinder f = finder(true);
        assertEquals("10.9.8.7:443", text(f.find()));
        assertEquals("10.9.8.7:443", text(f.find()));
        assertEquals(Collections.singletonList("10.9.8.7:443"), news);
    }

    @Test public void theSameWifiAgainAsksOnlyTheSavedAddressAndDns() {
        homeSavedAndAWayOutside();
        StationFinder f = finder(true);
        f.find();
        f.networkChanged();
        asked.clear();
        assertEquals("10.9.8.7:443", text(f.find()));
        assertFalse(asked.contains("mdns"));
        assertFalse(asked.contains("203.0.113.9:443"));
    }

    private void learnHome() {
        dns = Collections.singletonList("10.0.0.5");
        there.put("10.0.0.5:443", StationCheck.Answer.READY);
        finder(true).find();
        dns = Collections.emptyList();
    }

    @Test public void aMobileCarriersLinkIsNotAHomeNetwork() {
        for (String yes : new String[] { "rmnet_data0", "v4-rmnet_data2", "ccmni1" }) assertTrue(yes, StationRoute.mobile(yes));
        for (String no : new String[] { "wlan0", "eth0", "tun0", "swlan0" }) assertFalse(no, StationRoute.mobile(no));
        for (String yes : new String[] { "tun0", "wg0", "ppp0" }) assertTrue(yes, StationRoute.tunnel(yes));
        for (String no : new String[] { "wlan0", "rmnet_data0", "eth0" }) assertFalse(no, StationRoute.tunnel(no));
    }

    @Test public void readsTheAnnouncementAndRefusesNonsense() {
        // One SRV answer: hall._dayside._tcp.local, port 3443.
        java.io.ByteArrayOutputStream m = new java.io.ByteArrayOutputStream();
        m.write(new byte[] { 0, 0, (byte) 0x84, 0, 0, 0, 0, 1, 0, 0, 0, 0 }, 0, 12);
        for (String part : new String[] { "hall", "_dayside", "_tcp", "local" }) { m.write(part.length()); m.write(part.getBytes(), 0, part.length()); }
        m.write(new byte[] { 0, 0, 33, 0, 1, 0, 0, 0, 60, 0, 7, 0, 0, 0, 0, 0x0d, 0x73, 0 }, 0, 18);
        byte[] ok = m.toByteArray();
        assertEquals(Collections.singletonList(3443), StationAnnounced.portsIn(ok, ok.length));
        for (int cut = 0; cut < ok.length - 3; cut++) assertEquals(Collections.emptyList(), StationAnnounced.portsIn(ok, cut));
        byte[] loop = new byte[20];
        loop[5] = 1; loop[12] = (byte) 0xc0; loop[13] = 12;
        assertEquals(Collections.emptyList(), StationAnnounced.portsIn(loop, loop.length));
    }

    @Test public void neighboursAreThisNetworkOnly() {
        List<String> around = StationRoute.around(Collections.singletonList("10.0.0.7"));
        assertEquals(253, around.size());
        assertFalse(around.contains("10.0.0.7"));
    }

    @Test public void onlyANamedHttpsStationIsLookedFor() {
        assertArrayEquals(new String[] { "station.test", "443" }, StationRoute.routable("https://station.test"));
        assertArrayEquals(new String[] { "station.test", "8443" }, StationRoute.routable("https://Station.test:8443"));
        for (String no : new String[] { "", "http://station.test", "https://10.0.0.5", "https://localhost" }) assertNull(no, StationRoute.routable(no));
    }
}
