package dev.daysidestation.dayside.cap.mediaservice.shell;

import dev.daysidestation.dayside.shellkit.Lexicon;
import dev.daysidestation.dayside.shellkit.MediaFacts;
import dev.daysidestation.dayside.shellkit.ShowContext;
import dev.daysidestation.dayside.shellkit.SeriesLine;

/**
 * Now playing's context block for an episode, the same on this phone and on a screen it controls
 * (the frame of 2026-12-11): the course (muted) over the title, then "Episode 10 of 31 · Talking With
 * Kids". The course line opens the show's page and the season after the place opens the season's,
 * each only when the item names that level's id (a line that could open nothing is plain text).
 * There are no chips under it: they repeated the two lines above them. Pure.
 */
final class ContextBlock {
    /** The course or show over the title; "" for none. */
    final String course;
    /** "Episode 10 of 31", or "" when the item has no series block. */
    final String place;
    /** What follows the place: the season as the series line names it, else the season's own title; "" for none. */
    final String detail;
    /** The course line opens the show's page: the item names the show's id and there is a course to tap. */
    final boolean courseOpens;
    /** The season words open the season's page: the item names the season's id and there are words to tap. */
    final boolean seasonOpens;

    /** The season as the context line says it, every time there is one ("Season 1", "Talking With Kids"); "" for none. */
    final String season;
    /** The season's number when it is named only by it (the short form "S1 E2 of 11"); -1 otherwise. */
    final int seasonNumber;
    /** The episode's number and its season's count (0: not known). */
    final int episodeNumber, episodes;
    /** Home says the item is a show's episode: only those have the short form. */
    private final boolean ofShow;

    private ContextBlock(String course, String place, String detail, boolean courseOpens, boolean seasonOpens,
                         String season, int seasonNumber, int episodeNumber, int episodes, boolean ofShow) {
        this.course = course;
        this.place = place;
        this.detail = detail;
        this.courseOpens = courseOpens;
        this.seasonOpens = seasonOpens;
        this.season = season;
        this.seasonNumber = seasonNumber;
        this.episodeNumber = episodeNumber;
        this.episodes = episodes;
        this.ofShow = ofShow;
    }

    /**
     * @param series the item's series block (null for none)
     * @param ctx    the item's show and season ids and titles
     * @param by     the item's by-line, the course when nothing else names it
     * @param media  what home said the item is: its unit names the place ("Lesson 10 of 31")
     */
    static ContextBlock of(SeriesLine series, ShowContext ctx, String by, MediaFacts media) {
        Lexicon.Words words = media.words();
        ShowContext c = ctx == null ? ShowContext.NONE : ctx;
        String seriesTitle = series == null ? "" : series.title;
        String course = first(seriesTitle, c.showTitle, by);
        String place = series == null ? "" : series.place(words);
        String detail = first(series == null ? "" : series.season(), c.hasSeason() ? c.seasonTitle : "");
        // The line's season (owner, phone 381): "Season 1" too, a show's only season, after the show.
        String season = first(series == null ? "" : series.seasonAlways(), c.hasSeason() ? c.seasonTitle : "");
        if (season.equalsIgnoreCase(course)) season = "";
        int number = series != null && !series.seasonAlways().isEmpty() ? series.numberedSeason() : SeriesLine.numberOf(season);
        return new ContextBlock(course, place, detail, c.hasShow() && !course.isEmpty(), c.hasSeason() && !(detail.isEmpty() && season.isEmpty()),
                season, number, series == null ? 0 : series.episode(), series == null ? 0 : series.episodes(), "show".equals(words.kind));
    }

    /** Whether this item is an episode: it has a place, or a level to open. */
    boolean episode() { return !place.isEmpty() || courseOpens || seasonOpens; }

    /** The episode line: "Episode 10 of 31 · Talking With Kids", the place alone, or the season alone. */
    String episodeLine() {
        if (place.isEmpty()) return detail;
        return detail.isEmpty() ? place : place + SEPARATOR + detail;
    }

    /**
     * The context line over the title, its long form (owner, phone 381): the show first, then the season and the
     * episode, every time there is a parent or a grandparent: "Ambient · Season 1 · Episode 2 of 11". Before 381 the
     * show was left out when a season was named ("Season 1 · Episode 2 of 11").
     */
    String contextLine() { return join(course, season, place); }

