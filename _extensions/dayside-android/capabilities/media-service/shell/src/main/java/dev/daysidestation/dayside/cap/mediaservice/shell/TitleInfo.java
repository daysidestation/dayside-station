package dev.daysidestation.dayside.cap.mediaservice.shell;

import org.json.JSONArray;
import org.json.JSONObject;

/**
 * What Now playing says about a video between its title and its bar (phone 387, the owner: about 380 px of nothing
 * under "Home Alone / 1990"). From the video's about (the same call and cache the browse page uses):
 * <ul>
 *   <li>a film: its poster beside the description, then who made it and who is in it;</li>
 *   <li>an episode: its description, then "Up next · E3 Forest Cabin Fireplace" (the context line is the block's);</li>
 *   <li>a clip: its channel and day, then its description.</li>
 * </ul>
 * Only what the about carries; nothing is padded. {@link #fit} decides what shows in the room there is. Pure.
 */
final class TitleInfo {
    enum Kind { MOVIE, EPISODE, CLIP }

    static final TitleInfo NONE = new TitleInfo(Kind.MOVIE, "", "", "", "", "");

    final Kind kind;
    /** A film's poster URL; "" for none. */
    final String poster;
    /** A clip's "Channel · Mar 3, 2021"; "" for none. */
    final String meta;
    final String description;
    /** A film's "Directed by Chris Columbus · Macaulay Culkin, Joe Pesci"; "" for none. */
    final String credits;
    /** An episode's "Up next · E3 Forest Cabin Fireplace"; "" for none. */
    final String upNext;

    private TitleInfo(Kind kind, String poster, String meta, String description, String credits, String upNext) {
        this.kind = kind;
        this.poster = poster;
        this.meta = meta;
        this.description = description;
        this.credits = credits;
        this.upNext = upNext;
    }

    /**
     * @param about     the video's about (VideoAbout), null before it lands
     * @param episode   the item is an episode (the face's)
     * @param contentId the item's content id ("youtube:…" is a clip)
     * @param upNext    the up-next row's words ({@link #upNext(int, String)}), "" for none
     */
    static TitleInfo of(JSONObject about, boolean episode, String contentId, String upNext) { return of(about, episode, contentId, upNext, ""); }

    /** {@code artwork}: the playing item's artwork, a film's poster when the about has none. */
    static TitleInfo of(JSONObject about, boolean episode, String contentId, String upNext, String artwork) {
        JSONObject a = about == null ? new JSONObject() : about;
        String desc = a.optString("summary", "").trim().replaceAll("\\s+", " ");
        String channel = a.optString("channel", "").trim();
        boolean clip = !episode && (nz(contentId).startsWith("youtube:") || "clip".equals(a.optString("kind")) || !channel.isEmpty());
        if (episode) return new TitleInfo(Kind.EPISODE, "", "", desc, "", nz(upNext));
        if (clip) return new TitleInfo(Kind.CLIP, "", join(channel, day(a.optString("uploaded", ""))), desc, "", "");
        return new TitleInfo(Kind.MOVIE, posterOf(about, artwork), "", desc, credits(a), "");
    }

    /** "Directed by A · B, C, D": the director, then up to three of the cast; either alone; "" for neither. */
    static String credits(JSONObject about) {
        String director = about.optString("director", "").trim();
        StringBuilder cast = new StringBuilder();
        JSONArray names = about.optJSONArray("cast");
        for (int i = 0; names != null && i < names.length() && i < 3; i++) {
            String n = names.optString(i, "").trim();
            if (n.isEmpty()) continue;
            if (cast.length() > 0) cast.append(", ");
            cast.append(n);
        }
        return join(director.isEmpty() ? "" : "Directed by " + director, cast.toString());
    }

    /** "Up next · E3 Forest Cabin Fireplace"; without a number "Up next · Forest Cabin Fireplace"; "" with no title. */
    static String upNext(int episode, String title) {
        String t = nz(title).trim();
        if (t.isEmpty()) return "";
        return "Up next" + ContextBlock.SEPARATOR + (episode > 0 ? "E" + episode + " " : "") + t;
    }

