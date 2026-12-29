package dev.daysidestation.dayside.cap.mediaservice;

import dev.daysidestation.dayside.core.backend.Backend;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.util.List;
import java.util.Locale;

/**
 * Lookup and browse for the phone (ops:docs/superpowers/specs/2026-11-26-phone-lookup-and-browse.md):
 * the library's first level and search results grouped by kind, audio only, from the same
 * endpoints the web uses. Lookup, not discovery: nothing here proposes anything. What a
 * library holds (music, books, talks and courses) is home's word (LibraryKinds), and every
 * entry carries the kind of page or row it is: album, artist, playlist, track (music);
 * author, book, part (books); speaker, series, lecture (talks and courses). Pure.
 */
final class Lookup {
    private Lookup() { }

    /** The search groups, in the order the phone shows them. */
    static final String[] GROUPS = { "lists", "collections", "books", "movies", "shows", "clips", "talks", "scripture", "hymns", "albums", "artists", "playlists", "tracks" };
    static final String[] GROUP_TITLES = { "Lists", "Collections and genres", "Books", "Movies", "Shows", "Clips", "Talks and courses", "Scripture", "Hymns and poems", "Albums", "Artists", "Playlists", "Tracks" };

    /** The group of the household's own lists (watchlists, programs, menus, saved queries): always first. */
    static final String LISTS = "lists";

    /** The group of the leading rows home chose by what the words mean: above every other. */
    static final String TOP = "top";
    static final String COLLECTIONS = "collections";

    /** Home's search headings (SearchIntentRanking.mjs GROUP_TITLES) as this phone's groups. */
    private static final String[][] HEADINGS = {
            { "Our lists", LISTS }, { "Collections and genres", COLLECTIONS }, { "Books", "books" }, { "Movies", "movies" },
            { "Shows", "shows" }, { "Talks", "talks" }, { "Scripture", "scripture" }, { "Hymns and poems", "hymns" },
            { "Albums", "albums" }, { "Artists", "artists" }, { "Playlists", "playlists" }, { "Songs", "tracks" } };

    /** The id prefixes of the household's own lists, and what each is called on its row. */
    private static final String[][] LIST_KINDS = {
            { "watchlist:", "Watchlist" }, { "program:", "Program" }, { "menu:", "Menu" }, { "query:", "Saved query" } };

    /** Whether a search item is one of the household's own lists. */
    static boolean householdList(String id) {
        if (id == null) return false;
        for (String[] k : LIST_KINDS) if (id.startsWith(k[0]) && id.length() > k[0].length()) return true;
        return false;
    }

    /** "Watchlist · 12 items", "Program · 1 item", "Saved query" (no count from home: the kind alone). */
    static String listLine(String id, int count) {
        String word = "List";
        for (String[] k : LIST_KINDS) if (id != null && id.startsWith(k[0])) word = k[1];
        return count > 0 ? word + " · " + count + (count == 1 ? " item" : " items") : word;
    }

    /**
     * A list's row: opened as a playlist is (BrowseActivity.browseId reads c:<id> of a
     * playlist through the list catalog, a:0|<id>, as the library's list sources do).
     */
    private static JSONObject listRow(JSONObject item, String id, String title, Backend backend) throws JSONException {
        JSONObject meta = item.optJSONObject("metadata");
        int count = item.optInt("childCount", meta == null ? 0 : meta.optInt("childCount", 0));
        JSONObject o = new JSONObject().put("contentId", id).put("title", title).put("kind", "playlist")
                .put("id", MediaId.container(id)).put("browsable", true).put("playable", true)
                .put("subtitle", listLine(id, count));
        String art = backend == null ? null : BrowseTree.art(backend, Json.str(item, "thumbnail"));
        if (art != null) o.put("artUrl", art);
        return o;
    }

    /** The kind of an album, an artist and a track in a library of {@code libraryKind}. */
    static String albumKind(String libraryKind) {
        return LibraryKinds.BOOKS.equals(libraryKind) ? "book" : LibraryKinds.TALKS.equals(libraryKind) ? "series" : "album";
    }

    static String artistKind(String libraryKind) {
        return LibraryKinds.BOOKS.equals(libraryKind) ? "author" : LibraryKinds.TALKS.equals(libraryKind) ? "speaker" : "artist";
    }

    static String trackKind(String libraryKind) {
        return LibraryKinds.BOOKS.equals(libraryKind) ? "part" : LibraryKinds.TALKS.equals(libraryKind) ? "lecture" : "track";
    }

    /**
     * The library's first level: every audio Plex library with its kind, from home's
     * audio-libraries answer ({items:[{id, title, kind}]}; with {@code kinds} from a home
     * without that route, the Plex libraries of type artist and the old title rule), then the
     * household's list sources (Plex's audio playlists as "Playlists", programs, watchlists,
     * custom lists). Each entry is {id: a browse media id, title, kind}.
     */
    static JSONArray libraryRoot(JSONObject libraries, JSONObject audioSources, LibraryKinds kinds) throws JSONException {
        JSONArray out = new JSONArray();
        JSONArray libs = libraries == null ? null : libraries.optJSONArray("items");
        for (int i = 0; libs != null && i < libs.length(); i++) {
            JSONObject l = libs.optJSONObject(i);
            if (l == null) continue;
            JSONObject meta = l.optJSONObject("metadata");
            String type = Json.first(meta == null ? "" : Json.str(meta, "type"), Json.str(l, "type"));
            String id = Json.str(l, "id"), title = Json.str(l, "title");
            // Home's audio libraries carry their kind; the list endpoint's are filtered to audio.
            boolean audio = !Json.str(l, "kind").isEmpty() || "artist".equals(type);
            if (!audio || !ContentId.valid(id) || title.isEmpty()) continue;
            String kind = Json.str(l, "kind").isEmpty() ? kinds.of(title, LibraryKinds.sectionOf(id)) : Json.str(l, "kind");
            out.put(new JSONObject().put("id", MediaId.container(id)).put("title", title)
                    .put("kind", LibraryKinds.libraryTag(kind)));
        }
        JSONArray sources = audioSources == null ? null : audioSources.optJSONArray("items");
        for (int i = 0; sources != null && i < sources.length(); i++) {
            JSONObject s = sources.optJSONObject(i);
            if (s == null) continue;
            String id = Json.str(s, "id"), title = Json.str(s, "title");
            if (!ContentId.valid(id) || title.isEmpty()) continue;
            out.put(new JSONObject().put("id", MediaId.audioSource(id, 0))
                    .put("title", "plex:playlists".equals(id) ? "Playlists" : title).put("kind", "lists"));
        }
        return out;
    }

    /**
     * The video libraries of the Plex libraries answer (GET /api/v1/list/plex), each by its
     * section type: movie is Movies, show is Shows, any other type (artist, photo) is left out.
     * Each entry is {id: a browse media id, title, kind: library-movies | library-shows}, in
     * home's order, and only for a surface that lists video (LibraryKinds.visibleIn).
     */
    static JSONArray videoLibraries(JSONObject libraries, String surface) throws JSONException {
        JSONArray out = new JSONArray();
        java.util.List<JSONObject> found = new java.util.ArrayList<>();
        JSONArray libs = libraries == null ? null : libraries.optJSONArray("items");
        for (int i = 0; libs != null && i < libs.length(); i++) {
            JSONObject l = libs.optJSONObject(i);
            if (l == null) continue;
            JSONObject meta = l.optJSONObject("metadata");
            String kind = LibraryKinds.ofSectionType(Json.first(meta == null ? "" : Json.str(meta, "type"), Json.str(l, "type")));
            String id = Json.str(l, "id"), title = Json.str(l, "title");
            if (kind == null || !LibraryKinds.visibleIn(surface, kind) || !ContentId.valid(id) || title.isEmpty()) continue;
            found.add(new JSONObject().put("id", MediaId.container(id)).put("title", title).put("kind", LibraryKinds.libraryTag(kind)));
        }
        // One run: Movies and TV Shows first (Plex lists every movie library before any show one, so TV Shows sat mid-list), the rest A to Z.
        found.sort((a, b) -> {
            int ra = rank(a.optString("title")), rb = rank(b.optString("title"));
            return ra != rb ? Integer.compare(ra, rb) : a.optString("title").compareToIgnoreCase(b.optString("title"));
        });
        for (JSONObject f : found) out.put(f);
        return out;
    }

