package dev.daysidestation.dayside.cap.mediaservice;

import dev.daysidestation.dayside.core.backend.Backend;

import org.json.JSONException;
import org.json.JSONObject;

/**
 * A movie's, show's, season's or episode's page header, from home's info answer (GET
 * /api/v1/info/plex/&lt;id&gt;): the summary, year, runtime, rating and cover. Every field is
 * read from the answer's top level or its metadata, and one that is missing is left out, so a
 * page never says "null" or "0". Pure.
 *
 * <p>{title, kind?, summary?, year?, durationSec?, runtime?, rating?, contentRating?, art?, series?
 * (an episode's place: {@link Series}), show? (an episode's), season? (an episode's number, only without a series),
 * seasonId?, showId?, seasonTitle? (an episode's season and show as content ids, for its page's course list; a
 * season's showId, for a swipe up),
 * children? (a season's episodes), seasons? (a show's), media? (home's words: {@link MediaBlock}), watched? and resumeSec? only when the
 * answer has any watch state}.
 */
final class VideoAbout {
    private VideoAbout() { }

    private static String pick(JSONObject info, JSONObject meta, String key) {
        return Json.first(Json.str(info, key), Json.str(meta, key));
    }

    /** The relations tree's parent of {@code kind} ("show"): its id, "" for none. */
    static String treeParent(JSONObject meta, String kind) {
        JSONObject rel = meta == null ? null : meta.optJSONObject("relations");
        org.json.JSONArray tree = rel == null ? null : rel.optJSONArray("tree");
        for (int i = 0; tree != null && i < tree.length(); i++) {
            JSONObject n = tree.optJSONObject(i);
            if (n != null && "parent".equals(n.optString("role")) && kind.equals(n.optString("kind"))) return n.optString("id", "");
        }
        return "";
    }

    /** "plex:643859" for a raw key "643859" of source "plex" (a key that is already a content id stays one); "" when it is not an id. */
    private static String idIn(String source, String key) {
        String k = key == null ? "" : key.trim();
        if (k.isEmpty() || source == null || source.isEmpty()) return "";
        String id = k.startsWith(source + ":") ? k : source + ":" + k;
        return ContentId.valid(id) && id.length() > source.length() + 1 ? id : "";
    }

    /** "2026-12-10" for an epoch second in {@code zone}; "" for none. */
    static String day(long epochSec, java.time.ZoneId zone) {
        if (epochSec <= 0) return "";
        return java.time.Instant.ofEpochSecond(epochSec).atZone(zone).toLocalDate().toString();
    }

