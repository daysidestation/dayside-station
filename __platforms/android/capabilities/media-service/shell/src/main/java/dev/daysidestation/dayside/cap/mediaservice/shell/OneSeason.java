package dev.daysidestation.dayside.cap.mediaservice.shell;

import dev.daysidestation.dayside.shellkit.SeriesLine;

import org.json.JSONObject;

import java.util.List;

/**
 * A show with one season is its season (phone 386, the owner: "In Plex, if there's only one season, it treats the
 * season as the show. Why not just take me there to start with?"). Opening such a show, from anywhere (Now playing's
 * context line, Continue watching, search, a home tile, a link), lands on the season's episodes, titled with the
 * show's name; Back goes where it came from, never to a show page that lists one season. The rules are pure; the
 * show-to-season pairs learned are kept so a second open goes straight there.
 */
final class OneSeason {
    private OneSeason() { }

    /** A season page that stands for its show: titled by the show, no "Season 1" on its button, no Up to the show. */
    static final String EXTRA = "browse.onlySeason";
    /** The season's own title ("Season 1"), for its words (the lexicon): the page's title is the show's. */
    static final String EXTRA_SEASON_TITLE = "browse.seasonTitle";
    /** Where the pairs are kept: "oneSeason:" + the show's page id → "season page id|learned at (ms)". */
    static final String KEY = "oneSeason:";
    /**
     * The other way: "oneSeason.of:" + the season's page id → the show it stands for, kept when learned, so the
     * page is titled by the show on its first draw (phone 390: "Season 1", then "Silly Symphony" a second later).
     */
    static final String OF_KEY = "oneSeason.of:";

    /** The show a season stands for, as stored: {show, showId, art, at}. */
    static String keepShow(String show, String showId, String art, long now) {
        try {
            return new JSONObject().put("show", show == null ? "" : show).put("showId", showId == null ? "" : showId)
                    .put("art", art == null ? "" : art).put("at", now).toString();
        } catch (org.json.JSONException e) {
            return "";
        }
    }

    /** The kept show of a season page, or null when there is none, it names no show or it is too old to trust. */
    static JSONObject keptShow(String stored, long now) {
        if (stored == null || stored.isEmpty()) return null;
        try {
            JSONObject o = new JSONObject(stored);
            long at = o.optLong("at", -1);
            if (o.optString("show", "").trim().isEmpty() || at < 0 || now - at < 0 || now - at >= KEEP_MS) return null;
            return o;
        } catch (org.json.JSONException e) {
            return null;
        }
    }

    /** A pair is trusted this long; past it the show's page asks again (a second season may have come). */
    static final long KEEP_MS = 7L * 24 * 60 * 60 * 1000;

    /** A kept pair as stored. */
    static String keep(String seasonPage, long now) { return seasonPage + "|" + now; }

    /** The season page of a kept pair, "" when there is none or it is too old to trust. */
    static String kept(String stored, long now) {
        if (stored == null) return "";
        int bar = stored.lastIndexOf('|');
        if (bar <= 0) return "";
        long at;
        try { at = Long.parseLong(stored.substring(bar + 1)); } catch (NumberFormatException e) { return ""; }
        return now - at >= 0 && now - at < KEEP_MS ? stored.substring(0, bar) : "";
    }

    /**
     * The one season of a show's list, or null: exactly one season row and nothing else that opens (Plex's
     * Specials are a second season, so a show with them keeps its page).
     */
    static JSONObject only(List<JSONObject> rows) {
        JSONObject season = null;
        for (JSONObject r : rows) {
            String id = r.optString("id");
            if (id.startsWith("m:")) return null;   // a More row: there may be more seasons on the next page
            if (!"season".equals(r.optString("kind"))) return null;
            if (season != null) return null;
            season = r;
        }
        return season;
    }

    /** The context line's season is the show's only one: the series line says one season of one. */
    static boolean onlySeason(SeriesLine series) { return series != null && series.seasons() == 1; }

    /** A season page's title: the show's name when it stands for the show, else the season's own. */
    static String title(boolean only, String showTitle, String seasonTitle) {
        return only && showTitle != null && !showTitle.trim().isEmpty() ? showTitle.trim() : seasonTitle == null ? "" : seasonTitle;
    }

    /**
     * A season page opened by any route (a Continue card opens the episode's season with no word of its
     * show): whether it stands for its show. Its show's page is kept as giving way to this season, or the
     * show's about says it has one season. {@code showSeasons} 0 when not known.
     */
    static boolean standsForShow(String thisPage, String keptSeason, int showSeasons) {
        if (thisPage == null || thisPage.isEmpty()) return false;
        return thisPage.equals(keptSeason) || showSeasons == 1;
    }

    /** The art such a page shows: the show's (its portrait, else its art), else what the page had. */
    static String showArt(org.json.JSONObject showAbout, String had) {
        if (showAbout == null) return had == null ? "" : had;
        String portrait = showAbout.optString("portrait", "");
        if (!portrait.isEmpty()) return portrait;
        String art = showAbout.optString("art", "");
        return art.isEmpty() ? (had == null ? "" : had) : art;
    }
}
