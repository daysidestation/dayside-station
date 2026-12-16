package dev.daysidestation.dayside.cap.mediaservice.shell;

import android.content.Context;
import android.content.SharedPreferences;

import org.json.JSONArray;
import org.json.JSONObject;

import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/**
 * What each level of a Library shelf is called, carried down as you open it (owner, 2026-12-16).
 *
 * <p>A shelf's {@code levels} in the household's library config name what each level holds,
 * from the shelf's own rows down: Children's Music is {@code [series, album, song]}. The shelf
 * page gets them from home; a page further down cannot (home answers it by its content id, not
 * by the shelf it was reached from). So a page that has words gives each of its rows the words
 * for the level under it, and a page looks its own id up when it opens. Siblings share their
 * list's words, so a swipe to the next album keeps "songs".
 *
 * <p>Kept in preferences, the newest {@link #MAX} ids, so a page opened again after the app
 * restarts still has them. A page with no words says what its kind says (DetailLook.countLine).
 */
final class LevelWords {
    private LevelWords() { }

    static final int MAX = 2000;
    private static final String PREFS = "level-words";
    private static final String KEY = "map";

    private static Map<String, JSONArray> map;

    /** The words for the page {@code pageId}: its own rows first. Null when none were carried to it. */
    static synchronized JSONArray of(Context c, String pageId) {
        if (pageId == null) return null;
        return load(c).get(pageId);
    }

    /** Gives each row in {@code rows} the words for the level under it ({@code under}); nothing when null or empty. */
    static synchronized void note(Context c, List<JSONObject> rows, JSONArray under) {
        if (rows == null || rows.isEmpty() || under == null || under.length() == 0) return;
        Map<String, JSONArray> m = load(c);
        boolean changed = false;
        for (JSONObject r : rows) {
            String id = r == null ? "" : r.optString("id");
            if (id.isEmpty() || id.startsWith("m:") || id.startsWith("p:")) continue;   // More rows and playable leaves have no page of their own
            JSONArray had = m.remove(id);
            m.put(id, under);
            changed |= had == null || !had.toString().equals(under.toString());
        }
        while (m.size() > MAX) m.remove(m.keySet().iterator().next());
        if (changed) save(c, m);
    }

    /** Keeps {@code words} as page {@code pageId}'s own (a shelf page, from home's answer). */
    static synchronized void put(Context c, String pageId, JSONArray words) {
        if (pageId == null || pageId.isEmpty() || words == null || words.length() == 0) return;
        Map<String, JSONArray> m = load(c);
        JSONArray had = m.remove(pageId);
        m.put(pageId, words);
        while (m.size() > MAX) m.remove(m.keySet().iterator().next());
        if (had == null || !had.toString().equals(words.toString())) save(c, m);
    }

    /** The words after the first: what this page's rows are told their own rows hold. Null when there are none. */
    static JSONArray tail(JSONArray words) {
        if (words == null || words.length() < 2) return null;
        JSONArray out = new JSONArray();
        for (int i = 1; i < words.length(); i++) out.put(words.opt(i));
        return out;
    }

    /** "1 series" / "32 series", "1 album" / "12 albums" from the first word; null without one. */
    static String count(JSONArray words, int n) {
        JSONObject w = words == null ? null : words.optJSONObject(0);
        if (w == null) return null;
        String one = w.optString("one", ""), many = w.optString("many", one);
        String noun = n == 1 ? one : many;
        return noun.isEmpty() ? null : n + RowLine.NB + noun;
    }

    private static Map<String, JSONArray> load(Context c) {
        if (map != null) return map;
        map = new LinkedHashMap<>();
        try {
            JSONObject saved = new JSONObject(prefs(c).getString(KEY, "{}"));
            for (java.util.Iterator<String> k = saved.keys(); k.hasNext(); ) {
                String id = k.next();
                JSONArray w = saved.optJSONArray(id);
                if (w != null) map.put(id, w);
            }
        } catch (Exception ignored) { /* a damaged copy is started again */ }
        return map;
    }

    private static void save(Context c, Map<String, JSONArray> m) {
        try {
            JSONObject out = new JSONObject();
            for (Map.Entry<String, JSONArray> e : m.entrySet()) out.put(e.getKey(), e.getValue());
            prefs(c).edit().putString(KEY, out.toString()).apply();
        } catch (Exception ignored) { /* kept in memory for this run */ }
    }

    private static SharedPreferences prefs(Context c) {
        return c.getApplicationContext().getSharedPreferences(PREFS, Context.MODE_PRIVATE);
    }
}