    static JSONObject of(JSONObject info, Backend backend) throws JSONException {
        JSONObject out = new JSONObject();
        if (info == null) return out;
        JSONObject meta = info.optJSONObject("metadata");
        String title = Json.str(info, "title");
        if (!title.isEmpty()) out.put("title", title);
        String kind = VideoRows.kindOf(info);
        if (kind != null) out.put("kind", kind);
        MediaBlock.onto(info, out);
        String summary = Descriptions.clean(pick(info, meta, "summary"));
        if (!summary.isEmpty()) out.put("summary", summary);
        // Now playing's info block (phone 387): who made it and who is in it, and a clip's channel and day, when
        // home's answer carries them (Plex's Director/Role/Genre tags, or plain fields). Left out when it does not.
        String director = first(tags(info, meta, "Director", "director", "directors"));
        if (!director.isEmpty()) out.put("director", director);
        org.json.JSONArray cast = new org.json.JSONArray();
        for (String name : tags(info, meta, "Role", "cast", "actors")) if (cast.length() < 3) cast.put(name);
        if (cast.length() > 0) out.put("cast", cast);
        String channel = Json.first(pick(info, meta, "channel"), Json.first(pick(info, meta, "uploader"), pick(info, meta, "author")));
        if (!channel.isEmpty()) out.put("channel", channel.trim());
        String uploaded = Json.first(pick(info, meta, "uploadDate"), Json.first(pick(info, meta, "publishedAt"), pick(info, meta, "originallyAvailableAt")));
        if (uploaded.trim().length() >= 10) out.put("uploaded", uploaded.trim().substring(0, 10));
        String year = pick(info, meta, "year");
        if (!year.isEmpty() && !"0".equals(year)) out.put("year", year);
        long duration = Math.round(Math.max(info.optDouble("duration", 0), meta == null ? 0 : meta.optDouble("duration", 0)));
        if (duration > 0) out.put("durationSec", duration).put("runtime", VideoRows.runtime(duration));
        double rating = Math.max(info.optDouble("rating", 0), meta == null ? 0 : meta.optDouble("rating", 0));
        if (rating > 0 && !Double.isNaN(rating)) {
            String r = String.format(java.util.Locale.ROOT, "%.1f", rating);
            out.put("rating", r.endsWith(".0") ? r.substring(0, r.length() - 2) : r);
        }
        String contentRating = pick(info, meta, "contentRating");
        if (!contentRating.isEmpty()) out.put("contentRating", contentRating);
        String art = backend == null ? null : BrowseTree.art(backend, Json.first(Json.str(info, "thumbnail"), Json.str(info, "image")));
        if (art != null) out.put("art", art);
        // An episode's place in its series (Series): the shell's series line, as the player shows it.
        // Its show is named even without one, and its season number when there is no block to say it.
        if ("episode".equals(kind)) {
            JSONObject series = Series.of(info);
            if (series != null) out.put("series", series);
            String show = pick(info, meta, "grandparentTitle").trim();
            if (!show.isEmpty()) out.put("show", show);
            int season = (int) Math.max(info.optDouble("parentIndex", 0), meta == null ? 0 : meta.optDouble("parentIndex", 0));
            if (series == null && season > 0) out.put("season", season);
            // Its season and show as pages (the episode page's course list and season link): home's raw
            // parent and grandparent keys, as content ids of the episode's own source.
            String source = Json.str(info, "source");
            if (source.isEmpty() && ContentId.valid(Json.str(info, "id"))) source = ContentId.source(Json.str(info, "id"));
            String seasonId = idIn(source, pick(info, meta, "parentId"));
            if (!seasonId.isEmpty()) out.put("seasonId", seasonId);
            String showId = idIn(source, pick(info, meta, "grandparentId"));
            if (!showId.isEmpty()) out.put("showId", showId);
            String seasonTitle = pick(info, meta, "parentTitle").trim();
            if (!seasonTitle.isEmpty()) out.put("seasonTitle", seasonTitle);
        }
        // A season's show, for the bar of its page.
        if ("season".equals(kind)) {
            String show = pick(info, meta, "parentTitle").trim();
            if (!show.isEmpty()) out.put("show", show);
            // And its show as a page: a swipe up from the season's rows opens it.
            String source = Json.str(info, "source");
            if (source.isEmpty() && ContentId.valid(Json.str(info, "id"))) source = ContentId.source(Json.str(info, "id"));
            // A season's info names its show by Plex's parentRatingKey, not parentId (phone 388: a Continue card's
            // season never learned its show, so it stayed "Season 1"); the relations tree's parent says it too.
            String showId = idIn(source, Json.first(pick(info, meta, "parentId"), pick(info, meta, "parentRatingKey"), treeParent(meta, "show")));
            if (!showId.isEmpty()) out.put("showId", showId);
        }
        // A landscape backdrop (Plex's art), when home sends one: the page's hero. The info answer has none today.
        String backdrop = backend == null ? null : BrowseTree.art(backend, Json.first(Json.str(info, "art"), meta == null ? "" : Json.str(meta, "art")));
        if (backdrop != null) out.put("backdrop", backdrop);
        // A show's childCount is its episodes; its seasons are metadata.seasonCount (the info path only).
        // A season's childCount is its episodes, which is right.
        if ("show".equals(kind)) {
            int seasons = Math.max(info.optInt("seasonCount", 0), meta == null ? 0 : meta.optInt("seasonCount", 0));
            if (seasons > 0) out.put("seasons", seasons);
        } else {
            int children = Math.max(info.optInt("childCount", 0), meta == null ? 0 : meta.optInt("childCount", 0));
            if (children > 0) out.put("children", children);
        }
        // Watch state only when the answer has any: the info route has none, and "unknown" must not read as
        // "not watched" (the page takes it from the row it was opened from).
        JSONObject merged = new JSONObject();
        if (meta != null) for (java.util.Iterator<String> k = meta.keys(); k.hasNext(); ) { String key = k.next(); merged.put(key, meta.get(key)); }
        for (java.util.Iterator<String> k = info.keys(); k.hasNext(); ) { String key = k.next(); if (!"metadata".equals(key)) merged.put(key, info.get(key)); }
        if (VideoRows.saysWatching(merged)) {
            boolean watched = VideoRows.watched(merged);
            out.put("watched", watched);
            long place = VideoRows.resumeSec(merged);
            if (place > 0) out.put("resumeSec", place);
            // The day it was watched: Plex's lastViewedAt (epoch seconds), when the answer carries it.
            String day = watched ? day(merged.optLong("lastViewedAt", 0), java.time.ZoneId.systemDefault()) : "";
            if (!day.isEmpty()) out.put("watchedAt", day);
        }
        return out;
    }

    /** A kind that has a place of its own to resume (a film, an episode), not a show or a season. */
    static boolean placed(String kind) { return "movie".equals(kind) || "episode".equals(kind); }

    /** The names under {@code keys} in the answer or its metadata: Plex's tag objects ({tag}) or plain strings. */
    static java.util.List<String> tags(JSONObject info, JSONObject meta, String... keys) {
        java.util.List<String> out = new java.util.ArrayList<>();
        for (JSONObject o : new JSONObject[] { info, meta }) {
            if (o == null) continue;
            for (String k : keys) {
                Object v = o.opt(k);
                if (v instanceof org.json.JSONArray) {
                    org.json.JSONArray a = (org.json.JSONArray) v;
                    for (int i = 0; i < a.length(); i++) {
                        Object e = a.opt(i);
                        String name = e instanceof JSONObject ? ((JSONObject) e).optString("tag", "") : e instanceof String ? (String) e : "";
                        if (!name.trim().isEmpty() && !out.contains(name.trim())) out.add(name.trim());
                    }
                } else if (v instanceof String && !((String) v).trim().isEmpty() && !out.contains(((String) v).trim())) {
                    out.add(((String) v).trim());
                }
            }
            if (!out.isEmpty()) return out;
        }
        return out;
    }

    private static String first(java.util.List<String> names) { return names.isEmpty() ? "" : names.get(0); }
}