    private static int rank(String title) {
        String t = title.trim().toLowerCase(Locale.ROOT);
        return t.equals("movies") ? 0 : t.equals("tv shows") ? 1 : 2;
    }

    /** The kind of a heading entry in the library's first level (Read along): not a row, nothing to open. */
    static final String SECTION = "section";
    /** The Read along section's heading (readalong spec 8.1, 12). */
    static final String READ_ALONG_KEY = "readalong", READ_ALONG_TITLE = "Read along";

    /** The Read along heading: {id: section:readalong, key, title, kind: section}. */
    static JSONObject readAlongHeading() throws JSONException {
        return new JSONObject().put("id", SECTION + ":" + READ_ALONG_KEY).put("key", READ_ALONG_KEY)
                .put("title", READ_ALONG_TITLE).put("kind", SECTION);
    }

    /**
     * The Read along section from home's text catalog (GET /queue/catalog/text-collections:
     * {items:[{id, title, kind, count}]}): the heading, then a row per collection
     * ({id: c:text:…, title, kind, subtitle: its count in words}). Empty when home has none
     * (a home without the route answers null): never a heading with nothing under it.
     */
    static JSONArray readAlong(JSONObject collections) throws JSONException {
        JSONArray rows = new JSONArray();
        JSONArray items = collections == null ? null : collections.optJSONArray("items");
        for (int i = 0; items != null && i < items.length(); i++) {
            JSONObject c = items.optJSONObject(i);
            if (c == null) continue;
            String id = Json.str(c, "id"), title = Json.str(c, "title");
            if (!BrowseTree.isTextLevel(id) || !ContentId.valid(id) || title.isEmpty()) continue;
            String kind = BrowseTree.textRowKind(Json.first(Json.str(c, "kind"), "collection"));
            JSONObject row = new JSONObject().put("id", MediaId.container(id)).put("contentId", id).put("title", title)
                    .put("kind", kind == null ? "collection" : kind).put("browsable", true).put("playable", false);
            String line = countWords(id, c.optInt("count", 0));
            if (!line.isEmpty()) row.put("subtitle", line);
            rows.put(row);
        }
        JSONArray out = new JSONArray();
        if (rows.length() == 0) return out;
        out.put(readAlongHeading());
        for (int i = 0; i < rows.length(); i++) out.put(rows.get(i));
        return out;
    }

    /** A text collection's count in words: "5 volumes", "12 conferences", "341 hymns", "3 collections". */
    static String countWords(String id, int count) {
        if (count <= 0) return "";
        String one, many;
        if (id.startsWith("text:scripture")) { one = "volume"; many = "volumes"; }
        else if (id.startsWith("text:talk")) { one = "conference"; many = "conferences"; }
        else if (id.startsWith("text:hymn")) { one = "hymn"; many = "hymns"; }
        else if (id.startsWith("text:poem")) { one = "collection"; many = "collections"; }
        else { one = "item"; many = "items"; }
        return count + " " + (count == 1 ? one : many);
    }

    /** {@code root} with {@code section} put in before the first list source (spec 8.1: between the audio libraries and the lists). */
    static JSONArray withReadAlong(JSONArray root, JSONArray section) throws JSONException {
        if (section == null || section.length() == 0) return root;
        JSONArray out = new JSONArray();
        boolean placed = false;
        for (int i = 0; i < root.length(); i++) {
            JSONObject e = root.getJSONObject(i);
            if (!placed && "lists".equals(e.optString("kind"))) {
                for (int s = 0; s < section.length(); s++) out.put(section.get(s));
                placed = true;
            }
            out.put(e);
        }
        if (!placed) for (int s = 0; s < section.length(); s++) out.put(section.get(s));
        return out;
    }

    /** Whether a kept collection is text (readalong): a {@code text:} collection, or one whose tracks carry a textKind. */
    static boolean keptText(JSONObject kept) {
        if (kept == null) return false;
        if (BrowseTree.isTextLevel(kept.optString("contentId"))) return true;
        JSONArray tracks = kept.optJSONArray("tracks");
        for (int i = 0; tracks != null && i < tracks.length(); i++) {
            JSONObject t = tracks.optJSONObject(i);
            if (t != null && !t.optString("textKind", "").isEmpty()) return true;
        }
        return false;
    }

    /**
     * The library's first level with no home (readalong spec 8.3): what is kept on this phone,
     * newest first (kind kept), the text among it under the Read along heading after the rest.
     * No heading when no text is kept.
     */
    static JSONArray offlineLibrary(List<JSONObject> kept, int max) throws JSONException {
        List<JSONObject> plain = new java.util.ArrayList<>(), text = new java.util.ArrayList<>();
        for (JSONObject k : kept) (keptText(k) ? text : plain).add(k);
        JSONArray out = new JSONArray();
        for (MediaNode n : BrowseTree.keptNodes(plain, max, null)) out.put(n.toJson().put("kind", "kept"));
        List<MediaNode> textNodes = BrowseTree.keptNodes(text, max, null);
        if (!textNodes.isEmpty()) {
            out.put(readAlongHeading());
            for (MediaNode n : textNodes) out.put(n.toJson().put("kind", "kept"));
        }
        return out;
    }

    /** {@code root} with {@code video} put in before the first list source or section (audio libraries, video libraries, Read along, lists). */
    static JSONArray withVideo(JSONArray root, JSONArray video) throws JSONException {
        JSONArray out = new JSONArray();
        boolean placed = false;
        for (int i = 0; i < root.length(); i++) {
            JSONObject e = root.getJSONObject(i);
            if (!placed && ("lists".equals(e.optString("kind")) || SECTION.equals(e.optString("kind")))) {
                for (int v = 0; v < video.length(); v++) out.put(video.get(v));
                placed = true;
            }
            out.put(e);
        }
        if (!placed) for (int v = 0; v < video.length(); v++) out.put(video.get(v));
        return out;
    }

    /**
     * The kind of a search item (album, author, lecture…), or null when the phone does not
     * play it.
     */
    static String kindOf(JSONObject item, LibraryKinds kinds) {
        JSONObject meta = item.optJSONObject("metadata");
        // A text item is known by home's textKind before any media-type test (a talk is a video
        // with its picture, and the test below would drop it): readalong spec 10.1.
        String textKind = meta == null ? "" : Json.str(meta, "textKind");
        if (!textKind.isEmpty()) return textKindOf(item, meta, textKind);
        String type = meta == null ? "" : Json.str(meta, "type");
        String library = kinds.ofItem(item);
        if ("container".equals(Json.str(item, "itemType"))) {
            switch (type) {
                case "album": return albumKind(library);
                case "artist": return artistKind(library);
                case "playlist": return "playlist";
                // A collection of films or shows opens on its library's page: posters, all of them, and a tap opens
                // the film. As a playlist it stopped at 50 of 147 and a tap played (2026-12-22). A music one is a playlist.
                case "collection": {
                    String in = sectionKind(meta, library);
                    return LibraryKinds.isVideo(in) ? LibraryKinds.libraryTag(in) : "playlist";
                }
                // A genre opens as its library's page does, narrowed to it.
                case "genre": return LibraryKinds.libraryTag(sectionKind(meta, library));
                default: return null;   // shows, seasons, films: not for this player
            }
        }
        String media = Json.first(Json.str(item, "mediaType"), type).toLowerCase(Locale.ROOT);
        if (Json.str(item, "mediaUrl").isEmpty() && !"track".equals(type)) return null;
        if (!media.isEmpty() && !media.equals("audio") && !media.equals("track")) return null;
        return trackKind(library);
    }

    /** The kind of the library a collection or genre is in: a video library by its section type, else {@code library}. */
    private static String sectionKind(JSONObject meta, String library) {
        String video = LibraryKinds.ofSectionType(Json.str(meta, "librarySectionType"));
        return video == null ? library : video;
    }

