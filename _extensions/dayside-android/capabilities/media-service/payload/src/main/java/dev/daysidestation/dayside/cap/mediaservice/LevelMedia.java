package dev.daysidestation.dayside.cap.mediaservice;

import org.json.JSONObject;

import java.util.LinkedHashMap;
import java.util.Map;

/**
 * The block ({@link MediaBlock}) of each level home last answered, by content id, whichever way the level was
 * asked for: a list, a text level or a playlist's queue. The level asked for longest ago is dropped first, as in
 * {@link BrowseCache}. Pure.
 */
final class LevelMedia {
    private final LinkedHashMap<String, JSONObject> blocks;

    LevelMedia(final int capacity) {
        this.blocks = new LinkedHashMap<String, JSONObject>(16, 0.75f, true) {
            @Override protected boolean removeEldestEntry(Map.Entry<String, JSONObject> eldest) { return size() > capacity; }
        };
    }

    /**
     * Home answered the level: its block replaces the one held, and an answer without one leaves none. One home was
     * not sure of ({@link MediaBlock#unsure}) never replaces one it was.
     */
    synchronized void note(String contentId, JSONObject block) {
        JSONObject held = blocks.get(contentId);
        if (MediaBlock.unsure(block) && held != null && !MediaBlock.unsure(held)) return;
        if (block != null) blocks.put(contentId, block); else blocks.remove(contentId);
    }

    /** The level's block, or null. The caller must not change it (it is the held one). */
    synchronized JSONObject get(String contentId) { return blocks.get(contentId); }
}