    /** "2021-03-03" as "Mar 3, 2021"; "" for anything else. */
    static String day(String iso) {
        String s = nz(iso).trim();
        if (!s.matches("\\d{4}-\\d{2}-\\d{2}.*")) return "";
        String[] m = { "Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec" };
        int month = Integer.parseInt(s.substring(5, 7)), d = Integer.parseInt(s.substring(8, 10));
        if (month < 1 || month > 12 || d < 1) return "";
        return m[month - 1] + " " + d + ", " + s.substring(0, 4);
    }

    /** Nothing to say: the block is gone and takes no room. A film's poster alone is something to show. */
    boolean empty() { return description.isEmpty() && meta.isEmpty() && credits.isEmpty() && upNext.isEmpty() && poster.isEmpty(); }

    /** What shows in the room there is ({@link #fit}). */
    static final class Fit {
        final boolean meta, upNext, credits;
        /** The poster's height (2:3, its width two thirds of it); 0: none. */
        final int posterPx;
        /** The description's lines; 0: none (it shows two or more, or not at all). */
        final int lines;

        Fit(boolean meta, boolean upNext, boolean credits, int posterPx, int lines) {
            this.meta = meta;
            this.upNext = upNext;
            this.credits = credits;
            this.posterPx = posterPx;
            this.lines = lines;
        }

        boolean poster() { return posterPx > 0; }

        /** Anything at all: else the block is GONE. */
        boolean any() { return meta || upNext || credits || posterPx > 0 || lines > 0; }
    }

    /** The description never runs past this many lines; a tap opens the item's page for the rest. */
    static final int MAX_LINES = 8;
    /** A film's poster shows whenever the block has this many description lines of height (phone 387: required). */
    static final int POSTER_MIN_LINES = 3;
    static final Fit NOTHING = new Fit(false, false, false, 0, 0);

    /**
     * What fits {@code availablePx} (the room between the title block and the status slot, measured): the one-line
     * rows first ({@code rowPx} each: a clip's meta, a film's credits; {@code upNextPx}, a 48 dp target: an episode's
     * up next), then the description's lines in what is left, every line that fits (two at least, else none; at most
     * {@link #MAX_LINES}). A film's poster is required, not optional (phone 387, the owner: "Home Alone was missing
     * the poster too"): whenever the room is {@link #POSTER_MIN_LINES} lines tall it stands beside the description and
     * credits, the block's full height, and the words wrap beside it.
     */
    static Fit fit(TitleInfo i, int availablePx, int rowPx, int upNextPx, int lineHeightPx) {
        if (i == null || i.empty() || availablePx <= 0) return NOTHING;
        int room = availablePx;
        boolean meta = !i.meta.isEmpty() && room >= rowPx;
        if (meta) room -= rowPx;
        boolean up = !i.upNext.isEmpty() && room >= upNextPx;
        if (up) room -= upNextPx;
        int middle = room;
        boolean credits = !i.credits.isEmpty() && room >= rowPx;
        if (credits) room -= rowPx;
        int lines = i.description.isEmpty() || lineHeightPx <= 0 ? 0 : Math.min(MAX_LINES, room / lineHeightPx);
        if (lines < 2) lines = 0;
        int poster = 0;
        if (i.kind == Kind.MOVIE && !i.poster.isEmpty() && lineHeightPx > 0 && middle >= POSTER_MIN_LINES * lineHeightPx) {
            poster = Math.min(middle, MAX_LINES * lineHeightPx + rowPx);
        }
        return new Fit(meta, up, credits, poster, lines);
    }

    /** A film's poster: the about's, else the playing item's own artwork (the queue's thumbnail is the poster). */
    static String posterOf(JSONObject about, String artwork) {
        String a = about == null ? "" : about.optString("art", "").trim();
        return a.isEmpty() ? nz(artwork).trim() : a;
    }

    private static String join(String a, String b) {
        if (a.isEmpty()) return b;
        return b.isEmpty() ? a : a + ContextBlock.SEPARATOR + b;
    }

    private static String nz(String s) { return s == null ? "" : s; }
}
