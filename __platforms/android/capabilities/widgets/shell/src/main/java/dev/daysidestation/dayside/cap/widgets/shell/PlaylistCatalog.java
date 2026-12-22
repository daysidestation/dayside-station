package dev.daysidestation.dayside.cap.widgets.shell;

import dev.daysidestation.dayside.api.PayloadPort;
import dev.daysidestation.dayside.shellkit.PlaylistEntry;

import org.json.JSONArray;
import org.json.JSONObject;

import java.util.ArrayList;
import java.util.List;
import java.util.function.Consumer;

/**
 * Every playlist the household's audio list sources offer, read through the media payload
 * (`playlistSources`, then `playlists` page by page). Blocking: call it off the main thread.
 * The answer is kept for a few minutes in memory, and on the phone (owner, 2026-12-15: a fresh start read 13
 * pages for 45 s behind a blank picker): a picker opens on the last list at once and refreshes behind it, and a
 * first load shows each page as it comes.
 */
final class PlaylistCatalog {
    private static final long KEEP_MS = 5 * 60 * 1000L;
    private static final int MAX_PAGES = 20;
    private static final Object LOADING = new Object();
    private static volatile List<PlaylistEntry> kept;
    private static volatile long keptAt;

    private PlaylistCatalog() {}

    private static final String PREFS = "playlist-catalog", KEY = "entries", DEFAULT_KEY = "default-source";
    private static volatile String defaultSource;

    /** The title of the source the picker opens on (home's `default: true`), or "" for All. */
    static String defaultSource(android.content.Context context) {
        String now = defaultSource;
        if (now != null) return now;
        return context.getSharedPreferences(PREFS, android.content.Context.MODE_PRIVATE).getString(DEFAULT_KEY, "");
    }

    /** What the last successful load found (even if old), or nothing. Never blocks. */
    static List<PlaylistEntry> cached() {
        List<PlaylistEntry> now = kept;
        return now == null ? new ArrayList<>() : now;
    }

    /** What the last load found, from memory or else from the phone; empty when it never loaded. Reads a small file. */
    static List<PlaylistEntry> cached(android.content.Context context) {
        List<PlaylistEntry> now = kept;
        if (now != null) return now;
        try {
            JSONArray a = new JSONArray(context.getSharedPreferences(PREFS, android.content.Context.MODE_PRIVATE).getString(KEY, "[]"));
            List<PlaylistEntry> out = new ArrayList<>();
            for (int i = 0; i < a.length(); i++) {
                JSONObject e = a.optJSONObject(i);
                if (e != null && !e.optString("id").isEmpty())
                    out.add(new PlaylistEntry(e.optString("id"), e.optString("title"), e.optString("art"), e.optString("source")));
            }
            return out;
        } catch (Exception unreadable) {
            return new ArrayList<>();
        }
    }

    static List<PlaylistEntry> load() throws Exception {
        synchronized (LOADING) { return loadLocked(null, null); }
    }

    /** As {@link #load()}, keeping the answer on the phone and telling {@code soFar} what has come so far, page by page. */
    static List<PlaylistEntry> load(android.content.Context context, Consumer<List<PlaylistEntry>> soFar) throws Exception {
        synchronized (LOADING) { return loadLocked(context, soFar); }
    }

    private static List<PlaylistEntry> loadLocked(android.content.Context context, Consumer<List<PlaylistEntry>> soFar) throws Exception {
        long now = System.currentTimeMillis();
        List<PlaylistEntry> fresh = kept;
        if (fresh != null && now - keptAt < KEEP_MS) return fresh;
        PayloadPort media = PayloadPort.named("media");
        JSONObject sources = new JSONObject(media.call(new JSONObject().put("op", "playlistSources").toString(), 12000));
        JSONArray sourceItems = sources.optJSONArray("items");
        if (!sources.optBoolean("ok") || sourceItems == null) throw new IllegalStateException("no list sources");
        List<PlaylistEntry> all = new ArrayList<>();
        // The source the household marked default (its music): the picker opens on it.
        String preferred = "";
        for (int s = 0; s < sourceItems.length(); s++) {
            JSONObject source = sourceItems.optJSONObject(s);
            if (source != null && source.optBoolean("default")) { preferred = source.optString("title"); break; }
        }
        defaultSource = preferred;
        if (context != null) context.getSharedPreferences(PREFS, android.content.Context.MODE_PRIVATE).edit().putString(DEFAULT_KEY, preferred).apply();
        for (int s = 0; s < sourceItems.length(); s++) {
            JSONObject source = sourceItems.optJSONObject(s);
            if (source == null || source.optString("id").isEmpty()) continue;
            int cursor = 0;
            for (int page = 0; page < MAX_PAGES; page++) {
                JSONObject answer = new JSONObject(media.call(new JSONObject().put("op", "playlists")
                        .put("source", source.optString("id")).put("cursor", String.valueOf(cursor)).put("take", 50).toString(), 30000));
                JSONArray items = answer.optJSONArray("items");
                if (!answer.optBoolean("ok") || items == null) break;
                for (int i = 0; i < items.length(); i++) {
                    JSONObject item = items.optJSONObject(i);
                    if (item == null) continue;
                    all.add(new PlaylistEntry(item.optString("contentId"), item.optString("title"), item.optString("thumbnail"),
                            source.optString("title")));
                }
                if (soFar != null) soFar.accept(new ArrayList<>(all));
                int next = answer.optInt("nextCursor", -1);
                if (next <= cursor) break;
                cursor = next;
            }
        }
        keptAt = now;
        kept = all;
        if (context != null) {
            JSONArray a = new JSONArray();
            for (PlaylistEntry e : all)
                a.put(new JSONObject().put("id", e.id).put("title", e.title).put("art", e.art).put("source", e.source));
            context.getSharedPreferences(PREFS, android.content.Context.MODE_PRIVATE).edit().putString(KEY, a.toString()).apply();
        }
        return all;
    }
}