    /** A Plex collection or genre: a set of a library's things, in the Collections and genres group. */
    private static boolean isSet(JSONObject meta) {
        String type = meta == null || !Json.str(meta, "textKind").isEmpty() ? "" : Json.str(meta, "type");
        return "collection".equals(type) || "genre".equals(type);
    }

    /**
     * The kind of an item home tagged with a textKind: a scripture chapter, or a verse when the
     * match names one; a scripture book (home's book row, a container); a talk (a lecture), or
     * talk-speaker for home's speaker row ({@code text:talk/speaker/<slug>}: a plain list of
     * their talks, newest first, never a Plex speaker's person page); a hymn; a poem. Null for a text container
     * of any other type, and for a text item with nothing to play.
     */
    private static String textKindOf(JSONObject item, JSONObject meta, String textKind) {
        String type = Json.first(Json.str(meta, "type"), Json.str(item, "type"));
        if ("container".equals(Json.str(item, "itemType"))) {
            if ("scripture".equals(textKind) && "book".equals(type)) return "scripture-book";
            if ("talk".equals(textKind) && "speaker".equals(type)) return "talk-speaker";
            if ("poem".equals(textKind)) return "collection";
            return null;
        }
        if (Json.str(item, "mediaUrl").isEmpty()) return null;
        switch (textKind) {
            case "scripture": {
                JSONObject match = meta.optJSONObject("match");
                return match != null && !Json.str(match, "verse").isEmpty() ? "verse" : "chapter";
            }
            case "talk": return "lecture";
            case "hymn": return "hymn";
            case "poem": return "poem";
            default: return null;
        }
    }

    /** The search group of a kind: a book part is under Books and a lecture under Talks and courses, never Tracks. */
    static String groupOfKind(String kind) {
        if (kind == null) return null;
        switch (kind) {
            case "book": case "author": case "part": return "books";
            case "series": case "speaker": case "lecture": case "talk-speaker": return "talks";
            case "chapter": case "verse": case "scripture-book": return "scripture";
            case "hymn": case "poem": case "collection": return "hymns";
            case "album": return "albums";
            case "artist": return "artists";
            case "playlist": return "playlists";
            default: return "tracks";
        }
    }

    /**
     * Whether the phone lists a search item at all: of home's songs only the hymns
     * ({@code singalong:hymn/…}); home sends Primary songs to every caller, and the phone
     * asks for hymns only (readalong plan P10), so any other one is dropped here too.
     */
    static boolean listed(String id) {
        return id == null || !id.startsWith("singalong:") || id.startsWith("singalong:hymn/");
    }

    /** A search item's match kind (reference, book, heading, name, phrase, words), or "". */
    static String matchKind(JSONObject item) {
        JSONObject meta = item == null ? null : item.optJSONObject("metadata");
        JSONObject match = meta == null ? null : meta.optJSONObject("match");
        return match == null ? "" : Json.str(match, "kind");
    }

    /** Which group a search item belongs to, or null when the phone does not play it. */
    static String groupOf(JSONObject item, LibraryKinds kinds) { return groupOfKind(kindOf(item, kinds)); }

    /**
     * Search results by group: {groups:[{key, title, items:[{id, contentId, title,
     * subtitle?, artUrl?, kind, browsable, playable}], more}], offline:false}. At most
     * {@code perGroup} items each; "more" says how many were left out. A text item's row also
     * carries {@code textKind}, {@code match} (as home sent it) and, for a verse or paragraph
     * hit, {@code block}; the first item home matched as a scripture reference is
     * {@code reference} (the same row), above every group and not in one (readalong spec 10.1).
     */
    static JSONObject groups(JSONObject response, Backend backend, int perGroup, LibraryKinds kinds) throws JSONException {
        return groups(response, backend, perGroup, kinds, null);
    }

    /**
     * The video kind of a search item the phone lists: movie (a leaf) or show (a container);
     * null for anything else (a season or an episode is reached through its show).
     */
    static String videoKindOf(JSONObject item) {
        String kind = VideoRows.kindOf(item);
        return "movie".equals(kind) || "show".equals(kind) ? kind : null;
    }

    /**
     * {@link #groups(JSONObject, Backend, int, LibraryKinds)} for a surface. The phone also gets
     * Movies (a film plays or opens its page, p:) and Shows (a show opens its page, c:), after
     * Books; any other surface, and none, is audio only (LibraryKinds.visibleIn).
     */
    static JSONObject groups(JSONObject response, Backend backend, int perGroup, LibraryKinds kinds, String surface) throws JSONException {
        return groups(response, backend, perGroup, kinds, surface, null);
    }

    /**
     * {@code videoLibraries}: when it lists any, a film or show found in another library (a concert
     * video in Music) is not offered, since the phone has no page to open it in. Without it, all are.
     */
    static JSONObject groups(JSONObject response, Backend backend, int perGroup, LibraryKinds kinds, String surface, VideoSections videoLibraries) throws JSONException {
        return groups(response, null, null, backend, perGroup, kinds, surface, videoLibraries);
    }

    /**
     * With the leading rows home chose ({@code top}, each with its {@code line}) as a first group
     * "Top results", its rows in no group below, and the groups in the order of home's
     * {@code headings}. Without them (an older home) the groups are in the usual order.
     */
    static JSONObject groups(JSONObject response, JSONArray top, java.util.List<String> headings, Backend backend, int perGroup,
                             LibraryKinds kinds, String surface, VideoSections videoLibraries) throws JSONException {
        java.util.List<String> keys = java.util.Arrays.asList(GROUPS);
        JSONArray[] buckets = new JSONArray[GROUPS.length];
        int[] more = new int[GROUPS.length];
        for (int g = 0; g < GROUPS.length; g++) buckets[g] = new JSONArray();
        JSONObject reference = null;
        JSONArray items = response == null ? null : response.optJSONArray("items");
        for (int i = 0; items != null && i < items.length() && reference == null; i++) {
            JSONObject item = items.optJSONObject(i);
            Found found = !"reference".equals(matchKind(item)) ? null : rowOf(item, backend, kinds, surface, videoLibraries);
            if (found != null && found.text) reference = found.row;
        }
        java.util.Set<String> placed = new java.util.HashSet<>();
        if (reference != null) placed.add(reference.optString("contentId"));
        JSONArray leading = new JSONArray();
        for (int i = 0; top != null && i < top.length(); i++) {
            JSONObject item = top.optJSONObject(i);
            Found found = rowOf(item, backend, kinds, surface, videoLibraries);
            if (found == null || !placed.add(found.row.optString("contentId"))) continue;
            String line = Json.str(item, "line");
            if (!line.isEmpty()) found.row.put("topLine", line);
            leading.put(found.row);
        }
        for (int i = 0; items != null && i < items.length(); i++) {
            Found found = rowOf(items.optJSONObject(i), backend, kinds, surface, videoLibraries);
            if (found == null || !placed.add(found.row.optString("contentId"))) continue;
            int g = keys.indexOf(found.group);
            if (buckets[g].length() >= perGroup) more[g]++; else buckets[g].put(found.row);
        }
        java.util.List<String> order = new java.util.ArrayList<>();
        for (String heading : headings == null ? new java.util.ArrayList<String>() : headings) {
            for (String[] h : HEADINGS) if (h[0].equals(heading) && !order.contains(h[1])) order.add(h[1]);
        }
        for (String key : keys) if (!order.contains(key)) order.add(key);
        JSONArray groups = new JSONArray();
        if (leading.length() > 0) {
            groups.put(new JSONObject().put("key", TOP).put("title", "Top results").put("items", leading).put("more", 0));
        }
        for (String key : order) {
            int g = keys.indexOf(key);
            if (buckets[g].length() == 0) continue;
            groups.put(new JSONObject().put("key", key).put("title", GROUP_TITLES[g])
                    .put("items", buckets[g]).put("more", more[g]));
        }
        JSONObject body = new JSONObject().put("groups", groups).put("offline", false);
        if (reference != null) body.put("reference", reference);
        return body;
    }

    /** A search item as the phone draws it, and its group. */
    private static final class Found {
        final String group;
        final JSONObject row;
        final boolean text;

        Found(String group, JSONObject row, boolean text) { this.group = group; this.row = row; this.text = text; }
    }

