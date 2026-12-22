package dev.daysidestation.dayside.cap.mediaservice.shell;

import java.util.LinkedHashMap;
import java.util.Map;

/**
 * The Library's shelves, warm (owner, 2026-12-15: "the first branch of each menu … should be preloaded"): once the
 * Library has drawn home's shelves, each shelf's first page is asked for in the background, one at a time, and held
 * here for a few minutes, so opening a shelf draws its rows at once instead of a loading page. Process memory only:
 * a film or show level is never written to disk (its marks are true only now), and a few minutes keeps them so.
 */
final class ShelfWarm {
    private ShelfWarm() { }

    /** How long a warm answer stands in for home's (ms). */
    static final long FRESH_MS = 3 * 60 * 1000L;
    /** Shelves asked for at once. */
    static final int THREADS = 3;

    /** Whether a level is a Library shelf's own page ({@code c:shelf:<key>}). */
    static boolean shelf(String parent) { return parent != null && parent.startsWith("c:shelf:"); }

    /** The most first pages held (the Library's thirty shelves, and the rows warmed as they came into view). */
    static final int MAX = 256;

    private static final Map<String, Long> AT = new LinkedHashMap<>();
    private static final Map<String, String> ANSWER = new LinkedHashMap<>();

    /** The key of a first page as the level asks for it: its browse id and its video kind. */
    static String key(String browseId, String videoKind) { return browseId + "|" + (videoKind == null ? "" : videoKind); }

    /**
     * Whether an answer may be held: home's own (not one from an outage), with rows, and sure of what it calls the
     * level and every row. An unsure one is asked for again when the page is opened.
     */
    static boolean keeps(org.json.JSONObject answer) {
        org.json.JSONArray items = answer.optJSONArray("items");
        if (items == null || answer.optBoolean("offline") || LevelFacts.of(answer).unsure()) return false;
        for (int i = 0; i < items.length(); i++) if (LevelFacts.of(items.optJSONObject(i)).unsure()) return false;
        return true;
    }

    /** Home's answer for a first page, kept (only an ok answer with rows). */
    static synchronized void put(String key, String answer, long now) {
        if (answer == null || !answer.contains("\"items\"")) return;
        ANSWER.remove(key);
        AT.remove(key);
        ANSWER.put(key, answer);
        AT.put(key, now);
        while (ANSWER.size() > MAX) {
            String oldest = ANSWER.keySet().iterator().next();
            ANSWER.remove(oldest);
            AT.remove(oldest);
        }
    }

    /** The warm answer for a first page if it is fresh, else null. */
    static synchronized String fresh(String key, long now) {
        Long at = AT.get(key);
        if (at == null) return null;
        if (now - at > FRESH_MS || now < at) { ANSWER.remove(key); AT.remove(key); return null; }
        return ANSWER.get(key);
    }

    /** Whether a first page is warm now (then the warmer leaves it). */
    static boolean warm(String key, long now) { return fresh(key, now) != null; }

    /** A shelf level's video kind, as BrowseActivity.videoLevelKind reads its page kind. */
    static String videoKind(String pageKind) {
        if (pageKind == null) return null;
        switch (pageKind) {
            case "library-movies": case "library-shows": case "show": case "season": return pageKind;
            default: return null;
        }
    }

    static synchronized void clear() { ANSWER.clear(); AT.clear(); }
}
