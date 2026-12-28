package dev.daysidestation.dayside.shellkit;

import android.content.Context;
import android.content.SharedPreferences;

import org.json.JSONArray;
import org.json.JSONObject;

import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.concurrent.CopyOnWriteArrayList;

/**
 * The remote players (screens, speakers) the person is watching: the one record of it. A player
 * joins when its Now playing is put away while it has an item; it leaves by the rail's Stop
 * watching. Newest first. Kept on the phone (prefs), so it outlives a restart; nothing is sent.
 *
 * <p>Read by the mini player (one rail per watched player that has something loaded) and by the
 * remote service (which reads each watched player). What each one plays is NowPlayingNote's.
 */
public final class WatchList {
    /** One watched player. */
    public static final class Watched {
        public final String id, name;
        Watched(String id, String name) { this.id = id; this.name = name == null || name.isEmpty() ? id : name; }
    }

    public interface Listener { void changed(); }

    private static final String PREFS = "dayside.watch", KEY = "players";
    private static final CopyOnWriteArrayList<Listener> listeners = new CopyOnWriteArrayList<>();
    private static List<Watched> cache;

    private WatchList() { }

    /** The watched players, newest first. */
    public static synchronized List<Watched> all(Context c) {
        if (cache == null) cache = decode(prefs(c).getString(KEY, "[]"));
        return Collections.unmodifiableList(new ArrayList<>(cache));
    }

    public static boolean contains(Context c, String id) {
        for (Watched w : all(c)) if (w.id.equals(id)) return true;
        return false;
    }

    /** Watch {@code id} (or bring it to the front). Never "local": this phone always has its rail. */
    public static void add(Context c, String id, String name) {
        if (id == null || id.isEmpty() || "local".equals(id)) return;
        synchronized (WatchList.class) {
            List<Watched> now = new ArrayList<>(all(c));
            cache = added(now, new Watched(id, name));
            save(c);
        }
        UiTelemetry.note(c, "Remote", "watch.add", "device", id, "watched", cache.size());
        tell();
    }

    public static void remove(Context c, String id) {
        synchronized (WatchList.class) {
            List<Watched> now = new ArrayList<>(all(c));
            if (!now.removeIf(w -> w.id.equals(id))) return;
            cache = now;
            save(c);
        }
        UiTelemetry.note(c, "Remote", "watch.remove", "device", id, "watched", cache.size());
        tell();
    }

    /** Each player home now knows by another id takes that id and name; two that became one are watched once. How many changed. */
    static int correct(Context c, java.util.Map<String, JSONObject> older) {
        synchronized (WatchList.class) {
            List<Watched> was = all(c), now = corrected(was, older);
            int changed = 0;
            for (Watched w : was) if (older.containsKey(w.id)) changed++;
            if (changed > 0) {
                cache = now;
                save(c);
            }
            return changed;
        }
    }

    static List<Watched> corrected(List<Watched> list, java.util.Map<String, JSONObject> older) {
        java.util.Map<String, Watched> out = new java.util.LinkedHashMap<>();
        for (Watched w : list) {
            JSONObject row = older.get(w.id);
            Watched now = row == null ? w : new Watched(row.optString("id"), row.optString("name"));
            out.putIfAbsent(now.id, now);
        }
        return new ArrayList<>(out.values());
    }

    public static void listen(Listener l) { listeners.addIfAbsent(l); }

    public static void unlisten(Listener l) { listeners.remove(l); }

    /** Pure: {@code w} at the front, any older entry for it gone. */
    static List<Watched> added(List<Watched> list, Watched w) {
        List<Watched> out = new ArrayList<>();
        out.add(w);
        for (Watched x : list) if (!x.id.equals(w.id)) out.add(x);
        return out;
    }

    static List<Watched> decode(String json) {
        List<Watched> out = new ArrayList<>();
        try {
            JSONArray a = new JSONArray(json);
            for (int i = 0; i < a.length(); i++) {
                JSONObject o = a.optJSONObject(i);
                if (o != null && !o.optString("id").isEmpty()) out.add(new Watched(o.optString("id"), o.optString("name")));
            }
        } catch (Exception unreadable) {
            // A broken record starts an empty list rather than stopping the app.
        }
        return out;
    }

    static String encode(List<Watched> list) {
        JSONArray a = new JSONArray();
        for (Watched w : list) {
            try { a.put(new JSONObject().put("id", w.id).put("name", w.name)); } catch (Exception ignored) { }
        }
        return a.toString();
    }

    static synchronized void clearForTests() { cache = new ArrayList<>(); listeners.clear(); }

    private static void save(Context c) { prefs(c).edit().putString(KEY, encode(cache)).apply(); }

    private static SharedPreferences prefs(Context c) { return c.getApplicationContext().getSharedPreferences(PREFS, Context.MODE_PRIVATE); }

    static void tell() { for (Listener l : listeners) l.changed(); }
}
