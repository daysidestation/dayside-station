package dev.daylightstation.daylight.cap.mediaservice.shell;

import org.json.JSONArray;
import org.json.JSONObject;

/**
 * A Library shelf in panels (owner, 2026-12-15: a Plex library's Collections, Movies, Genres and Decades): the tabs
 * over its level, one level per panel ("c:shelf:movies/genres"), the shelf itself being home's first. Which tab a
 * level is, the tab's words, and the panel a shelf opens on (the last one shown). Pure.
 */
final class ShelfPanels {
    private ShelfPanels() { }

    private static final String SHELF = "c:shelf:";

    /** The shelf a level belongs to ("c:shelf:movies" for itself or any of its panels), or null for any other level. */
    static String root(String levelId) {
        if (levelId == null || !levelId.startsWith(SHELF) || levelId.length() == SHELF.length()) return null;
        int slash = levelId.indexOf('/', SHELF.length());
        return slash < 0 ? levelId : slash == SHELF.length() ? null : levelId.substring(0, slash);
    }

    /** Whether {@code levelId} is one of {@code root}'s panels (not the shelf itself). */
    static boolean isPanelOf(String levelId, String root) {
        return root != null && levelId != null && levelId.startsWith(root + "/") && levelId.length() > root.length() + 1;
    }

    /** Which tab {@code levelId} is: its panel's, or the first for the shelf itself; -1 when it is none of them. */
    static int indexOf(JSONArray panels, String levelId) {
        if (panels == null || levelId == null) return -1;
        for (int i = 0; i < panels.length(); i++) {
            JSONObject p = panels.optJSONObject(i);
            if (p != null && levelId.equals(p.optString("id"))) return i;
        }
        return levelId.equals(root(levelId)) && panels.length() > 0 ? 0 : -1;
    }

    /** "188 Collections", the count first; the title alone when home gives no count. */
    static String label(JSONObject panel) {
        String title = panel.optString("title", "");
        return panel.has("count") && !panel.isNull("count") ? panel.optInt("count") + " " + title : title;
    }

    /** The preference a shelf's last panel is kept under. */
    static String rememberKey(String root) { return "shelf_panel|" + root; }

    /** The preference a shelf's last tabs are kept under (drawn at once, so the list does not move when they come). */
    static String tabsKey(String root) { return "shelf_tabs|" + root; }

    /** The level a shelf opens on: the panel last shown when it is one of the shelf's, else the shelf itself. */
    static String opening(String levelId, String remembered) {
        String root = root(levelId);
        return root != null && levelId.equals(root) && isPanelOf(remembered, root) ? remembered : levelId;
    }

    /** The tab {@code step} away from {@code index}, or -1 past either end. */
    static int step(JSONArray panels, int index, int step) {
        int to = index + step;
        return panels == null || index < 0 || to < 0 || to >= panels.length() ? -1 : to;
    }
}