    /** The row and group of a search item, or null when this surface does not list it. */
    private static Found rowOf(JSONObject item, Backend backend, LibraryKinds kinds, String surface, VideoSections videoLibraries) throws JSONException {
        if (item == null) return null;
        String id = Json.str(item, "id"), title = Json.str(item, "title");
        if (!listed(id) || !ContentId.valid(id) || title.isEmpty()) return null;
        if (householdList(id)) return new Found(LISTS, listRow(item, id, title, backend), false);
        boolean video = LibraryKinds.visibleIn(surface, LibraryKinds.MOVIES);
        JSONObject meta = item.optJSONObject("metadata");
        boolean text = meta != null && !Json.str(meta, "textKind").isEmpty();
        // A local clip plays as a single audio selection, without a Plex film page.
        if (video && id.startsWith("files:video/clips/") && "video".equals(Json.str(item, "mediaType"))
                && !"container".equals(Json.str(item, "itemType")) && !Json.str(item, "mediaUrl").isEmpty()) {
            JSONObject clip = new JSONObject().put("contentId", id).put("id", MediaId.leaf(id, null))
                    .put("kind", "track").put("mediaType", "video").put("title", title)
                    .put("subtitle", Json.first(Json.str(item, "subtitle"), ContentId.local(id)))
                    .put("browsable", false).put("playable", true);
            return new Found("clips", clip, false);
        }
        String videoKind = video && !text ? videoKindOf(item) : null;
        if (videoKind != null) {
            if (videoLibraries != null && videoLibraries.any() && !videoLibraries.holds(item)) return null;
            return new Found("movie".equals(videoKind) ? "movies" : "shows", videoResult(item, meta, id, title, videoKind, backend), false);
        }
        String kind = kindOf(item, kinds);
        boolean set = isSet(meta);
        String group = set ? COLLECTIONS : groupOfKind(kind);
        if (kind == null || group == null) return null;
        // A set of films or shows is for a screen that lists video.
        if (set && !video && LibraryKinds.isVideo(sectionKind(meta, LibraryKinds.MUSIC))) return null;
        boolean track = !"container".equals(Json.str(item, "itemType"));
        JSONObject o = new JSONObject().put("contentId", id).put("title", title).put("kind", kind)
                .put("id", track ? MediaId.leaf(id, null) : MediaId.container(id))
                .put("browsable", !track).put("playable", true);
        String year = meta == null ? "" : Json.str(meta, "year");
        if (!year.isEmpty() && !"0".equals(year)) o.put("year", year);
        String sub = Json.first(meta == null ? "" : Json.str(meta, "artist"),
                meta == null ? "" : Json.str(meta, "parentTitle"), Json.str(item, "subtitle"));
        if (sub.isEmpty() && set) sub = Json.str(meta, "librarySectionTitle");
        if (!sub.isEmpty()) o.put("subtitle", sub);
        String art = backend == null ? null : BrowseTree.art(backend, Json.str(item, "thumbnail"));
        if (art != null) o.put("artUrl", art);
        if (text) textFields(o, item, meta);
        return new Found(group, o, text);
    }

    /**
     * What a text row carries for its line, its tap and its hand-off (readalong spec 10.2, 10.3):
     * textKind, match as home sent it and the hit's block; the facts its second line is made of
     * (durationSec; a chapter's heading, volumeTitle and reference; a talk's speaker, conference
     * and session; a hymn's number; a poem's author; a book's chapters, a speaker's talks); the
     * {@code text:} list home says it plays in (listId: a book, conference or collection); and
     * for a verse found by reference, that verse's words (verseText, from the chapter home sent
     * whole), which its second line begins with and Copy falls back to.
     */
    private static void textFields(JSONObject row, JSONObject item, JSONObject meta) throws JSONException {
        String textKind = Json.str(meta, "textKind");
        row.put("textKind", textKind);
        boolean container = "container".equals(Json.str(item, "itemType"));
        long seconds = item.optLong("duration", 0);
        if (!container && seconds > 0) row.put("durationSec", seconds);
        putFact(row, "reference", Json.str(meta, "reference"));
        putFact(row, "conference", Json.str(meta, "conference"));
        putFact(row, "session", Json.str(meta, "session"));
        // The book, conference or collection home says it plays in (a hymn has none).
        String listId = Json.str(meta, "listId");
        if (!container && !"hymn".equals(textKind) && listId.startsWith("text:") && ContentId.valid(listId)) row.put("listId", listId);
        switch (textKind) {
            case "scripture":
                putFact(row, "volumeTitle", Json.first(Json.str(meta, "volumeTitle"), Json.str(meta, "parentTitle")));
                if (!container) putFact(row, "heading", Json.str(item, "subtitle"));
                if (meta.optInt("chapters", 0) > 0) row.put("chapters", meta.optInt("chapters"));
                break;
            case "talk":
                putFact(row, "speaker", Json.first(Json.str(meta, "speaker"), container ? "" : Json.str(item, "subtitle")));
                if (meta.optInt("talks", 0) > 0) row.put("talks", meta.optInt("talks"));
                break;
            case "hymn":
                if (meta.optInt("number", 0) > 0) row.put("number", meta.optInt("number"));
                break;
            case "poem":
                putFact(row, "author", Json.first(Json.str(meta, "author"), Json.str(item, "subtitle")));
                break;
            default:
                break;
        }
        JSONObject match = meta.optJSONObject("match");
        if (match == null) return;
        row.put("match", match);
        if (match.has("block") && !match.isNull("block")) {
            int block = match.optInt("block", -1);
            if (block >= 0) row.put("block", block);
        }
        String verse = Json.str(match, "verse");
        if ("scripture".equals(textKind) && !verse.isEmpty()) putFact(row, "verseText", verseText(item, verse));
    }

    private static void putFact(JSONObject row, String key, String value) throws JSONException {
        if (value != null && !value.isEmpty()) row.put(key, value);
    }

    /** At most this many characters of a verse ride on a search row (a line's worth and Copy's fallback). */
    static final int VERSE_TEXT_MAX = 600;

    /**
     * One verse's words from the chapter's own verses ({@code content.data}: [{verse, text}]),
     * as read: footnote marks gone, small caps raised, layout marks (§¶ ¶ ▼ ◄ / _) as spaces
     * (shared/contracts/media/scriptureMarks.mjs). "" when the chapter came without them.
     */
    static String verseText(JSONObject item, String verse) {
        JSONObject content = item == null ? null : item.optJSONObject("content");
        JSONArray data = content == null ? null : content.optJSONArray("data");
        for (int i = 0; data != null && i < data.length(); i++) {
            JSONObject v = data.optJSONObject(i);
            if (v == null || !verse.equals(Json.str(v, "verse"))) continue;
            String words = cleanVerse(Json.str(v, "text"));
            return words.length() > VERSE_TEXT_MAX ? words.substring(0, VERSE_TEXT_MAX) : words;
        }
        return "";
    }

    /** A footnote mark ｢3｣, removed. */
    private static final java.util.regex.Pattern VERSE_FOOTNOTE = java.util.regex.Pattern.compile("｢\\d+｣");
    /** Small caps ｟faith｠, raised to capitals. */
    private static final java.util.regex.Pattern VERSE_SMALL_CAPS = java.util.regex.Pattern.compile("｟(.*?)｠");
    /** Layout marks, read as spaces. */
    private static final java.util.regex.Pattern VERSE_LAYOUT = java.util.regex.Pattern.compile("§¶|¶|▼|◄|/|_");
    private static final java.util.regex.Pattern VERSE_SPACES = java.util.regex.Pattern.compile("\\s+");

    static String cleanVerse(String raw) {
        if (raw == null) return "";
        String s = VERSE_FOOTNOTE.matcher(raw).replaceAll("");
        java.util.regex.Matcher m = VERSE_SMALL_CAPS.matcher(s);
        StringBuffer b = new StringBuffer();
        while (m.find()) m.appendReplacement(b, java.util.regex.Matcher.quoteReplacement(" " + m.group(1).toUpperCase(Locale.ROOT)));
        m.appendTail(b);
        return VERSE_SPACES.matcher(VERSE_LAYOUT.matcher(b.toString()).replaceAll(" ")).replaceAll(" ").trim();
    }

