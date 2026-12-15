package dev.daysidestation.dayside.cap.mediaservice.shell;

import android.content.Context;

import org.json.JSONObject;

import java.io.File;
import java.io.FileOutputStream;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.util.Iterator;
import java.util.LinkedHashMap;
import java.util.Map;

/**
 * The last rate ({@link ContextSpeed.Cache}) and quality ({@link #qualities()}, ContextQuality's cache) home's
 * playback settings layer gave per local collection key, so a collection's speed and quality apply at once, and
 * with no network. A small JSON file in the app's files dir ({@code {"rates":{key:rate}, "qualities":{key:id}}});
 * the newest {@link #MAX} collections of each are kept. One per process: the session, Browse and Now playing read
 * the same one. The file from before quality ({@link #OLD_FILE}, rates only) is removed: home answers again.
 */
final class SettingsCache implements ContextSpeed.Cache {
    static final String FILE = "playback-settings.json";
    static final String OLD_FILE = "playback-speeds.json";
    static final int MAX = 200;

    private static SettingsCache shared;

    static synchronized SettingsCache get(Context c) {
        if (shared == null) {
            File dir = c.getApplicationContext().getFilesDir();
            new File(dir, OLD_FILE).delete();
            shared = new SettingsCache(new File(dir, FILE));
        }
        return shared;
    }

    private final File file;
    /** Oldest first; a put moves its key to the end. */
    private final LinkedHashMap<String, Float> rates = new LinkedHashMap<>();
    private final LinkedHashMap<String, String> qualities = new LinkedHashMap<>();
    private final ContextQuality.Cache qualityView = new ContextQuality.Cache() {
        @Override public String get(String key) { synchronized (SettingsCache.this) { return qualities.get(key); } }
        @Override public void put(String key, String quality) { putQuality(key, quality); }
        @Override public void remove(String key) {
            synchronized (SettingsCache.this) { if (qualities.remove(key) != null) write(); }
        }
    };

    SettingsCache(File file) {
        this.file = file;
        try {
            if (file.exists()) {
                JSONObject o = new JSONObject(new String(Files.readAllBytes(file.toPath()), StandardCharsets.UTF_8));
                JSONObject r = o.optJSONObject("rates");
                for (Iterator<String> k = r == null ? null : r.keys(); k != null && k.hasNext(); ) {
                    String key = k.next();
                    double v = r.optDouble(key, Double.NaN);
                    if (!Double.isNaN(v) && v >= LongForm.MIN_SPEED && v <= LongForm.MAX_SPEED) rates.put(key, (float) v);
                }
                JSONObject q = o.optJSONObject("qualities");
                for (Iterator<String> k = q == null ? null : q.keys(); k != null && k.hasNext(); ) {
                    String key = k.next();
                    String id = ContextQuality.qualityId(q.optString(key, null));
                    if (id != null) qualities.put(key, id);
                }
            }
        } catch (Exception unreadable) {
            rates.clear(); // a damaged file is an empty cache: home answers again
            qualities.clear();
        }
    }

    /** The quality per local collection key (ContextQuality.Cache). */
    ContextQuality.Cache qualities() { return qualityView; }

    @Override public synchronized Float get(String key) { return rates.get(key); }

    @Override public synchronized void put(String key, float rate) {
        if (key == null || key.isEmpty()) return;
        float r = LongForm.clampSpeed(rate);
        Float was = rates.remove(key);
        rates.put(key, r);
        while (rates.size() > MAX) rates.remove(rates.keySet().iterator().next());
        // The same answer again only refreshes its place in memory: no write per item played.
        if (was == null || Math.abs(was - r) >= 0.001f) write();
    }

    @Override public synchronized void remove(String key) {
        if (rates.remove(key) != null) write();
    }

    private synchronized void putQuality(String key, String quality) {
        String id = ContextQuality.qualityId(quality);
        if (key == null || key.isEmpty() || id == null) return;
        String was = qualities.remove(key);
        qualities.put(key, id);
        while (qualities.size() > MAX) qualities.remove(qualities.keySet().iterator().next());
        if (!id.equals(was)) write();
    }

    private void write() {
        try {
            JSONObject r = new JSONObject();
            for (Map.Entry<String, Float> e : rates.entrySet()) r.put(e.getKey(), Math.round(e.getValue() * 100.0) / 100.0);
            JSONObject q = new JSONObject();
            for (Map.Entry<String, String> e : qualities.entrySet()) q.put(e.getKey(), e.getValue());
            JSONObject o = new JSONObject().put("rates", r).put("qualities", q);
            File tmp = new File(file.getPath() + ".tmp");
            try (FileOutputStream out = new FileOutputStream(tmp)) {
                out.write(o.toString().getBytes(StandardCharsets.UTF_8));
                out.getFD().sync();
            }
            if (!tmp.renameTo(file)) tmp.delete();
        } catch (Exception cannotWrite) {
            // Memory still has it; the next answer writes again.
        }
    }
}
