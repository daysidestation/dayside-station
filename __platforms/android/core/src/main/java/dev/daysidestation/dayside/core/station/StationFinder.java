package dev.daysidestation.dayside.core.station;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.File;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.StandardCopyOption;
import java.util.ArrayList;
import java.util.Collection;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Queue;
import java.util.concurrent.Callable;
import java.util.concurrent.ConcurrentLinkedQueue;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicReference;
import java.util.function.Consumer;
import java.util.function.LongSupplier;

/**
 * Where the station is right now. It works with no DNS and no internet, follows the station to
 * another address, and to its own HTTPS port when the reverse proxy stops. The order and the
 * checks are in __docs/reference/core/finding-the-station.md; the Linux screens' version is
 * __platforms/linux/terminal/address.mjs. Change them together.
 */
final class StationFinder {
    /** What this device can learn from the network it is on. */
    interface Network {
        /** Whether this device is on Wi-Fi, a cable or a VPN, where the station's home address could answer. */
        default boolean local() { return true; }
        /** Whether a VPN is up. It can take seconds to wake, and carries no announcement. */
        default boolean vpn() { return false; }
        List<StationPlace> announced();
        List<String> resolve() throws Exception;
        /** The other addresses of this device's own home network. */
        List<String> neighbours();
    }

    private static final long FRESH_MS = 60_000, SEARCH_MS = 60_000, HOMEWARD_MS = 600_000, VPN_HOMEWARD_MS = 10_000;
    private static final long MISSED_MS = 10_000;
    private static final long NEVER = Long.MIN_VALUE / 2;
    /** How long home gets over a VPN after the first try: it may have to wake, and mobile data is slow. */
    private static final int[] VPN_TRIES_MS = { 2500, 3500 };
    private static final int CHECK_MS = 1500, OUTSIDE_MS = 3000, NEIGHBOUR_MS = 800, WIDTH = 32, MOST_PORTS = 4;

    private final String host;
    private final int port;
    private final File file;
    private final StationCheck check;
    private final Network network;
    private final ExecutorService pool;
    private final LongSupplier clock;
    private final Consumer<StationPlace> moved;
    /** This device leaves home (station.roams). */
    private final boolean roams;

    // Guarded by this.
    private String saved;
    private List<Integer> ports = new ArrayList<>();
    private StationPlace current;
    private long checkedAt = NEVER, searchedAt = NEVER, missedAt = NEVER;
    private Future<StationPlace> looking, searching;
    private boolean missing;
    /** Counts network changes, and home addresses found: what a probe finds is judged by both as they were when it began. */
    private int moves, homes;

    private static final class Start {
        final int moves, homes;
        Start(int moves, int homes) { this.moves = moves; this.homes = homes; }
    }

    private synchronized Start start() { return new Start(moves, homes); }

    /** Whether a device that leaves home changed network since: the answer belongs to the old one. Guarded by this. */
    private boolean old(Start began) { return roams && began.moves != moves; }

    /** Whether home was found since, on this network: that stays. Guarded by this. */
    private boolean homeSince(Start began) { return roams && began.homes != homes; }

    StationFinder(String host, int port, File file, StationCheck check, Network network, ExecutorService pool,
                  LongSupplier clock, Consumer<StationPlace> moved, boolean roams) {
        this.host = host;
        this.port = port;
        this.file = file;
        this.check = check;
        this.network = network;
        this.pool = pool;
        this.clock = clock;
        this.moved = moved;
        this.roams = roams;
        LinkedHashSet<Integer> doors = new LinkedHashSet<>();
        doors.add(port);
        try {
            JSONObject kept = new JSONObject(new String(Files.readAllBytes(file.toPath()), StandardCharsets.UTF_8));
            if (host.equals(kept.optString("host")) && StationPlace.home(kept.optString("address"))) {
                saved = kept.getString("address");
                JSONArray more = kept.optJSONArray("ports");
                for (int i = 0; more != null && i < more.length() && doors.size() < MOST_PORTS; i++) doors.add(more.getInt(i));
            }
        } catch (Exception firstStart) { /* Nothing saved yet. */ }
        ports.addAll(doors);
    }

    /** A checked place, or null when the station cannot be found. Blocks while it looks. */
    StationPlace find() {
        Future<StationPlace> look;
        // Before the way home is looked for: what that finds counts as news to this look too.
        Start first = start();
        homeward();
        synchronized (this) {
            if (current != null && clock.getAsLong() - checkedAt < FRESH_MS) return current;
            // Away from home with no way there: callers fail at once, as they would with no finder.
            if (roams && clock.getAsLong() - missedAt < MISSED_MS) return null;
            if (looking == null) looking = pool.submit(() -> lookOnce(first));
            look = looking;
        }
        return get(look, 30_000);
    }

