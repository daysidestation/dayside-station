package dev.daysidestation.dayside.cap.mediaservice.shell;

import org.json.JSONObject;

import java.util.regex.Pattern;

/**
 * An episode started on a screen plays inside its show: the show's queue from that episode, so the screen
 * has Next, rolls on into the later seasons, and Now playing can open the season and the show. A bare
 * one-item play of an episode (a search result, a Continue watching card, an episode on its season's page)
 * left the screen with nothing after it and no way back to the show (2026-12-09).
 *
 * <p>Pure: a load ({@link Starting#screenLoad}'s {how, content id, start item}) and home's parents of the
 * item (the payload's {@code parents} op: {show:{id:"c:plex:…"}, season:{…}} for an episode) in, the load
 * to send out. Anything that is not an episode (a film, a track, a talk) is sent as it was.
 */
final class EpisodeContext {
    /** A content id the screen's load takes (ScreenRemote.CONTENT), with no list bar in it. */
    private static final Pattern CONTENT = Pattern.compile("[a-z][a-z0-9_-]{0,31}:[^\\s?&#|]{1,200}");

    private EpisodeContext() { }

    /** The single item a load starts: a play's item, or a list's start item; "" for a whole list. */
    static String item(String[] load) {
        if (load == null || load.length < 2) return "";
        if ("play".equals(load[0])) return load[1] == null ? "" : load[1];
        return load.length > 2 && load[2] != null ? load[2] : "";
    }

    /** Whether home is asked for the item's show before the load: one Plex item (only Plex has shows). */
    static boolean asks(String[] load) {
        return item(load).startsWith("plex:");
    }

    /**
     * The load to send: the show's queue started at the item when {@code parents} names a show for it, else
     * {@code load} unchanged (home not reached, not an episode, an id the screen would refuse).
     */
    static String[] inShow(String[] load, JSONObject parents) {
        String item = item(load);
        JSONObject show = parents == null ? null : parents.optJSONObject("show");
        String id = show == null ? "" : show.optString("id", "");
        if (id.startsWith("c:")) id = id.substring(2);
        if (item.isEmpty() || !CONTENT.matcher(id).matches() || id.equals(item)) return load;
        return new String[] { "queue", id, item };
    }
}
