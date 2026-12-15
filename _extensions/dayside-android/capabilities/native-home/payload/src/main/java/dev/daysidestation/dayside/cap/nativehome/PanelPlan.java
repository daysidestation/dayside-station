package dev.daysidestation.dayside.cap.nativehome;

import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.Random;
import java.util.regex.Pattern;

/**
 * The photo panels on the locked home (home.panels): which saved queries, and when each
 * panel changes. Pure.
 *
 * home.panels names the household's saved queries in order, comma-separated, such as
 * "a-photos,b-photos": one panel each, fed by GET /api/v1/queue/query:<name>. The tablet
 * holds no name of its own; the list is the device's runtime config.
 *
 * An entry may name whose panel it is, "<user id>=<query>" ("a=a-photos"): a tap on that
 * panel opens that person's page. A panel without a person is view only.
 *
 * Pace: one panel changes every STAGGER_MS, in turn, so with four panels each changes once a
 * minute, 15 s after the one before it. The turn is read from the wall clock, so the panels
 * keep their rhythm across a pause.
 */
final class PanelPlan {
    /** One per corner of the home. */
    static final int MAX_PANELS = 4;
    static final long STAGGER_MS = 15_000L;
    private static final Pattern NAME = Pattern.compile("[a-z0-9][a-z0-9-]{0,62}");

    private PanelPlan() { }

    /** The query names, or IllegalArgumentException. Empty: no panels. */
    static List<String> parse(String setting) {
        List<String> out = new ArrayList<>();
        for (String[] e : entries(setting)) {
            if (out.contains(e[1])) throw new IllegalArgumentException("'" + e[1] + "' is listed twice");
            out.add(e[1]);
        }
        return out;
    }

    /** Each panel's person (a household user id), or "" for a view-only panel, in panel order. */
    static List<String> people(String setting) {
        List<String> out = new ArrayList<>();
        for (String[] e : entries(setting)) out.add(e[0]);
        return out;
    }

    /** {person or "", query} per entry, or IllegalArgumentException. */
    private static List<String[]> entries(String setting) {
        List<String[]> out = new ArrayList<>();
        if (setting == null || setting.trim().isEmpty()) return out;
        for (String raw : setting.split(",")) {
            String entry = raw.trim();
            int colon = entry.indexOf('=');
            String person = colon < 0 ? "" : entry.substring(0, colon).trim();
            String name = colon < 0 ? entry : entry.substring(colon + 1).trim();
            if (colon >= 0 && !NAME.matcher(person).matches()) throw new IllegalArgumentException("'" + person + "' is not a user id (a-z, 0-9, '-')");
            if (!NAME.matcher(name).matches()) throw new IllegalArgumentException("'" + name + "' is not a saved query's name (a-z, 0-9, '-')");
            out.add(new String[] { person, name });
        }
        if (out.size() > MAX_PANELS) throw new IllegalArgumentException("at most " + MAX_PANELS + " panels");
        return out;
    }

    /** null when the setting is valid, else why not (a SettingsRegistry rule). */
    static String problem(Object value) {
        try { parse((String) value); return null; }
        catch (IllegalArgumentException e) { return e.getMessage(); }
    }

    /** The panel whose turn it is at this time, of n. */
    static int turn(long nowMs, int n) {
        if (n <= 0) return -1;
        return (int) Math.floorMod(Math.floorDiv(nowMs, STAGGER_MS), (long) n);
    }

    /** Milliseconds from now to the next turn. */
    static long untilNextTurn(long nowMs) {
        return STAGGER_MS - Math.floorMod(nowMs, STAGGER_MS);
    }

    /**
     * One panel's order through its photos: every photo once, in a shuffled order, then
     * shuffled again, never showing the same photo twice in a row across a reshuffle.
     */
    static final class Order {
        private final Random random;
        private List<String> deck = new ArrayList<>();
        private int at;
        private String last;

        Order(Random random) { this.random = random; }

        /** The next of these photos, or null when there are none. */
        synchronized String next(List<String> photos) {
            if (photos.isEmpty()) return null;
            if (at >= deck.size() || !deck.containsAll(photos) || !photos.containsAll(deck)) {
                deck = new ArrayList<>(photos);
                Collections.shuffle(deck, random);
                if (deck.size() > 1 && deck.get(0).equals(last)) Collections.swap(deck, 0, deck.size() - 1);
                at = 0;
            }
            last = deck.get(at++);
            return last;
        }
    }
}