    /** Over a VPN the way home comes back within seconds, whatever is in use meanwhile. Never waits. */
    private void homeward() {
        synchronized (this) {
            if (!roams || saved == null || current != null && current.home()
                    || clock.getAsLong() - searchedAt < VPN_HOMEWARD_MS) return;
        }
        if (network.vpn()) search(VPN_HOMEWARD_MS, start());
    }

    /** The last answer did not work: look again. */
    synchronized void lost() { checkedAt = NEVER; }

    /** This device is on another network, or back on one: everything may be tried again. */
    synchronized void networkChanged() {
        moves++;
        checkedAt = NEVER;
        searchedAt = NEVER;
        missedAt = NEVER;
        if (roams) { current = null; searching = null; }
    }

    private StationPlace lookOnce(Start first) {
        for (int turn = 1; ; turn++) {
            Start began = turn == 1 ? first : start();
            StationPlace place = null;
            try { place = roams ? lookAway(began) : look(began); } catch (RuntimeException stopping) { /* Not found. */ }
            boolean news;
            synchronized (this) {
                boolean old = old(began);
                if (old && turn < 3) continue;
                looking = null;
                // A network that keeps changing: not found, and the next caller looks at once.
                if (old) return null;
                if (homeSince(began)) place = current;
                current = place;
                if (place == null) missedAt = clock.getAsLong();
                news = place == null && !missing;
                missing = place == null;
            }
            // Said once, not at every try.
            if (news) moved.accept(null);
            return place;
        }
    }

    private StationPlace look(Start began) {
        List<StationPlace> known = new ArrayList<>();
        synchronized (this) { known.addAll(kept()); }
        Found kept = best(known, CHECK_MS);
        if (kept != null && kept.ready) return settle(kept.place, null, began);
        List<StationPlace> claims = network.announced();
        Found told = best(claims, CHECK_MS);
        if (told != null && told.ready) return settle(told.place, claims, began);
        // The station is there but not answering, as during a restart. Stay with it.
        if (kept != null) return settle(kept.place, null, began);
        if (told != null) return settle(told.place, claims, began);
        Found answered = byName(get(pool.submit((Callable<List<String>>) network::resolve), OUTSIDE_MS));
        if (answered != null) {
            // It works from outside, so nothing waits. The way home is looked for meanwhile.
            if (!answered.place.home()) search(HOMEWARD_MS, began);
            return settle(answered.place, null, began);
        }
        Future<StationPlace> last = search(SEARCH_MS, began);
        return last == null ? null : get(last, 20_000);
    }

    /**
     * The same places for a device that leaves home. DNS is asked meanwhile, so another network
     * costs no wait; a way that works from outside is kept while it does; and a stranger's network
     * is never searched address by address. An address outside must serve: a certificate alone may be
     * a sign-in page or a refusal in front of the station. Over a VPN home gets longer to answer.
     */
    private StationPlace lookAway(Start began) {
        boolean local = network.local();
        StationPlace now;
        List<StationPlace> known;
        synchronized (this) {
            now = current;
            known = local ? kept() : new ArrayList<>();
        }
        if (now != null && !now.home()) {
            Found still = best(java.util.Collections.singletonList(now), OUTSIDE_MS);
            if (still != null && still.ready) {
                if (local) search(HOMEWARD_MS, began);
                return settle(now, null, began);
            }
        }
        Future<List<String>> names = pool.submit((Callable<List<String>>) network::resolve);
        Found kept = best(known, CHECK_MS);
        if (kept != null) return settle(kept.place, null, began);
        Future<Found> later = known.isEmpty() || !network.vpn() ? null : pool.submit(() -> patiently(known));
        Found answered = byName(get(names, OUTSIDE_MS));
        if (answered != null && (answered.ready || answered.place.home())) {
            if (local && !answered.place.home()) search(HOMEWARD_MS, began);
            return settle(answered.place, null, began);
        }
        if (!local) return null;
        Found woken = later == null ? null : get(later, 10_000);
        if (woken != null) return settle(woken.place, null, began);
        List<StationPlace> claims = network.announced();
        Found told = best(claims, CHECK_MS);
        return told == null ? null : settle(told.place, claims, began);
    }

    /** The home address kept from before, at each of its doors. Guarded by this. */
    private List<StationPlace> kept() {
        List<StationPlace> out = new ArrayList<>();
        if (saved != null) for (int door : ports) out.add(new StationPlace(saved, door));
        return out;
    }

    private Found patiently(List<StationPlace> known) {
        Found found = null;
        for (int i = 0; found == null && i < VPN_TRIES_MS.length; i++) found = best(known, VPN_TRIES_MS[i]);
        return found;
    }

