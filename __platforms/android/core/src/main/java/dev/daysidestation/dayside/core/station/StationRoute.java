package dev.daysidestation.dayside.core.station;

import java.io.File;
import java.io.IOException;
import java.net.InetAddress;
import java.net.InterfaceAddress;
import java.net.InetSocketAddress;
import java.net.NetworkInterface;
import java.net.Proxy;
import java.net.ProxySelector;
import java.net.SocketAddress;
import java.net.URI;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.List;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.TimeUnit;
import java.util.function.Consumer;
import java.util.function.Supplier;
import javax.net.ssl.HttpsURLConnection;
import javax.net.ssl.SSLSocketFactory;

/**
 * This app's way to the station: one carrier for the whole process. The app's own HTTPS requests
 * take it by themselves, through the process's proxy choice, so no caller changes; the web page
 * is pointed at it by the web host. Every other address is reached as before.
 */
public final class StationRoute {
    private static volatile StationRoute running;

    private final File file;
    /** The station's https origin, or "" when this device should not look for it. */
    private final Supplier<String> origin;
    /** Whether this device leaves home (station.roams). */
    private final Supplier<Boolean> roams;
    private final Consumer<String> log;
    private final ExecutorService pool = Executors.newCachedThreadPool(r -> daemon(r, "dayside-station"));
    private final ScheduledExecutorService timer = Executors.newSingleThreadScheduledExecutor(r -> daemon(r, "dayside-station-timer"));
    private final Selector selector = new Selector();

    // Guarded by this.
    private String serving = "";
    private boolean away;
    private StationFinder finder;
    private StationCarrier carrier;
    private boolean stopped;
    /** What the selector and the web host read. Null while there is no carrier. */
    private volatile Way way;

    private static final class Way {
        final String host;
        final int port, door;
        Way(String host, int port, int door) { this.host = host; this.port = port; this.door = door; }
    }

    private StationRoute(File file, Supplier<String> origin, Supplier<Boolean> roams, Consumer<String> log) {
        this.file = file;
        this.origin = origin;
        this.roams = roams;
        this.log = log;
    }

    public static synchronized void start(File file, Supplier<String> origin, Supplier<Boolean> roams, Consumer<String> log) {
        stop();
        StationRoute route = new StationRoute(file, origin, roams, log);
        running = route;
        // Once for the process: the way is asked at every connection.
        SSLSocketFactory now = HttpsURLConnection.getDefaultSSLSocketFactory();
        if (!(now instanceof CarriedOnly)) HttpsURLConnection.setDefaultSSLSocketFactory(new CarriedOnly(now, StationRoute::carriedOnly));
        route.sync();
    }

    public static synchronized void stop() {
        StationRoute route = running;
        running = null;
        if (route != null) route.end();
    }

    /** The settings may have changed. */
    public static void refresh() { StationRoute route = running; if (route != null) route.sync(); }

    /** Another network, or the same one again: old answers are no longer trusted. */
    public static void networkChanged() {
        StationRoute route = running;
        if (route == null) return;
        route.sync();
        synchronized (route) { if (route.finder != null) route.finder.networkChanged(); }
    }

    /** Whether this device leaves home: then the station is reached through the carrier or not at all. */
    public static boolean leavesHome() { StationRoute route = running; return route != null && route.roams.get(); }

    private static boolean carriedOnly(String host) {
        StationRoute route = running;
        Way w = route == null ? null : route.way;
        return w != null && w.host.equalsIgnoreCase(host) && route.roams.get();
    }

    /** For the web host: { "host:port" to carry, the carrier's port on this device }, or null for none. */
    public static String[] forPage() {
        refresh();
        StationRoute route = running;
        Way w = route == null ? null : route.way;
        return w == null ? null : new String[] { w.host + ":" + w.port, String.valueOf(w.door) };
    }

    /**
     * Where {@code host} is, for a caller that opens its own connection on the usual port. Null when
     * this route does not serve it or cannot tell: the caller then asks DNS. Blocks while it looks.
     */
    public static InetAddress address(String host, int port) {
        StationRoute route = running;
        StationFinder looking = null;
        if (route != null) synchronized (route) {
            Way w = route.way;
            if (w != null && w.host.equalsIgnoreCase(host) && w.port == port) looking = route.finder;
        }
        StationPlace place = looking == null ? null : looking.find();
        if (place == null || place.port != port) return null;
        try { return InetAddress.getByAddress(host, InetAddress.getByName(place.address).getAddress()); }
        catch (java.net.UnknownHostException notAnAddress) { return null; }
    }

    /** { host, port } of an https origin with a name, or null: only a name can be checked by certificate. */
    static String[] routable(String origin) {
        try {
            URI uri = new URI(origin);
            String host = uri.getHost();
            if (!"https".equalsIgnoreCase(uri.getScheme()) || host == null || host.startsWith("[")
                    || host.matches("[0-9.]+") || host.equalsIgnoreCase("localhost")) return null;
            return new String[] { host.toLowerCase(java.util.Locale.ROOT), String.valueOf(uri.getPort() < 0 ? 443 : uri.getPort()) };
        } catch (Exception notAnOrigin) {
            return null;
        }
    }