    /** A film or show found by search: cover, title, "year · library", opened by its page (a video row, as the Movies and Shows levels draw it). */
    private static JSONObject videoResult(JSONObject item, JSONObject meta, String id, String title, String kind, Backend backend) throws JSONException {
        boolean show = "show".equals(kind);
        String year = meta == null ? "" : Json.str(meta, "year");
        if ("0".equals(year)) year = "";
        String library = meta == null ? "" : Json.first(Json.str(meta, "librarySectionTitle"), Json.str(meta, "library"));
        String sub = year.isEmpty() ? library : library.isEmpty() ? year : year + " · " + library;
        JSONObject flat = new JSONObject();
        if (!year.isEmpty()) flat.put("year", year);
        JSONObject o = new JSONObject().put("contentId", id).put("title", title).put("kind", kind).put("video", true)
                .put("id", show ? MediaId.container(id) : MediaId.leaf(id, null))
                .put("browsable", show).put("playable", true).put("watched", false)
                .put("spoken", VideoRows.spoken(kind, title, flat));
        if (!year.isEmpty()) o.put("year", year);
        if (!sub.isEmpty()) o.put("subtitle", sub);
        String art = backend == null ? null : BrowseTree.art(backend, Json.str(item, "thumbnail"));
        if (art != null) o.put("artUrl", art);
        return o;
    }

    /**
     * An author in a book library found by search: their books, for the Books group (Plex's
     * search finds "Boethius" the author, not the book whose title does not hold the name).
     */
    static JSONArray booksOf(JSONObject children, String author, Backend backend, int max) throws JSONException {
        JSONArray out = new JSONArray();
        JSONArray items = children == null ? null : children.optJSONArray("items");
        for (int i = 0; items != null && i < items.length() && out.length() < max; i++) {
            JSONObject c = items.optJSONObject(i);
            if (c == null) continue;
            String id = Json.str(c, "id"), title = Json.str(c, "title");
            if (!ContentId.valid(id) || title.isEmpty() || !"container".equals(Json.str(c, "itemType"))) continue;
            JSONObject o = new JSONObject().put("id", MediaId.container(id)).put("contentId", id).put("title", title)
                    .put("kind", "book").put("browsable", true).put("playable", true);
            if (author != null && !author.isEmpty()) o.put("subtitle", author);
            String year = Json.str(c, "year");
            if (!year.isEmpty() && !"0".equals(year)) o.put("year", year);
            MediaBlock.rowOnto(c, o);
            String art = backend == null ? null : BrowseTree.art(backend, Json.str(c, "thumbnail"));
            if (art != null) o.put("artUrl", art);
            out.put(o);
        }
        return out;
    }

    /** Authors (artists in a book library) among search results: their content ids and names. */
    static java.util.List<String[]> authors(JSONObject response, int max, LibraryKinds kinds) {
        java.util.List<String[]> out = new java.util.ArrayList<>();
        JSONArray items = response == null ? null : response.optJSONArray("items");
        for (int i = 0; items != null && i < items.length() && out.size() < max; i++) {
            JSONObject item = items.optJSONObject(i);
            if (item == null || !"container".equals(Json.str(item, "itemType"))) continue;
            JSONObject meta = item.optJSONObject("metadata");
            if (meta == null || !"artist".equals(Json.str(meta, "type"))) continue;
            if (!LibraryKinds.BOOKS.equals(kinds.ofItem(item)) || !ContentId.valid(Json.str(item, "id"))) continue;
            out.add(new String[] { Json.str(item, "id"), Json.str(item, "title") });
        }
        return out;
    }

    /**
     * Puts {@code books} last in the Books group of {@code body} (rows already shown keep their
     * places), making the group when there is none, after the groups that are there except the
     * reference. For a streamed search, where the Books group may be on screen already.
     */
    static void appendBooks(JSONObject body, JSONArray books) throws JSONException {
        if (books.length() == 0) return;
        JSONArray groups = body.getJSONArray("groups");
        for (int g = 0; g < groups.length(); g++) {
            JSONObject grp = groups.getJSONObject(g);
            if (!"books".equals(grp.optString("key"))) continue;
            JSONArray old = grp.getJSONArray("items");
            java.util.Set<String> seen = new java.util.HashSet<>();
            for (int i = 0; i < old.length(); i++) seen.add(old.getJSONObject(i).optString("id"));
            for (int i = 0; i < books.length(); i++) if (seen.add(books.getJSONObject(i).optString("id"))) old.put(books.getJSONObject(i));
            return;
        }
        JSONArray merged = new JSONArray();
        java.util.Set<String> seen = new java.util.HashSet<>();
        for (int i = 0; i < books.length(); i++) if (seen.add(books.getJSONObject(i).optString("id"))) merged.put(books.getJSONObject(i));
        groups.put(new JSONObject().put("key", "books").put("title", "Books").put("items", merged).put("more", 0));
    }

    /**
     * Orders {@code body}'s groups for a search drawn as its sources answer: Top results first
     * (without them, from an older home, Lists), then
     * the groups already shown ({@code shown}, in their order), then new ones in the usual
     * order. A group that arrives late goes below what the person may be about to tap.
     * {@code shown} is updated to the new order.
     */
    static void stableOrder(JSONObject body, java.util.List<String> shown) throws JSONException {
        JSONArray groups = body.optJSONArray("groups");
        if (groups == null) return;
        java.util.Map<String, JSONObject> byKey = new java.util.LinkedHashMap<>();
        for (int g = 0; g < groups.length(); g++) byKey.put(groups.getJSONObject(g).optString("key"), groups.getJSONObject(g));
        java.util.List<String> order = new java.util.ArrayList<>();
        String first = byKey.containsKey(TOP) ? TOP : LISTS;
        if (byKey.containsKey(first)) order.add(first);
        for (String k : shown) if (byKey.containsKey(k) && !order.contains(k)) order.add(k);
        for (String k : byKey.keySet()) if (!order.contains(k)) order.add(k);
        JSONArray out = new JSONArray();
        for (String k : order) out.put(byKey.get(k));
        body.put("groups", out);
        // What is shown now stays where it is in every later answer (items only ever arrive).
        for (String k : order) if (!first.equals(k) && !shown.contains(k)) shown.add(k);
    }

    /** Puts {@code books} first in the Books group of {@code body}, making the group when there is none. */
    static void prependBooks(JSONObject body, JSONArray books) throws JSONException {
        if (books.length() == 0) return;
        JSONArray groups = body.getJSONArray("groups");
        JSONObject booksGroup = null;
        for (int g = 0; g < groups.length(); g++) if ("books".equals(groups.getJSONObject(g).optString("key"))) booksGroup = groups.getJSONObject(g);
        JSONArray merged = new JSONArray();
        java.util.Set<String> seen = new java.util.HashSet<>();
        for (int i = 0; i < books.length(); i++) if (seen.add(books.getJSONObject(i).optString("id"))) merged.put(books.getJSONObject(i));
        if (booksGroup != null) {
            JSONArray old = booksGroup.getJSONArray("items");
            for (int i = 0; i < old.length(); i++) if (seen.add(old.getJSONObject(i).optString("id"))) merged.put(old.getJSONObject(i));
            booksGroup.put("items", merged);
            return;
        }
        JSONArray reordered = new JSONArray().put(new JSONObject().put("key", "books").put("title", "Books").put("items", merged).put("more", 0));
        for (int g = 0; g < groups.length(); g++) reordered.put(groups.get(g));
        body.put("groups", reordered);
    }

    /** What an item is, in home's word ("track", "album", "playlist"); "" when it gave none. */
    static String type(JSONObject info) {
        return Json.first(Json.str(info, "type"), Json.str(info == null ? null : info.optJSONObject("metadata"), "type"));
    }

