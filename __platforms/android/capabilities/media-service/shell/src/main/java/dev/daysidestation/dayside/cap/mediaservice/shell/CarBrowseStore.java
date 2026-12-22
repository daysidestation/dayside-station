package dev.daysidestation.dayside.cap.mediaservice.shell;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.File;
import java.io.FileOutputStream;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/**
 * The car's last good lists, on disk: the root's tabs and the first page of each tab,
 * with their artwork addresses, so a car connecting to a process that cannot reach home
 * (a cold start in a dead zone) still shows the library it showed last time.
 *
 * Small and bounded: at most {@link #MAX_LEVELS} levels (the root and its tabs, nothing
 * deeper), {@link #MAX_ENTRIES} entries each, text and addresses clipped, and a file over
 * {@link #MAX_FILE_BYTES} is never written or read. A level is written only when it
 * changed. Only what the payload answered from home is kept: the starting entry, a
 * "can't reach home" row, and the payload's own offline answer (what is on this phone)
 * are never written in place of home's lists. Pure Java with org.json; the file is the
 * service's (no backup).
 */
final class CarBrowseStore {
    static final String FILE = "car-browse.json";
    /** The root and up to seven of its tabs (a car shows at most four). */
    static final int MAX_LEVELS = 8;
    /** One level's first page, the "More" row of a long one included (media.pageSize is 50 by default). */
    static final int MAX_ENTRIES = 60;
    static final int MAX_TEXT = 160;
    static final int MAX_URL = 512;
    static final long MAX_FILE_BYTES = 256 * 1024;
    private static final int VERSION = 1;

    private final File file;
    /** parent id to its saved entries; the root first. Null until read from the file. */
    private LinkedHashMap<String, List<BrowseAnswer.Entry>> levels;

    CarBrowseStore(File file) {
        this.file = file;
    }

    /** The saved first page of {@code parentId}, or null when none is saved. */
    synchronized List<BrowseAnswer.Entry> get(String parentId) {
        List<BrowseAnswer.Entry> saved = loaded().get(parentId);
        return saved == null ? null : Collections.unmodifiableList(saved);
    }

    /** How many levels are saved (the root included). */
    synchronized int size() {
        return loaded().size();
    }

    /**
     * Saves the first page of {@code parentId} as home answered it. The root replaces the
     * saved tabs (tabs no longer on it are dropped); a tab is saved only when the saved root
     * lists it. True when the file was written.
     */
    synchronized boolean put(String parentId, List<BrowseAnswer.Entry> entries) {
        if (!keepable(parentId, entries)) return false;
        LinkedHashMap<String, List<BrowseAnswer.Entry>> now = loaded();
        List<BrowseAnswer.Entry> clipped = clip(entries);
        LinkedHashMap<String, List<BrowseAnswer.Entry>> next = new LinkedHashMap<>();
        if (NodeItems.ROOT.equals(parentId)) {
            next.put(NodeItems.ROOT, clipped);
            for (String tab : tabs(clipped)) {
                if (now.containsKey(tab)) next.put(tab, now.get(tab));
            }
        } else {
            List<BrowseAnswer.Entry> root = now.get(NodeItems.ROOT);
            if (root == null || !tabs(root).contains(parentId)) return false;
            next.putAll(now);
            next.put(parentId, clipped);
        }
        String before = json(now).toString(), after = json(next).toString();
        if (before.equals(after)) return false;
        byte[] bytes = after.getBytes(StandardCharsets.UTF_8);
        if (bytes.length > MAX_FILE_BYTES) return false;
        if (!write(bytes)) return false;
        levels = next;
        return true;
    }

    /** Forgets everything saved (the file too). */
    synchronized void clear() {
        levels = new LinkedHashMap<>();
        //noinspection ResultOfMethodCallIgnored
        file.delete();
    }

    /**
     * Whether a level is home's own answer and worth keeping. Never the starting entry, a
     * retry row, an empty level, the kept tab (it is read from the phone's own files, and a
     * stale copy would show a removed keep), or the payload's offline answer to another level
     * (what is on this phone, led by the kept tab's header).
     */
    static boolean keepable(String parentId, List<BrowseAnswer.Entry> entries) {
        if (parentId == null || parentId.isEmpty() || entries == null || entries.isEmpty()) return false;
        if (CarFallback.isRetry(parentId) || KEPT.equals(parentId) || BrowseAnswer.STARTING_ID.equals(parentId)) return false;
        if (KEPT.equals(entries.get(0).id)) return false;
        for (BrowseAnswer.Entry e : entries) {
            if (BrowseAnswer.STARTING_ID.equals(e.id) || CarFallback.isRetry(e.id)) return false;
        }
        return true;
    }

    /** The payload's kept tab ("On this phone"), also the header of its offline answer. */
    static final String KEPT = "kept";