    private synchronized void sync() {
        if (stopped) return;
        String wanted;
        try { wanted = origin.get(); } catch (RuntimeException notConfigured) { wanted = ""; }
        boolean leaves = roams.get();
        if (!wanted.equals(serving) || leaves != away) {
            if (carrier != null) carrier.close();
            carrier = null;
            finder = null;
            way = null;
            serving = wanted;
            away = leaves;
            String[] at = routable(wanted);
            if (at != null) try {
                int port = Integer.parseInt(at[1]);
                finder = new StationFinder(at[0], port, file, StationCheck.certificate(at[0],
                        (SSLSocketFactory) SSLSocketFactory.getDefault(), timer), new HomeNetwork(at[0], leaves, pool), pool,
                        () -> System.nanoTime() / 1_000_000L, place -> log.accept(place == null ? "station not found" : "station is at " + place), leaves);
                carrier = new StationCarrier(at[0], port, finder, pool);
                way = new Way(at[0], port, carrier.port());
            } catch (IOException noDoor) {
                finder = null;
                serving = "";
                log.accept("station carrier not opened: " + noDoor);
            }
        }
        selector.install(way != null);
    }

    private synchronized void end() {
        stopped = true;
        selector.install(false);
        way = null;
        if (carrier != null) carrier.close();
        pool.shutdownNow();
        timer.shutdownNow();
    }

    /**
     * Sends https requests for the station through the carrier, and straight on if that fails (not for a device that leaves home).
     * Android puts its own selector back when the network's proxy changes, so this is
     * installed again at every network change.
     */
    private final class Selector extends ProxySelector {
        private ProxySelector before;

        void install(boolean on) {
            ProxySelector now = ProxySelector.getDefault();
            if (on && now != this) { before = now; ProxySelector.setDefault(this); }
            else if (!on && now == this) ProxySelector.setDefault(before);
        }

        @Override public List<Proxy> select(URI uri) {
            Way w = way;
            if (w != null && "https".equalsIgnoreCase(uri.getScheme()) && w.host.equalsIgnoreCase(uri.getHost())
                    && w.port == (uri.getPort() < 0 ? 443 : uri.getPort())) {
                Proxy carried = new Proxy(Proxy.Type.HTTP, new InetSocketAddress("127.0.0.1", w.door));
                // Away from home, straight on is the address DNS gives, which the carrier has just found not to serve.
                // HttpsURLConnection tries it all the same: CarriedOnly refuses it.
                return roams.get() ? Collections.singletonList(carried) : Arrays.asList(carried, Proxy.NO_PROXY);
            }
            ProxySelector other = before;
            return other == null ? Collections.singletonList(Proxy.NO_PROXY) : other.select(uri);
        }

        @Override public void connectFailed(URI uri, SocketAddress address, IOException failure) {
            ProxySelector other = before;
            Way w = way;
            if (other != null && (w == null || !w.host.equalsIgnoreCase(uri.getHost()))) other.connectFailed(uri, address, failure);
        }
    }

    private static Thread daemon(Runnable r, String name) {
        Thread t = new Thread(r, name);
        t.setDaemon(true);
        return t;
    }

    private static final class HomeNetwork implements StationFinder.Network {
        private final String host;
        private final boolean leaves;
        private final ExecutorService pool;

        HomeNetwork(String host, boolean leaves, ExecutorService pool) { this.host = host; this.leaves = leaves; this.pool = pool; }

        @Override public boolean local() { return !own().isEmpty() || vpn(); }

        @Override public boolean vpn() {
            try {
                for (NetworkInterface card : Collections.list(NetworkInterface.getNetworkInterfaces())) {
                    if (card.isUp() && tunnel(card.getName())) return true;
                }
            } catch (Exception noNetwork) { /* None. */ }
            return false;
        }

        private List<String> own() {
            List<String> out = new ArrayList<>();
            try {
                for (NetworkInterface card : Collections.list(NetworkInterface.getNetworkInterfaces())) {
                    if (!card.isUp() || card.isLoopback() || (leaves && mobile(card.getName()))) continue;
                    for (InterfaceAddress a : card.getInterfaceAddresses()) {
                        String address = a.getAddress().getHostAddress();
                        if (StationPlace.home(address)) out.add(address);
                    }
                }
            } catch (Exception noNetwork) { /* None. */ }
            return out;
        }

        @Override public List<StationPlace> announced() {
            List<Future<List<StationPlace>>> asked = new ArrayList<>();
            for (String address : own()) asked.add(pool.submit(() -> StationAnnounced.ask(address, 1200)));
            List<StationPlace> found = new ArrayList<>();
            for (Future<List<StationPlace>> answer : asked) {
                try { found.addAll(answer.get(3, TimeUnit.SECONDS)); } catch (Exception none) { /* Not on this one. */ }
            }
            found.sort((a, b) -> a.port - b.port);
            return found;
        }

        @Override public List<String> resolve() throws Exception {
            List<String> out = new ArrayList<>();
            for (InetAddress a : InetAddress.getAllByName(host)) out.add(a.getHostAddress());
            return out;
        }

        @Override public List<String> neighbours() { return around(own()); }
    }

    /** A mobile carrier's link. Its addresses look like a home's, and are the carrier's own. */
    static boolean mobile(String card) { return card.matches("(v4-)?(rmnet|r_rmnet|ccmni|pdp|seth|wwan|clat|umts|usb_rmnet).*"); }

    /** A VPN's link. */
    static boolean tunnel(String card) { return card.matches("(tun|tap|wg|ppp|ipsec|utun)\\d.*"); }

    static List<String> around(List<String> own) {
        List<String> out = new ArrayList<>();
        for (String address : own) {
            String base = address.substring(0, address.lastIndexOf('.') + 1);
            for (int i = 1; i <= 254; i++) if (!own.contains(base + i) && !out.contains(base + i)) out.add(base + i);
        }
        return out;
    }
}