    /**
     * What a track belongs to, from its info: {album:{id, title, kind}, artist:{id, title, kind}}
     * as browse media ids, a book library's being a book and an author, a talks library's a
     * series and a speaker. An episode's are its show and season instead:
     * {show:{id, title, kind:"show"}, season:{id, title, kind:"season"}} (a screen start queues the
     * show from the episode, never the episode alone).
     */
    static JSONObject parents(JSONObject info, LibraryKinds kinds) throws JSONException {
        JSONObject out = new JSONObject();
        JSONObject meta = info == null ? null : info.optJSONObject("metadata");
        if (meta == null) return out;
        String source = ContentId.source(Json.first(Json.str(info, "contentId"), Json.str(info, "id"), "plex:0"));
        if ("episode".equals(Json.first(Json.str(info, "type"), Json.str(meta, "type")))) {
            String season = Json.str(meta, "parentId"), show = Json.str(meta, "grandparentId");
            if (!show.isEmpty() && ContentId.valid(source + ":" + show)) {
                out.put("show", new JSONObject().put("id", MediaId.container(source + ":" + show))
                        .put("title", Json.str(meta, "grandparentTitle")).put("kind", "show"));
            }
            if (!season.isEmpty() && ContentId.valid(source + ":" + season)) {
                out.put("season", new JSONObject().put("id", MediaId.container(source + ":" + season))
                        .put("title", Json.str(meta, "parentTitle")).put("kind", "season"));
            }
            return out;
        }
        String library = kinds.ofItem(info);
        String album = Json.str(meta, "albumId"), artist = Json.str(meta, "artistId");
        if (!album.isEmpty() && ContentId.valid(source + ":" + album)) {
            out.put("album", new JSONObject().put("id", MediaId.container(source + ":" + album))
                    .put("title", Json.first(Json.str(meta, "album"), Json.str(meta, "parentTitle"))).put("kind", albumKind(library)));
        }
        if (!artist.isEmpty() && ContentId.valid(source + ":" + artist)) {
            out.put("artist", new JSONObject().put("id", MediaId.container(source + ":" + artist))
                    .put("title", Json.first(Json.str(meta, "artist"), Json.str(meta, "grandparentTitle"))).put("kind", artistKind(library)));
        }
        return out;
    }

    /** Progress of the given items from the household's recent list: {contentId: {playhead, duration, finished}}. */
    static JSONObject progress(JSONObject recent, java.util.Set<String> ids) throws JSONException {
        JSONObject out = new JSONObject();
        JSONArray items = recent == null ? null : recent.optJSONArray("items");
        for (int i = 0; items != null && i < items.length(); i++) {
            JSONObject r = items.optJSONObject(i);
            if (r == null) continue;
            String id = Json.str(r, "contentId");
            if (!ids.contains(id) || out.has(id)) continue;
            out.put(id, new JSONObject().put("playhead", r.optLong("playhead", 0)).put("duration", r.optLong("duration", 0))
                    .put("finished", r.optBoolean("finished", false)));
        }
        return out;
    }

    /**
     * Search with no home: the collections kept on this phone whose title holds every word
     * of the query, as one group ("On this phone"), {groups, offline:true}. No kept texts are
     * read (names only); {@link #offline(List, String, KeptTextSource)} reads them.
     */
    static JSONObject offline(List<JSONObject> kept, String text) throws JSONException {
        return offline(kept, text, null);
    }

    /** Words as home folds them (TextIndex.foldWords): lowercase, "&" as "and", apostrophes dropped, any other non-letter, non-digit a break. */
    static List<String> foldWords(String text) {
        if (text == null) return java.util.Collections.emptyList();
        String s = APOSTROPHES.matcher(text.toLowerCase(Locale.ROOT).replace("&", " and ")).replaceAll("");
        s = NOT_WORD.matcher(s).replaceAll(" ").trim();
        return s.isEmpty() ? java.util.Collections.<String>emptyList() : java.util.Arrays.asList(s.split(" "));
    }

    private static final java.util.regex.Pattern APOSTROPHES = java.util.regex.Pattern.compile("['‘’ʼ]");
    private static final java.util.regex.Pattern NOT_WORD = java.util.regex.Pattern.compile("[^\\p{L}\\p{N}]+");
    private static final java.util.regex.Pattern DIGITS = java.util.regex.Pattern.compile("\\d+");
    private static final java.util.regex.Pattern HYMN_ID = java.util.regex.Pattern.compile("^singalong:hymn/0*(\\d+)$");

    /** Longest snippet in characters of the text, ellipses not counted; characters kept before the first hit (TextIndex). */
    static final int SNIPPET_CHARS = 60, SNIPPET_LEAD = 20;

    private static final String WORD_EDGE_BEFORE = "(?<![\\p{L}\\p{N}])", WORD_EDGE_AFTER = "(?![\\p{L}\\p{N}])";
    private static final String SEP = "[^\\p{L}\\p{N}]+", SEP_AMP = "[^\\p{L}\\p{N}]*";

    /** A folded word as a pattern over the original text: apostrophes may sit between letters, "and" may be "&" (TextIndex.wordPattern). */
    private static String wordPattern(String word) {
        if ("and".equals(word)) return "(?:and|&)";
        StringBuilder b = new StringBuilder();
        for (int i = 0; i < word.length(); ) {
            int cp = word.codePointAt(i);
            if (i > 0) b.append("['‘’ʼ]?");
            b.append(java.util.regex.Pattern.quote(new String(Character.toChars(cp))));
            i += Character.charCount(cp);
        }
        return b.toString();
    }

    /** The words as one phrase over the original text (TextIndex.phraseRegExp). */
    private static java.util.regex.Pattern phrasePattern(List<String> words) {
        StringBuilder body = new StringBuilder(wordPattern(words.get(0)));
        for (int i = 1; i < words.size(); i++) {
            if ("and".equals(words.get(i))) {
                body.append("(?:").append(SEP).append("and|").append(SEP_AMP).append("&)");
            } else {
                String sep = "and".equals(words.get(i - 1)) ? "(?:(?<=&)" + SEP_AMP + "|" + SEP + ")" : SEP;
                body.append(sep).append(wordPattern(words.get(i)));
            }
        }
        return java.util.regex.Pattern.compile(WORD_EDGE_BEFORE + body + WORD_EDGE_AFTER,
                java.util.regex.Pattern.CASE_INSENSITIVE | java.util.regex.Pattern.UNICODE_CASE);
    }

    private static int find(String src, String pattern) {
        java.util.regex.Matcher m = java.util.regex.Pattern.compile(WORD_EDGE_BEFORE + pattern + WORD_EDGE_AFTER,
                java.util.regex.Pattern.CASE_INSENSITIVE | java.util.regex.Pattern.UNICODE_CASE).matcher(src);
        return m.find() ? m.start() : -1;
    }

    /**
     * Up to SNIPPET_CHARS of the text around the first hit (the phrase, else the first query
     * word found), cut at word boundaries, "…" where text was cut: home's TextIndex.snippetOf.
     */
    static String snippetOf(String text, List<String> words, boolean phrase) {
        String src = text == null ? "" : text.replaceAll("\\s+", " ").trim();
        if (src.isEmpty() || words.isEmpty()) return src;
        int at = -1;
        if (phrase) {
            // Home's snippetOf joins the word patterns plainly (not phraseRegExp's "&" rules): the same here.
            StringBuilder joined = new StringBuilder();
            for (String w : words) joined.append(joined.length() == 0 ? "" : SEP).append(wordPattern(w));
            at = find(src, joined.toString());
        }
        for (int i = 0; at < 0 && i < words.size(); i++) at = find(src, wordPattern(words.get(i)));
        if (at < 0) at = 0;
        if (src.length() <= SNIPPET_CHARS) return src;
        int start = Math.max(0, at - SNIPPET_LEAD);
        int end = Math.min(src.length(), start + SNIPPET_CHARS);
        if (end == src.length()) start = Math.max(0, end - SNIPPET_CHARS);
        if (start > 0) {
            int space = src.indexOf(' ', start);
            if (space >= 0 && space < at) start = space + 1;
        }
        if (end < src.length()) {
            int space = src.lastIndexOf(' ', end);
            if (space > Math.max(start, at)) end = space;
        }
        String body = src.substring(start, end).trim();
        return (start > 0 ? "…" : "") + body + (end < src.length() ? "…" : "");
    }