    /** The short form, the season said by its number with the episode: "Ambient · S1 E2 of 11"; null when it has none:
     * an item that is no show's episode, and a season with a name of its own, which "S5" would drop. */
    String compactLine() {
        if (seasonNumber < 1 || episodeNumber < 1 || !ofShow) return null;
        if (!season.isEmpty() && !season.equalsIgnoreCase("Season " + seasonNumber)) return null;
        return join(course, "S" + seasonNumber + " E" + episodeNumber + (episodes >= episodeNumber ? " of " + episodes : ""), "");
    }

    /** How wide a line is drawn, in px (the line's paint; a character count in a test). */
    interface Measure { float width(String text); }

    /**
     * The context line for a line {@code width} wide, {@code suffix} (the mark) after it: the short form when it fits
     * whole; otherwise the long form, the show's name ellipsized so the season and the episode stay whole.
     */
    String contextLine(Measure m, float width, String suffix) {
        String end = suffix == null ? "" : suffix;
        String compact = compactLine();
        if (compact != null && m.width(compact + end) <= width) return compact;
        String full = contextLine();
        if (m.width(full + end) <= width || course.isEmpty()) return full;
        String tail = SEPARATOR + join(season, place, "");
        if (tail.equals(SEPARATOR)) return full;
        // The longest start of the show's name that fits with "…" and the whole tail; at least one character.
        int keep = course.length();
        while (keep > 1 && m.width(course.substring(0, keep).trim() + ELLIPSIS + tail + end) > width) keep--;
        return course.substring(0, keep).trim() + ELLIPSIS + tail;
    }

    static final String ELLIPSIS = "\u2026";

    /**
     * Where a tap on the context line goes: the current season when the item names it, else the show (phone 386:
     * it went to the show, which for a one-season show was a page listing one season; OneSeason titles that season
     * by the show).
     */
    Opens contextTap() {
        if (seasonOpens && !(season.isEmpty() && detail.isEmpty())) return Opens.SEASON;
        if (!course.isEmpty() && courseOpens) return Opens.SHOW;
        return Opens.NONE;
    }

    /** The name of the page {@link #contextTap} opens (the season's, else the show's); "" for none. */
    String opensName() {
        switch (contextTap()) {
            case SEASON: return first(season, detail);
            case SHOW: return course;
            default: return "";
        }
    }

    private static String join(String a, String b, String c) {
        StringBuilder out = new StringBuilder();
        for (String w : new String[] { a, b, c }) {
            if (w == null || w.isEmpty()) continue;
            if (out.length() > 0) out.append(SEPARATOR);
            out.append(w);
        }
        return out.toString();
    }

    /** Between the place and the season. */
    static final String SEPARATOR = " · ";

    /** The two lines of an episode's block that may open a page. */
    enum Line { COURSE, EPISODE }

    /** Where a tap on a line goes: the show's page, the season's page, or nowhere. */
    enum Opens { SHOW, SEASON, NONE }

    /** Where a tap on {@code line} goes. The one rule for the mark and the handler alike. */
    Opens tap(Line line) {
        if (line == Line.COURSE) return courseOpens ? Opens.SHOW : Opens.NONE;
        return seasonOpens ? Opens.SEASON : Opens.NONE;
    }

    /** Whether {@code line} shows " ›": exactly when a tap on it opens a page (no mark on a line that opens nothing). */
    boolean marked(Line line) { return tap(line) != Opens.NONE; }

    /** The mark after a line that opens a page. */
    static final String MARK = " \u203a";

    /**
     * {@code words} without a trailing mark: a line left from an item that opened a page, shown while the next
     * one starts (when no block decides its taps), must not promise a page it cannot open.
     */
    static String unmarked(CharSequence words) {
        String w = words == null ? "" : words.toString();
        return w.endsWith(MARK) ? w.substring(0, w.length() - MARK.length()) : w;
    }

    private static String first(String... words) {
        for (String w : words) if (w != null && !w.trim().isEmpty()) return w.trim();
        return "";
    }
}
