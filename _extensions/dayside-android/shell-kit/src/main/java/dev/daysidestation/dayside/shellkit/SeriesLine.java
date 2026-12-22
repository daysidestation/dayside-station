package dev.daysidestation.dayside.shellkit;

import org.json.JSONObject;

import java.util.Locale;
import java.util.regex.Pattern;

/**
 * Where an episode sits in its series, in words: "Episode 2 of 31 · Talking With Kids" (spec S6).
 * Every surface that shows the playing item says it the same way: Now playing, fullscreen and
 * picture-in-picture, the episode's page, and the media session (notification, lock screen, car).
 *
 * <p>Made from the payload's series block ({title?, season?: {number, title?, of?}, episode:
 * {number, of?}}). The count shows when home sent it. The season is said by its own name when it
 * has one (a course inside a show of courses), by its number when it is not the first or the show
 * has several, and not at all for a show's only first season. Pure.
 */
public final class SeriesLine {
    /** The media item extra that carries the block, as JSON text. */
    public static final String EXTRA = "series";
    private static final String DOT = " · ";
    /** A season named only by its number ("Season 2"): said as the number rule says, never as a name. */
    private static final Pattern NUMBERED = Pattern.compile("(?i)season\\s*\\d+");

    /** The series' name ("" when home gave none): a by line. */
    public final String title;
    private final String seasonTitle;
    private final int season, seasons, episode, episodes;
    private final boolean hasSeason;
    private final JSONObject block;

    private SeriesLine(JSONObject block, String title, boolean hasSeason, int season, String seasonTitle, int seasons,
                       int episode, int episodes) {
        this.block = block;
        this.title = title;
        this.hasSeason = hasSeason;
        this.season = season;
        this.seasonTitle = seasonTitle;
        this.seasons = seasons;
        this.episode = episode;
        this.episodes = episodes;
    }

    /** The block's line, or null when it names no episode number. */
    public static SeriesLine parse(JSONObject block) {
        if (block == null) return null;
        JSONObject ep = block.optJSONObject("episode");
        int episode = ep == null ? 0 : ep.optInt("number", 0);
        if (episode < 1) return null;
        int episodes = ep.optInt("of", 0);
        JSONObject s = block.optJSONObject("season");
        boolean hasSeason = s != null && s.has("number") && s.optInt("number", -1) >= 0;
        return new SeriesLine(block, block.optString("title", "").trim(), hasSeason, hasSeason ? s.optInt("number") : -1,
                s == null ? "" : s.optString("title", "").trim(), s == null ? 0 : s.optInt("of", 0),
                episode, episodes >= episode ? episodes : 0);
    }

    /** The line of a block carried as text (a media item's extra); null for none or a broken one. */
    public static SeriesLine parse(String json) {
        if (json == null || json.isEmpty()) return null;
        try { return parse(new JSONObject(json)); } catch (org.json.JSONException broken) { return null; }
    }

    /** The block as text, for a media item's extra. */
    public String json() { return block.toString(); }

    /** "Lesson 2 of 31 · Talking With Kids", "Episode 12 of 36 · Season 2", "Episode 3", in the item's own words. */
    public String line(Lexicon.Words words) {
        String place = place(words);
        String s = seasonWords();
        return s.isEmpty() ? place : place + DOT + s;
    }

    /** The place alone, by the item's unit: "Episode 2 of 31", "Lesson 2 of 31". Never {@link Lexicon.Words#place}, which says "S1 E2" for a show. */
    public String place(Lexicon.Words words) { return words.ordinal(episode, episodes); }

    /** The episode's number in its season (the queue row's number badge); 0 when not known. */
    public int episode() { return episode; }

    /** The episode count in its season; 0 when not known. */
    public int episodes() { return episodes; }

    /** How many seasons the show has (Specials left out); 0 when not known. */
    public int seasons() { return seasons; }

    /**
     * The season as Now playing's context line says it, every time there is one: its own name ("Talking With
     * Kids"), "Specials", or "Season 1" (even a show's only season); "" when the block names none.
     */
    public String seasonAlways() {
        if (!hasSeason) return "";
        if (!seasonTitle.isEmpty() && !NUMBERED.matcher(seasonTitle).matches() && !seasonTitle.equalsIgnoreCase(title)) return seasonTitle;
        return season == 0 ? "Specials" : "Season " + season;
    }

    /** The season's number when the season is named only by it ("Season 1", or no name); -1 for a named season or none. */
    public int numberedSeason() {
        if (!hasSeason || season < 1) return -1;
        boolean named = !seasonTitle.isEmpty() && !NUMBERED.matcher(seasonTitle).matches() && !seasonTitle.equalsIgnoreCase(title);
        return named ? -1 : season;
    }

    /** A season title that is only its number ("Season 3"): 3; -1 for anything else. */
    public static int numberOf(String seasonTitle) {
        if (seasonTitle == null || !NUMBERED.matcher(seasonTitle.trim()).matches()) return -1;
        try { return Integer.parseInt(seasonTitle.replaceAll("\\D", "")); } catch (NumberFormatException none) { return -1; }
    }

    /** The season as the line says it ("Talking With Kids", "Season 2"), or "" when the line names none. */
    public String season() { return seasonWords(); }

    /** The line, then the series' name ({@code by}) unless the line already ends with it. */
    public String withBy(String by, Lexicon.Words words) {
        String line = line(words);
        String b = by == null ? "" : by.trim();
        if (b.isEmpty() || line.toLowerCase(Locale.ROOT).endsWith(b.toLowerCase(Locale.ROOT))) return line;
        return line + DOT + b;
    }

    private String seasonWords() {
        if (!hasSeason) return "";
        boolean named = !seasonTitle.isEmpty() && !NUMBERED.matcher(seasonTitle).matches()
                && !seasonTitle.equalsIgnoreCase(title);
        if (named) return seasonTitle;
        if (season == 0) return "Specials";
        return season > 1 || seasons > 1 ? "Season " + season : "";
    }
}