    /** One searchable block of a kept text: a verse, paragraph or stanza (home's TEXT_BLOCKS), its words folded once. */
    private static final class Block {
        final int index;
        final String n, text;
        final java.util.Set<String> words;
        Block(int index, String n, String text) {
            this.index = index;
            this.n = n;
            this.text = text;
            this.words = new java.util.HashSet<>(foldWords(text));
        }
    }

    /** A kept text read for search: its header facts and its searchable blocks. */
    private static final class Parsed {
        final String byline, conference;
        final int number;
        /** The first heading block's text (a chapter's line, as home's subtitle), or "". */
        final String heading;
        final List<Block> blocks = new java.util.ArrayList<>();
        Parsed(JSONObject text) {
            byline = Json.str(text, "byline");
            String firstHeading = "";
            JSONObject context = text.optJSONObject("context");
            conference = context == null ? "" : Json.str(context, "conference");
            number = context == null ? 0 : context.optInt("number", 0);
            JSONArray blocks = text.optJSONArray("blocks");
            for (int i = 0; blocks != null && i < blocks.length(); i++) {
                JSONObject b = blocks.optJSONObject(i);
                String t = b == null ? "" : Json.str(b, "t");
                if ("heading".equals(t) && firstHeading.isEmpty()) firstHeading = Json.str(b, "text").trim();
                if (!"verse".equals(t) && !"para".equals(t) && !"stanza".equals(t)) continue;
                StringBuilder words = new StringBuilder();
                JSONArray lines = b.optJSONArray("lines");
                for (int l = 0; lines != null && l < lines.length(); l++) {
                    JSONObject line = lines.optJSONObject(l);
                    if (l > 0) words.append(' ');
                    if (line != null) words.append(Json.str(line, "text"));
                }
                Block block = new Block(i, "verse".equals(t) && b.has("n") && !b.isNull("n") ? String.valueOf(b.opt("n")) : "", words.toString());
                if (!block.words.isEmpty()) this.blocks.add(block);
            }
            heading = firstHeading;
        }

        Block verse(String n) {
            for (Block b : blocks) if (n.equals(b.n)) return b;
            return null;
        }
    }

    /**
     * Kept texts read for offline search, by track id, each held parsed (its folded blocks and
     * the facts its row shows) while the source's stamp for it is the same. No fixed cap: a
     * search keeps only the kept tracks it was given, so it holds what is kept and no more.
     */
    static final class TextCache {
        private static final class Entry {
            final String stamp;
            final Parsed parsed;
            Entry(String stamp, Parsed parsed) { this.stamp = stamp; this.parsed = parsed; }
        }

        private final java.util.Map<String, Entry> byId = new java.util.HashMap<>();

        /** The kept text of a track, parsed; null when none is kept or it cannot be read (never a failed search). */
        synchronized Parsed get(KeptTextSource texts, String trackId) {
            if (texts == null) return null;
            String stamp;
            try { stamp = texts.stamp(trackId); } catch (RuntimeException unknown) { stamp = null; }
            Entry held = byId.get(trackId);
            if (stamp != null && held != null && stamp.equals(held.stamp)) return held.parsed;
            JSONObject got;
            try { got = texts.text(trackId); } catch (RuntimeException unreadable) { got = null; }
            if (got == null) { byId.remove(trackId); return null; }
            // The kept file's {id, etag, text, savedAt}, or the text itself.
            JSONObject text = got.optJSONObject("text") != null && !got.has("blocks") ? got.optJSONObject("text") : got;
            Parsed p = new Parsed(text);
            if (stamp != null) byId.put(trackId, new Entry(stamp, p));
            else byId.remove(trackId);
            return p;
        }

        /** Lets go of every text but these (the kept tracks of this search). */
        synchronized void keepOnly(java.util.Set<String> trackIds) { byId.keySet().retainAll(trackIds); }

        synchronized int size() { return byId.size(); }
    }

    /** At most this many rows found by the words in kept texts, and this long spent finding them. */
    static final int OFFLINE_TEXT_HITS = 50;
    static final long OFFLINE_TEXT_BUDGET_MS = 400;

    /** A kept text track and the collection it was found in. */
    private static final class KeptTrack {
        final JSONObject collection, track;
        final String id, textKind;
        KeptTrack(JSONObject collection, JSONObject track) {
            this.collection = collection;
            this.track = track;
            this.id = track.optString("id");
            this.textKind = track.optString("textKind", "");
        }
    }

    /**
     * Search with no home (readalong spec 10.6), as one group "On this phone", {groups,
     * offline:true}: first a kept chapter the query names as a reference ("alma 32", "alma
     * 32:21": book name, chapter, optional verse, against kept titles; a verse opens at its
     * block); then by name, in kept order, the kept collections whose title holds every word and
     * the kept text items (scripture, talks, hymns, poems) of the others by title, speaker,
     * author or hymn number ("hymn 5", never 50); then, for two or more words, the kept texts of
     * collections not found by name (every word in one verse, paragraph or stanza; a phrase
     * before scattered words; one row per item, its best block; at most OFFLINE_TEXT_HITS rows
     * and OFFLINE_TEXT_BUDGET_MS on {@code clock}, past either {@code textTruncated: true}).
     * Text rows carry what home's rows carry (textKind, match, block, listId, the facts of the
     * line) so a tap opens at the block as online. Words fold as home folds them. {@code texts}
     * may be null (names only); {@code cache} holds the parsed texts between searches.
     */
    static JSONObject offline(List<JSONObject> kept, String text, KeptTextSource texts) throws JSONException {
        return offline(kept, text, texts, new TextCache(), System::currentTimeMillis);
    }

    static JSONObject offline(List<JSONObject> kept, String text, KeptTextSource texts, TextCache cache,
                              java.util.function.LongSupplier clock) throws JSONException {
        List<String> words = foldWords(text);
        java.util.function.Function<String, Parsed> read = id -> cache.get(texts, id);
        java.util.Set<String> seen = new java.util.HashSet<>(), keptIds = new java.util.HashSet<>();
        List<KeptTrack> textTracks = new java.util.ArrayList<>();
        JSONArray references = new JSONArray(), names = new JSONArray();
        for (JSONObject k : kept) {
            String cid = k.optString("contentId");
            if (!ContentId.valid(cid)) continue;
            JSONArray tracks = k.optJSONArray("tracks");
            List<KeptTrack> its = new java.util.ArrayList<>();
            boolean single = false;
            for (int i = 0; tracks != null && i < tracks.length(); i++) {
                JSONObject t = tracks.optJSONObject(i);
                if (t == null || t.optString("textKind", "").isEmpty() || !ContentId.valid(t.optString("id"))) continue;
                its.add(new KeptTrack(k, t));
                keptIds.add(t.optString("id"));
                if (cid.equals(t.optString("id"))) single = true;
            }
            // A talk, hymn or poem kept by itself is its text row, not a collection row too.
            boolean collectionMatched = false;
            if (!single && !words.isEmpty() && holdsEvery(words, foldWords(k.optString("title", "")))) {
                collectionMatched = true;
                if (seen.add(cid)) {
                    JSONObject o = new JSONObject().put("id", MediaId.container(cid)).put("contentId", cid).put("title", k.optString("title", ""))
                            .put("kind", "kept").put("browsable", true).put("playable", true);
                    if (k.has("art")) o.put("artUrl", k.optString("art"));
                    names.put(o);
                }
            }
            // A collection found by name stands for its items: its texts are not searched again.
            if (!collectionMatched) textTracks.addAll(its);
            for (KeptTrack kt : its) {
                if (seen.contains(kt.id)) continue;
                JSONObject ref = "scripture".equals(kt.textKind) ? reference(kt, words, read) : null;
                if (ref != null) { seen.add(kt.id); references.put(ref); continue; }
                // A kept book's chapters are its row by name ("alma" is the book, not 63 chapters).
                if (collectionMatched || words.isEmpty()) continue;
                Parsed p = needsText(kt) ? read.apply(kt.id) : null;
                if (!holdsEvery(words, nameWords(kt, p))) continue;
                seen.add(kt.id);
                names.put(textRow(kt, p != null ? p : read.apply(kt.id), new JSONObject().put("kind", "name"), null));
            }
        }
        JSONArray phrases = new JSONArray(), scattered = new JSONArray();
        boolean truncated = false;
        // Words in the text only for two or more words (spec 10.4).
        if (words.size() >= 2 && texts != null) {
            java.util.regex.Pattern phrase = phrasePattern(words);
            java.util.Set<String> wanted = new java.util.HashSet<>(words);
            long started = clock.getAsLong();
            for (KeptTrack kt : textTracks) {
                if (seen.contains(kt.id)) continue;
                // Enough phrases fill the answer (nothing later can rank above them); past the budget, what was found.
                if (phrases.length() >= OFFLINE_TEXT_HITS || clock.getAsLong() - started > OFFLINE_TEXT_BUDGET_MS) { truncated = true; break; }
                Parsed p = read.apply(kt.id);
                if (p == null) continue;
                Block best = null;
                boolean bestPhrase = false;
                for (Block b : p.blocks) {
                    if (!b.words.containsAll(wanted)) continue;
                    if (phrase.matcher(b.text).find()) { best = b; bestPhrase = true; break; }
                    if (best == null) best = b;
                }
                if (best == null) continue;
                seen.add(kt.id);
                JSONObject match = new JSONObject().put("kind", bestPhrase ? "phrase" : "words").put("block", best.index);
                if (!best.n.isEmpty()) match.put("verse", best.n);
                String snippet = snippetOf(best.text, words, bestPhrase);
                if (!snippet.isEmpty()) match.put("snippet", snippet);
                (bestPhrase ? phrases : scattered).put(textRow(kt, p, match, null));
            }
        }
        cache.keepOnly(keptIds);
        JSONArray hits = new JSONArray();
        int textRows = 0;
        for (JSONArray part : new JSONArray[] { references, names, phrases, scattered }) {
            boolean byWords = part == phrases || part == scattered;
            for (int i = 0; i < part.length(); i++) {
                if (byWords && textRows >= OFFLINE_TEXT_HITS) { truncated = true; break; }
                if (byWords) textRows++;
                hits.put(part.get(i));
            }
        }
        JSONArray groups = new JSONArray();
        if (hits.length() > 0) groups.put(new JSONObject().put("key", "kept").put("title", "On this phone").put("items", hits).put("more", 0));
        JSONObject body = new JSONObject().put("groups", groups).put("offline", true);
        if (truncated) body.put("textTruncated", true);
        return body;
    }

