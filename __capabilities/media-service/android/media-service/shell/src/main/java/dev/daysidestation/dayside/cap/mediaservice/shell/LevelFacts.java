package dev.daysidestation.dayside.cap.mediaservice.shell;

import android.content.SharedPreferences;

import dev.daysidestation.dayside.shellkit.MediaFacts;

import org.json.JSONObject;

/**
 * A level's own block as the payload's browse reply carries it ({@code media}): what the page is called. Kept in the
 * browse preferences beside the level's rows, under the page's id, so a page drawn from its last rows has its words too.
 */
final class LevelFacts {
    private LevelFacts() { }

    private static String key(String parent) { return "lvlmedia|" + parent; }

    /** The block on a browse reply; NONE when it carries none. */
    static MediaFacts of(JSONObject answer) { return answer == null ? MediaFacts.NONE : MediaFacts.of(answer.optJSONObject("media")); }

    /** The block last saved for the page {@code parent}; NONE when none was. */
    static MediaFacts saved(SharedPreferences prefs, String parent) {
        return parent == null ? MediaFacts.NONE : MediaFacts.decode(prefs.getString(key(parent), ""));
    }

    /**
     * What is known of the page {@code parent} before its own answer: the block last saved for it, else what its row said
     * ({@code row}, which is about the page {@code rowFor}), else NONE.
     */
    static MediaFacts before(SharedPreferences prefs, String parent, MediaFacts row, String rowFor) {
        MediaFacts saved = saved(prefs, parent);
        return saved.hasWords() || !rowFor.equals(parent) ? saved : row;
    }

    /**
     * Saves home's own answer for the page {@code parent}: what it is called always, its rows under {@code rowsKey}
     * where they are kept (null for a level whose rows are true only now). Returns {@code edit}.
     */
    static SharedPreferences.Editor answered(SharedPreferences.Editor edit, String parent, JSONObject answer, String rowsKey) {
        keep(edit, parent, answer);
        if (rowsKey == null) return edit;
        org.json.JSONArray items = answer.optJSONArray("items");
        return edit.putString(rowsKey, items == null ? "[]" : items.toString());
    }

    /** Saves {@code answer}'s block as {@code parent}'s; an answer with no words, or unsure ones, leaves the saved one. Returns {@code edit}. */
    static SharedPreferences.Editor keep(SharedPreferences.Editor edit, String parent, JSONObject answer) {
        MediaFacts media = of(answer);
        if (parent != null && media.sure()) edit.putString(key(parent), media.encode());
        return edit;
    }
}