    /** The browsable entries of a root, in order, up to the level cap. */
    private static List<String> tabs(List<BrowseAnswer.Entry> root) {
        List<String> out = new ArrayList<>();
        for (BrowseAnswer.Entry e : root) {
            if (out.size() >= MAX_LEVELS - 1) break;
            if (e.browsable && !KEPT.equals(e.id)) out.add(e.id);
        }
        return out;
    }

    private static List<BrowseAnswer.Entry> clip(List<BrowseAnswer.Entry> entries) {
        List<BrowseAnswer.Entry> out = new ArrayList<>();
        for (BrowseAnswer.Entry e : entries) {
            if (out.size() >= MAX_ENTRIES) break;
            String art = e.artUrl != null && e.artUrl.length() <= MAX_URL ? BrowseAnswer.https(e.artUrl) : null;
            out.add(new BrowseAnswer.Entry(e.id, cut(e.title), cut(e.subtitle), art, e.browsable, e.playable));
        }
        return out;
    }

    private static String cut(String s) {
        if (s == null) return "";
        return s.length() <= MAX_TEXT ? s : s.substring(0, MAX_TEXT - 1) + "…";
    }

    private LinkedHashMap<String, List<BrowseAnswer.Entry>> loaded() {
        if (levels == null) levels = read();
        return levels;
    }

    private LinkedHashMap<String, List<BrowseAnswer.Entry>> read() {
        LinkedHashMap<String, List<BrowseAnswer.Entry>> out = new LinkedHashMap<>();
        if (!file.isFile()) return out;
        try {
            if (file.length() > MAX_FILE_BYTES) throw new java.io.IOException("too large");
            byte[] bytes = java.nio.file.Files.readAllBytes(file.toPath());
            JSONObject o = new JSONObject(new String(bytes, StandardCharsets.UTF_8));
            if (o.optInt("v", 0) != VERSION) throw new java.io.IOException("another version");
            JSONObject saved = o.getJSONObject("levels");
            JSONArray order = o.getJSONArray("order");
            for (int i = 0; i < order.length() && out.size() < MAX_LEVELS; i++) {
                String parent = order.getString(i);
                JSONArray items = saved.optJSONArray(parent);
                if (items == null) continue;
                List<BrowseAnswer.Entry> entries = new ArrayList<>();
                for (int j = 0; j < items.length() && entries.size() < MAX_ENTRIES; j++) {
                    JSONObject n = items.optJSONObject(j);
                    if (n == null || n.optString("id").isEmpty() || n.optString("t").isEmpty()) continue;
                    entries.add(new BrowseAnswer.Entry(n.optString("id"), cut(n.optString("t")), cut(n.optString("s", "")),
                            BrowseAnswer.https(n.optString("a", "")), n.optBoolean("b", false), n.optBoolean("p", false)));
                }
                if (keepable(parent, entries)) out.put(parent, entries);
            }
            // A tab without the root that lists it is not shown: the root's own tabs decide.
            if (!out.containsKey(NodeItems.ROOT)) out.clear();
        } catch (Exception unreadable) {
            // A broken or foreign file is dropped; the next good answer writes a new one.
            out.clear();
            //noinspection ResultOfMethodCallIgnored
            file.delete();
        }
        return out;
    }

    private static JSONObject json(Map<String, List<BrowseAnswer.Entry>> levels) {
        JSONObject o = new JSONObject();
        try {
            JSONArray order = new JSONArray();
            JSONObject saved = new JSONObject();
            for (Map.Entry<String, List<BrowseAnswer.Entry>> level : levels.entrySet()) {
                order.put(level.getKey());
                JSONArray items = new JSONArray();
                for (BrowseAnswer.Entry e : level.getValue()) {
                    JSONObject n = new JSONObject().put("id", e.id).put("t", e.title);
                    if (!e.subtitle.isEmpty()) n.put("s", e.subtitle);
                    if (e.artUrl != null) n.put("a", e.artUrl);
                    if (e.browsable) n.put("b", true);
                    if (e.playable) n.put("p", true);
                    items.put(n);
                }
                saved.put(level.getKey(), items);
            }
            o.put("v", VERSION).put("order", order).put("levels", saved);
        } catch (org.json.JSONException never) {
            // Strings and booleans only.
        }
        return o;
    }

    /** Written beside the file and renamed over it, so a write cut short never leaves half a file. */
    private boolean write(byte[] bytes) {
        File parent = file.getParentFile();
        if (parent != null && !parent.isDirectory() && !parent.mkdirs()) return false;
        File tmp = new File(file.getPath() + ".tmp");
        try (FileOutputStream out = new FileOutputStream(tmp)) {
            out.write(bytes);
            out.getFD().sync();
        } catch (Exception failed) {
            //noinspection ResultOfMethodCallIgnored
            tmp.delete();
            return false;
        }
        if (tmp.renameTo(file)) return true;
        //noinspection ResultOfMethodCallIgnored
        tmp.delete();
        return false;
    }
}