    /** The best of the addresses DNS gave. One at home is used before one outside. */
    private Found byName(List<String> addresses) {
        List<StationPlace> named = new ArrayList<>();
        if (addresses != null) {
            for (String a : addresses) if (StationPlace.home(a)) named.add(new StationPlace(a, port));
            for (String a : addresses) if (!StationPlace.home(a)) named.add(new StationPlace(a, port));
        }
        return best(named.size() > 4 ? named.subList(0, 4) : named, OUTSIDE_MS);
    }

    /** The search under way, a new one, or null when the last one is too recent. */
    private synchronized Future<StationPlace> search(long every, Start began) {
        if (old(began)) return null;
        if (searching != null) return searching;
        if (clock.getAsLong() - searchedAt < every) return null;
        searchedAt = clock.getAsLong();
        Start now = start();
        searching = pool.submit(() -> {
            try {
                if (roams) {
                    List<StationPlace> known;
                    synchronized (this) { known = kept(); }
                    Found home = best(known, VPN_TRIES_MS[0]);
                    if (home != null && home.ready) return settle(home.place, null, now);
                }
                List<StationPlace> claims = network.announced();
                Found told = best(claims, CHECK_MS);
                if (told != null) return settle(told.place, claims, now);
                StationPlace found = roams ? null : anyNeighbour();
                return found == null ? null : settle(found, null, now);
            } finally {
                synchronized (this) { if (!old(now)) searching = null; }
            }
        });
        return searching;
    }

    private StationPlace anyNeighbour() {
        Queue<String> queue = new ConcurrentLinkedQueue<>(network.neighbours());
        AtomicReference<StationPlace> found = new AtomicReference<>();
        List<Future<?>> hands = new ArrayList<>();
        for (int i = 0; i < WIDTH; i++) hands.add(pool.submit(() -> {
            for (String a; found.get() == null && (a = queue.poll()) != null; ) {
                StationPlace place = new StationPlace(a, port);
                if (check.at(place, NEIGHBOUR_MS) != StationCheck.Answer.NONE) found.compareAndSet(null, place);
            }
        }));
        for (Future<?> hand : hands) get(hand, 15_000);
        return found.get();
    }

    private static final class Found {
        final StationPlace place;
        final boolean ready;
        Found(StationPlace place, boolean ready) { this.place = place; this.ready = ready; }
    }

    /** The first place, in order, where the station answers; otherwise the first that holds its certificate. */
    private Found best(Collection<StationPlace> places, int timeoutMs) {
        List<StationPlace> order = new ArrayList<>(places);
        List<Future<StationCheck.Answer>> answers = new ArrayList<>();
        for (StationPlace place : order) answers.add(pool.submit(() -> check.at(place, timeoutMs)));
        StationPlace here = null;
        for (int i = 0; i < order.size(); i++) {
            StationCheck.Answer answer = get(answers.get(i), timeoutMs + 1000);
            if (answer == StationCheck.Answer.READY) return new Found(order.get(i), true);
            if (answer == StationCheck.Answer.HERE && here == null) here = order.get(i);
        }
        return here == null ? null : new Found(here, false);
    }

    /** The one way to an answer. Dropped (null) on another network; a home address found meanwhile stays the answer. */
    private StationPlace settle(StationPlace place, List<StationPlace> claims, Start began) {
        boolean news;
        synchronized (this) {
            if (old(began)) return null;
            if (homeSince(began)) return current;
            news = !place.equals(current);
            current = place;
            checkedAt = clock.getAsLong();
            if (place.home()) {
                homes++;
                LinkedHashSet<Integer> doors = new LinkedHashSet<>(ports);
                if (claims != null) for (StationPlace claim : claims) {
                    if (claim.address.equals(place.address) && doors.size() < MOST_PORTS) doors.add(claim.port);
                }
                if (!place.address.equals(saved) || doors.size() != ports.size()) {
                    saved = place.address;
                    ports = new ArrayList<>(doors);
                    save();
                }
            }
        }
        if (news) moved.accept(place);
        return place;
    }

    private void save() {
        try {
            File next = new File(file.getPath() + ".new");
            Files.write(next.toPath(), new JSONObject().put("host", host).put("address", saved)
                    .put("ports", new JSONArray(ports)).toString().getBytes(StandardCharsets.UTF_8));
            Files.move(next.toPath(), file.toPath(), StandardCopyOption.REPLACE_EXISTING);
        } catch (Exception notSaved) { /* Found again at the next start. */ }
    }

    private static <T> T get(Future<T> answer, long timeoutMs) {
        try {
            return answer.get(timeoutMs, TimeUnit.MILLISECONDS);
        } catch (InterruptedException stopping) {
            Thread.currentThread().interrupt();
            return null;
        } catch (Exception none) {
            return null;
        }
    }
}