    /** Whether every query word is in {@code hay}: a number as a whole word ("hymn 5" is not 50), other words anywhere in it, as typed so far. */
    private static boolean holdsEvery(List<String> words, List<String> hay) {
        if (words.isEmpty()) return false;
        String joined = " " + String.join(" ", hay) + " ";
        for (String w : words) {
            if (DIGITS.matcher(w).matches() ? !hay.contains(w) : !joined.contains(w)) return false;
        }
        return true;
    }

    /** A talk or a poem is found by its kept text's byline (the clean speaker or author) as well as its track's artist. */
    private static boolean needsText(KeptTrack kt) {
        return "talk".equals(kt.textKind) || "poem".equals(kt.textKind);
    }

    /** What a kept text item is found by: its title, its speaker or author, a hymn's "hymn <n>". */
    private static List<String> nameWords(KeptTrack kt, Parsed p) {
        List<String> hay = new java.util.ArrayList<>(foldWords(kt.track.optString("title", "")));
        hay.addAll(foldWords(kt.track.optString("artist", "")));
        if (p != null && needsText(kt)) hay.addAll(foldWords(p.byline));
        int number = hymnNumber(kt.id);
        if (number > 0) { hay.add("hymn"); hay.add(String.valueOf(number)); }
        return hay;
    }

    static int hymnNumber(String id) {
        java.util.regex.Matcher m = HYMN_ID.matcher(id == null ? "" : id);
        if (!m.matches()) return 0;
        try { return Integer.parseInt(m.group(1)); } catch (NumberFormatException tooLong) { return 0; }
    }

    /**
     * A kept scripture chapter the query names: "book chapter" equal to its title's words, or
     * "book chapter verse" (a verse row at that verse's block, when its text is kept). Null when
     * the query names another chapter, or none.
     */
    private static JSONObject reference(KeptTrack kt, List<String> words, java.util.function.Function<String, Parsed> read) throws JSONException {
        int n = words.size();
        if (n < 2 || !DIGITS.matcher(words.get(n - 1)).matches()) return null;
        List<String> title = foldWords(kt.track.optString("title", ""));
        if (title.equals(words)) return textRow(kt, read.apply(kt.id), new JSONObject().put("kind", "reference"), null);
        if (n < 3 || !DIGITS.matcher(words.get(n - 2)).matches() || !title.equals(words.subList(0, n - 1))) return null;
        String verse = String.valueOf(Integer.parseInt(words.get(n - 1).length() > 6 ? "0" : words.get(n - 1)));
        Parsed p = read.apply(kt.id);
        Block b = p == null ? null : p.verse(verse);
        JSONObject match = new JSONObject().put("kind", "reference");
        if (b == null) return textRow(kt, p, match, null);
        match.put("verse", verse).put("block", b.index);
        // Home's text is already read (marks gone): only its spaces are made one.
        String said = b.text.replaceAll("\\s+", " ").trim();
        return textRow(kt, p, match, said.length() > VERSE_TEXT_MAX ? said.substring(0, VERSE_TEXT_MAX) : said);
    }

    /**
     * A kept text item as a search row, with the fields {@link #textFields} gives an online one:
     * kind (chapter or verse, lecture, hymn, poem), textKind, match, block, durationSec, the list
     * it plays in (the track's own, else the kept {@code text:} collection; a hymn none), and its
     * line's facts from the track and its kept text.
     */
    private static JSONObject textRow(KeptTrack kt, Parsed p, JSONObject match, String verseText) throws JSONException {
        JSONObject t = kt.track;
        String id = kt.id, textKind = kt.textKind;
        String verse = Json.str(match, "verse");
        String kind;
        switch (textKind) {
            case "scripture": kind = verse.isEmpty() ? "chapter" : "verse"; break;
            case "talk": kind = "lecture"; break;
            case "hymn": kind = "hymn"; break;
            case "poem": kind = "poem"; break;
            default: kind = "track"; break;
        }
        String title = t.optString("title", "");
        JSONObject o = new JSONObject().put("contentId", id).put("title", title.isEmpty() ? "Untitled" : title).put("kind", kind)
                .put("id", MediaId.leaf(id, null)).put("browsable", false).put("playable", true).put("textKind", textKind);
        String art = Json.first(t.optString("artUrl", ""), kt.collection.optString("art", ""));
        if (!art.isEmpty()) o.put("artUrl", art);
        long seconds = t.optLong("durationMs", 0) / 1000;
        if (seconds > 0) o.put("durationSec", seconds);
        if (!"hymn".equals(textKind)) {
            String listId = t.optString("listId", "");
            if (!listId.startsWith("text:")) listId = kt.collection.optString("contentId", "");
            if (listId.startsWith("text:") && ContentId.valid(listId)) o.put("listId", listId);
        }
        String byline = p == null ? "" : p.byline;
        switch (textKind) {
            case "scripture":
                putFact(o, "reference", title);
                putFact(o, "volumeTitle", byline);
                if (p != null) putFact(o, "heading", p.heading);
                break;
            case "talk":
                // The kept text's byline is the clean speaker; the track's artist line may be home's raw one.
                putFact(o, "speaker", Json.first(byline, t.optString("artist", "")));
                putFact(o, "conference", p == null ? "" : p.conference);
                break;
            case "hymn": {
                int number = hymnNumber(id);
                if (number <= 0 && p != null) number = p.number;
                if (number > 0) o.put("number", number);
                break;
            }
            case "poem":
                putFact(o, "author", Json.first(byline, t.optString("artist", "")));
                break;
            default:
                break;
        }
        o.put("match", match);
        if (match.has("block")) o.put("block", match.getInt("block"));
        if (verseText != null && !verseText.isEmpty()) o.put("verseText", verseText);
        return o;
    }
}
