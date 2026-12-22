package dev.daysidestation.dayside.cap.mediaservice.shell;

import android.content.Context;

/**
 * A canon text's edition on this phone (spec 2026-12-15: the edition is a setting, not a level; on a phone it is
 * the person's own). Home answers a canon level with the editions its volume is held in and the scope the choice
 * covers ({@code text:scripture/bom}); the choice is kept per scope and rides on the level's id as {@code @<edition>}
 * ({@code text:scripture/bom/alma@readers}). The id maths is pure; the store is the app's preferences.
 */
final class TextEdition {
    private TextEdition() { }

    private static final String PREFS = "text-edition";
    private static final String EDITION = "[a-z0-9][a-z0-9_-]*";

    /** Whether a page id is a level of home's text library ("c:text:scripture/bom"). */
    static boolean isText(String pageId) {
        return pageId != null && pageId.startsWith("c:text:");
    }

    /** The content id without its edition: "text:scripture/bom/alma@esv" → "text:scripture/bom/alma". */
    static String strip(String id) {
        if (id == null) return "";
        int at = id.lastIndexOf('@');
        int slash = id.lastIndexOf('/');
        return at > slash && at > 0 ? id.substring(0, at) : id;
    }

    /** The edition an id names ("esv"), or null. */
    static String of(String id) {
        if (id == null) return null;
        int at = id.lastIndexOf('@');
        if (at <= id.lastIndexOf('/') || at <= 0) return null;
        String e = id.substring(at + 1);
        return e.matches(EDITION) ? e : null;
    }

    /** The id showing {@code edition}: "text:scripture/bom/alma" + "esv" → "text:scripture/bom/alma@esv". */
    static String with(String id, String edition) {
        String plain = strip(id);
        return edition == null || !edition.matches(EDITION) ? plain : plain + "@" + edition;
    }

    /**
     * The scope a level's edition is chosen for: its collection and volume ("text:scripture/bom" for a volume or any
     * book of it); null for the collection's own level or anything else.
     */
    static String scopeOf(String contentId) {
        String plain = strip(contentId);
        if (!plain.startsWith("text:")) return null;
        String[] parts = plain.substring("text:".length()).split("/");
        return parts.length < 2 ? null : "text:" + parts[0] + "/" + parts[1];
    }

    /** The page to open: a canon page with no edition on its id takes the one chosen on this phone for its scope. */
    static String opening(Context c, String pageId) {
        if (!isText(pageId)) return pageId;
        String cid = pageId.substring(2);
        if (of(cid) != null) return pageId;
        String scope = scopeOf(cid);
        String chosen = scope == null ? null : get(c, scope);
        return chosen == null ? pageId : "c:" + with(cid, chosen);
    }

    static String get(Context c, String scope) {
        String e = c.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getString(scope, null);
        return e != null && e.matches(EDITION) ? e : null;
    }

    static void put(Context c, String scope, String edition) {
        if (scope == null || edition == null || !edition.matches(EDITION)) return;
        c.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit().putString(scope, edition).apply();
    }
}
