package dev.daysidestation.dayside.cap.mediaservice.shell;

import dev.daysidestation.dayside.shellkit.PlayButton;

import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.List;

import dev.daysidestation.dayside.shellkit.ThemeColors;

/**
 * Now playing's frame (2026-12-11), one place for its measures so the activity and its test read the same
 * numbers: the type scale, the page margin, the gaps, the touch targets, and the order of the rows for a
 * course or a video, here and on a screen. Calm by subtraction: no chips repeating the names, no axis
 * labels, no segmented switch, no coloured panels beside the art. Pure.
 */
final class NowPlayingFrame {
    /** A film line's year: the item's own, else its about's (kept across a redraw: full screen and back). */
    static int filmYear(int itemYear, int aboutYear) { return itemYear > 0 ? itemYear : Math.max(0, aboutYear); }

    private NowPlayingFrame() { }

    // ── the type scale (sp): nothing on Now playing's player face uses another size ──

    /** The title: the one primary text, bold. */
    static final int TITLE_SP = 22;
    /** The course, the episode line, the target's name, a sleeve's artist and album. */
    static final int SECONDARY_SP = 15;
    /** The status line, the target's state, the speed mismatch line: muted. */
    static final int META_SP = 13;
    /** Elapsed and time left, with tabular figures. */
    static final int TIMES_SP = 15;
    /** The bottom row's labels and the D-pad toggle: sentence case, never all caps. */
    static final int LABEL_SP = 12;
    /** An episode's context line over its title ("How to Talk to Kids · Episode 2 of 31 ›"), muted (phone 370). */
    static final int CONTEXT_SP = 14;
    /** An episode's section ("THE GOAL OF SEXUAL INTEGRATION"): caps in the accent, only when the title has one. */
    static final int SECTION_SP = 12;
    /** An episode's title runs to two lines at most (its section no longer repeats in it). */
    static final int EPISODE_TITLE_LINES = 2;
    /** Every title on Now playing: two lines at most with an ellipsis, never a marquee (phone 371). */
    static final int TITLE_LINES = 2;

    /**
     * The title's box in lines (2026-12-12, phone 397: an album's titles of one and two lines moved the context
     * line 26 dp at six track changes). Audio's title always takes its two lines, the words at the top of them,
     * so a track change never moves a row; a video's (left-aligned, with its leftover) takes what it says.
     */
    static int titleBoxLines(boolean audio) { return audio ? TITLE_LINES : 0; }

    /** The title's height for words of {@code textLines} lines: its box, or the words (at most TITLE_LINES) when taller. */
    static int titlePx(int textLines, int linePx, boolean audio) {
        return Math.max(Math.min(Math.max(1, textLines), TITLE_LINES), titleBoxLines(audio)) * linePx;
    }
    /** Music's artist under its title (phone 371). */
    static final int ARTIST_SP = 16;

    /** The type scale, smallest first. */
    static List<Integer> typeScale() {
        List<Integer> s = new ArrayList<>();
        for (int sp : new int[] { LABEL_SP, META_SP, CONTEXT_SP, SECONDARY_SP, ARTIST_SP, TIMES_SP, TITLE_SP, SECTION_SP }) if (!s.contains(sp)) s.add(sp);
        Collections.sort(s);
        return s;
    }

    // ── space (dp), on the 4 dp grid ──

    /** The one horizontal margin, for every row. */
    static final int MARGIN_DP = 20;
    /** Between rows of one group (the media and the context block; the bar and the transport). */
    static final int GAP_IN_GROUP_DP = 16;
    /** Between groups (what it is, then its state and the controls; the transport, then the settings row). */
    static final int GAP_BETWEEN_GROUPS_DP = 24;
    /** The status line to the bar it describes (and the D-pad). */
    static final int GAP_STATUS_DP = 8;
    /** An episode's context line under the media. */
    static final int GAP_UNDER_MEDIA_DP = 12;

    /** Stacked audio already reserves the status slot above the bar. */
    static int seekMarginDp(boolean stackedAudio, boolean overlay, int overlayMargin) {
        return stackedAudio ? 0 : overlay ? overlayMargin : GAP_STATUS_DP;
    }

    // ── touch targets (dp) ──

    /** Every tappable element, the course and season lines included. */
    static final int TARGET_DP = 48;
    /** Previous, next, back 10 and forward 10. */
    static final int TRANSPORT_DP = 56;
    /** Play / pause: the one primary action, the largest target on the screen. */
    static final int PLAY_DP = 84;
    /** At least this between two targets side by side. */
    static final int TARGET_GAP_DP = 8;

    // ── the art ──

    /** A screen's art: full bleed, its own shape, no taller than this (cropped to it). */
    static final int REMOTE_ART_MAX_DP = 200;

    // ── the header: a flat row, the view switcher on the left, the D-pad toggle and More on the right ──

    /**
     * The header's controls, start to end (2026-12-11, the view and the session apart): the VIEW switcher (which
     * device's session this phone shows: a chip, "This phone ▾" or "Office ▾"), a screen's D-pad toggle, then More
     * (⋮). No close button (the swipe down and Back close the player), no search icon (search is More's), and no
     * state word beside the name (the play button shows it).
     */
    static List<String> header(boolean pad) {
        List<String> h = new ArrayList<>();
        h.add("view");
        if (pad) h.add("pad-toggle");
        h.add("more");
        return h;
    }

    /** The view switcher's and the WHERE chip's words: "This phone", or a screen's short name ("Office"). */
    static String chipName(String id, String name, String shortName) {
        if (id == null || id.isEmpty() || PlayButton.PHONE.equals(id)) return PlayButton.PHONE_NAME;
        return PlayButton.shortName(name, shortName);
    }

    /** What TalkBack reads for the view switcher: "Showing Office Screen. Change what this shows". */
    static String viewSpoken(String id, String name) {
        boolean phone = id == null || id.isEmpty() || PlayButton.PHONE.equals(id);
        return "Showing " + (phone ? "this phone" : name) + ". Change what this shows";
    }

    /** What TalkBack reads for the WHERE chip: "Playing in office. Move to another device" (PlaceLabel). */
    static String whereSpoken(String id, String name, String shortName, String preposition) {
        boolean phone = id == null || id.isEmpty() || PlayButton.PHONE.equals(id);
        return "Playing " + (phone ? "on this phone" : dev.daysidestation.dayside.shellkit.PlaceLabel.inSentence(name, shortName, preposition))
                + ". Move to another device";
    }

    /** Whether a screen's current item ({@code contentId}) is one an asked pull named (comma-joined ids). */
    static boolean pullMatches(String ids, String contentId) {
        if (ids == null || contentId == null || contentId.isEmpty()) return false;
        for (String id : ids.split(",")) if (contentId.equals(id.trim())) return true;
        return false;
    }

    /** The view switcher's picker heading: a pick there only changes what this phone shows. */
    static final String VIEW_HEADING = "Show what's playing on";
    /** The WHERE chip's picker heading: a pick there moves the session. */
    static final String MOVE_HEADING = "Move to\u2026";

    /** The header's D-pad toggle, an icon (phone 371): the face it switches to, the D-pad or the player's play mark. */
    static int padToggle(boolean padShown) { return padShown ? R.drawable.dayside_np_dpad : R.drawable.dayside_np_dpad_outline; }

    /** The toggle's spoken state: one control, on or off (never "Show the player"). */
    static String padToggleSaid(boolean padShown) { return padShown ? "Remote, on" : "Remote, off"; }

    /** Vol − and Vol + on the page: only with the D-pad up (the hardware keys set the volume in Player). */
    static boolean volumeButtons(boolean targetHasVolume, boolean padShown) { return targetHasVolume && padShown; }

    // ── the bottom row ──

    /**
     * Video's icon row (the chip row is gone): Queue, the speed as its glyph, Quality when it can change, Move. The
     * same bare 48 dp slots as audio's row (audioSlots).
     */
    static List<String> videoSlots(boolean speed, boolean quality) {
        List<String> r = new ArrayList<>();
        r.add("queue");
        if (speed) r.add("speed");
        if (quality) r.add("quality");
        r.add("move");
        return r;
    }

    /** What ⋮ is asked about the device shown and what it plays (moreRows). */
    static final class More {
        /** The view is a screen (or speaker), not this phone. */
        boolean screen;
        /** That screen has power and volume controls. */
        boolean power, volume;
        /** That screen shows a picture whose fit (fit, zoom, fill) can be changed from here. */
        boolean picture;
        /** Quality can be chosen here and the bottom row does not already offer it (one place per action). */
        boolean quality;
        /** The item has captions to choose. */
        boolean captions;
        /** Something is loaded; it is an episode (plays in order); music's icon row holds shuffle and repeat; it has lyrics. */
        boolean session, episode, iconRow, lyrics;
        /** Music whose icon row gave Repeat's slot to Text (a hymn): Repeat is a ⋮ row. */
        boolean repeatInMore;
        /** The item leads somewhere (Relations.goTo): its containers and the people who are not its makers. */
        boolean goTo;
        /** The queue can be cleared. */
        boolean clearable;
    }

    /**
     * ⋮: every action for the device shown, in the owner's order (phone 381, header vs ⋮): Stop and go home (screens
     * only), power, volume, quality (when choosable), captions (when there are any), search; then what it plays (shuffle
     * and repeat, never for a course or a show and not for music, whose icon row has them; lyrics when that row is full; where it leads, "go-to"),
     * this phone's own rows ("phone": sleep timer, text size, progress bar, keep, crossfade), and Clear queue last. Never a
     * way to show another device (the header's) or Move (the bottom row's).
     */
    static List<String> moreRows(More m) {
        List<String> r = new ArrayList<>();
        if (m.screen) {
            r.add("stop-home");
            if (m.power) r.add("power");
            if (m.volume) { r.add("volume-down"); r.add("volume-up"); }
            if (m.picture) r.add("picture");
        }
        if (m.quality) r.add("quality");
        if (m.captions) r.add("captions");
        r.add("search");
        if (m.session && !m.episode && !m.iconRow) { r.add("shuffle"); r.add("repeat"); }
        if (m.session && m.iconRow && m.repeatInMore) r.add("repeat");
        // Music's lyrics (phone 374): the icon row's four are Queue · Shuffle · Repeat · Move, so lyrics are a ⋮ row.
        if (m.session && m.iconRow && m.lyrics) r.add("lyrics");
        if (m.session && m.goTo) r.add("go-to");
        if (!m.screen) r.add("phone");
        if (m.session && m.clearable) r.add("clear-queue");
        return r;
    }

    /** The picture fits a screen can be set to, in the order the ⋮ row cycles them (home's `fit` setting). */
    static final String[] FITS = { "fit", "zoom", "fill" };

    /** The fit after {@code now} (null or unknown: the screen's own, so the first change goes to zoom). */
    static String nextFit(String now) {
        for (int i = 0; i < FITS.length; i++) if (FITS[i].equals(now)) return FITS[(i + 1) % FITS.length];
        return FITS[1];
    }

    /** A fit in words, for ⋮'s Picture row: Fit (whole picture), Zoom (fills, edges cropped), Fill (stretched). */
    static String fitWord(String fit) {
        if ("zoom".equals(fit)) return "Zoom";
        if ("fill".equals(fit)) return "Fill";
        return "Fit";
    }

    /** ⋮'s Stop row on a screen: "Stop and go home on Office". */
    static String stopHomeRow(String shortName) { return "Stop and go home on " + shortName; }

    /** The input both Stop-and-go-home and the D-pad's Home send a screen: it unwinds to the root and closes the player. */
    static final String HOME_INPUT = "home";

    static String stopAction(boolean speaker) { return speaker ? "stop" : HOME_INPUT; }

    /** The paused stop pill's words (a screen's player view). */
    static final String STOP_HOME = "Stop and go home";

    /**
     * The paused stop pill on a screen's player view, as a View visibility: VISIBLE while paused; INVISIBLE in its
     * reserved slot otherwise (no shift when it comes and goes); GONE where there is no slot (this phone, nothing
     * loaded).
     */
    static int stopHomeVisibility(boolean screenPlayer, boolean paused) {
        final int visible = 0, invisible = 4, gone = 8;
        if (!screenPlayer) return gone;
        return paused ? visible : invisible;
    }

    // ── the kinds of item ──

    /**
     * What Now playing shows, for its context block: a film (a video that is not an episode), an episode of a
     * course or a show, a music track, a talk or a book (long spoken word).
     */
    enum Face { MOVIE, EPISODE, MUSIC, SPOKEN }

    /** The face of an item: an episode before anything else, then a video, then long spoken word, else music. */
    static Face face(boolean video, boolean episode, boolean longForm) {
        if (episode) return Face.EPISODE;
        if (video) return Face.MOVIE;
        return longForm ? Face.SPOKEN : Face.MUSIC;
    }

    /**
     * "1990 · PG": a film's one line under its title, its year and its rating. Never its length: the times under the
     * bar say that. Either half alone; "" for neither.
     */
    static String movieLine(int year, String rating) {
        String r = rating == null ? "" : rating.trim();
        String y = year > 0 ? String.valueOf(year) : "";
        if (y.isEmpty()) return r;
        return r.isEmpty() ? y : y + ContextBlock.SEPARATOR + r;
    }

    /** A poster's description: these lines reserved under its block from the first frame (Presentation.POSTER). */
    static final int POSTER_DESCRIPTION_LINES = 3;

    /** The size of the lines under the title: a film's year and length are meta (13 sp); the rest secondary (15 sp). */
    static int detailSp(Face f) { return f == Face.MOVIE ? META_SP : SECONDARY_SP; }

    // ── the media: full bleed ──

    /**
     * The media's box in px, {@code {width, height}}: the window's full width (no side margin), the media's own
     * shape ({@code ratio} is height over width), no taller than {@code avail} or {@code cap} (0: none). Short of
     * height the box stays full width and the media is cropped to it, never letterboxed or narrowed: a drawn
     * picture (a cover, a still, a poster) by its centre crop, a live video by its surface laid larger than the
     * box ({@link FrameTrim#cover}). Phone 366 narrowed a live video instead, leaving 12 dp of page each side.
     */
    /**
     * The height the media may take in one column: what the player has less what the deck's rows need (phone 389: a
     * 4:3 cartoon took 270 dp, the deck ran 8 dp past the window, and the bottom row's icons were cut off). The media
     * gives way (mediaBox crops it), never the controls; never under {@code minPx}. {@code avail} 0: no bound.
     */
    static int mediaRoom(int avail, int deckNeed, int minPx) {
        if (avail <= 0) return avail;
        return Math.max(minPx, avail - Math.max(0, deckNeed));
    }

    static int[] mediaBox(int width, int avail, float ratio, int cap) {
        int maxH = avail <= 0 ? Integer.MAX_VALUE : avail;
        if (cap > 0) maxH = Math.min(maxH, cap);
        int full = Math.round(width * ratio);
        return new int[] { width, Math.min(full, maxH) };
    }

    /** The fullscreen button on the video's bottom-end corner: 48 dp, 8 dp in, on a dark disc that reads on any frame. */
    static final int FULLSCREEN_DP = 48;
    static final int FULLSCREEN_INSET_DP = 8;
    /** Black at 45 %. */
    static final int FULLSCREEN_BACKING = 0x73000000;

    // ── colour ──

    /** The most the art may tint the page and the status bar (dark theme); a light page takes less. */
    static final double TINT_MAX = 0.12;
    static final double TINT_LIGHT = 0.08;

    /**
     * The page (and the status bar): the base background with at most {@link #TINT_MAX} of the cover's colour.
     * Only the page: no control, and nothing that can be pressed, takes a colour from the art.
     */
    static int pageColor(int base, int cover, boolean dark) {
        if (cover == dev.daysidestation.dayside.shellkit.CoverColor.NONE) return base;
        return ThemeColors.mix(base, cover | 0xff000000, dark ? TINT_MAX : TINT_LIGHT);
    }

    /** The play disc: always the app's accent (never the cover's), so it reads the same on every item. */
    static int disc(ThemeColors app) { return app.primary; }

    /** The glyph on the disc: the ink that reads on the accent. */
    static int discInk(ThemeColors app) { return app.onPrimary; }

    // ── the transport ──

    /**
     * Next with nothing after it in the queue (no next item, no next chapter) is hidden, never greyed; its place
     * is kept (INVISIBLE) so play stays put. Previous is always there: it restarts the item.
     */
    static boolean nextShown(boolean somethingNext) { return true; }

    /** Next is dimmed (disabled) when nothing follows: the transport stays symmetric, never a hole (phone 371). */
    static boolean nextEnabled(boolean somethingNext) { return somethingNext; }

    /** Music's stack (phone 372): 16 dp from the cover to the context line, 20 dp from the artist to the bar. */
    static final int MUSIC_UNDER_COVER_DP = 16, MUSIC_OVER_BAR_DP = 20;
    /** Between music's lines: context, 4, work, 2, title, 4, artist. */
    static final int MUSIC_GAP_WORK_DP = 4, MUSIC_GAP_TITLE_DP = 2, MUSIC_GAP_ARTIST_DP = 4;

    // ── one audio layout (phone 374): the kind picks the slots and the words, never the geometry ──

    /** The kinds of audio Now playing knows: each must be mapped in AudioLayoutTest's table. */
    enum AudioKind { MUSIC, POEMS, BOOK, TALKS, SCRIPTURE, EPISODE }

    /** The kind from the face and home's kind ({@code Lexicon.Words.kind}): an episode by its block, a poem, scripture or a talk by home's kind, the rest by the face. */
    static AudioKind audioKind(Face face, String kind) {
        if (face == Face.EPISODE) return AudioKind.EPISODE;
        switch (kind) {
            case "poems": return AudioKind.POEMS;
            case "scripture": return AudioKind.SCRIPTURE;
            case "talks": return AudioKind.TALKS;
            default: break;
        }
        return face == Face.MUSIC ? AudioKind.MUSIC : AudioKind.BOOK;
    }

    /** The audio rows, the same for every kind. */
    static List<String> audioRows(AudioKind k) {
        return Arrays.asList("header", "media", "context", "section", "title", "person", "status", "bar", "times", "transport", "icon-row");
    }

    /** Every audio kind's stack is centred. */
    static boolean audioCentred(AudioKind k) { return true; }

    /** Every audio kind has the waveform bar (flat when home has no peaks for it). */
    static boolean audioWaveform(AudioKind k) { return true; }

    /** ±skips beside prev and next for spoken word; music has prev and next only. */
    static boolean audioJumps(AudioKind k) { return k != AudioKind.MUSIC; }

    /**
     * The icon row: Move always, at most four. Music: Queue · Shuffle · Repeat · Move (lyrics in ⋮). Spoken word:
     * Queue · Speed · Text (a text item) · Move.
     */
    static List<String> audioSlots(AudioKind k, boolean textItem) {
        // A hymn (music with words from home): its words are the point of it, so Text takes Repeat's slot (Repeat goes to ⋮).
        if (k == AudioKind.MUSIC) return textItem ? Arrays.asList("queue", "shuffle", "text", "move") : Arrays.asList("queue", "shuffle", "repeat", "move");
        return textItem ? Arrays.asList("queue", "speed", "text", "move") : Arrays.asList("queue", "speed", "move");
    }

    /** The audio deck's height: the cover gap, the block, the status slot (the bar gap) and the controls, each once. */
    static int audioDeckPx(int blockPx, int controlsPx, float density) {
        return Math.round((MUSIC_UNDER_COVER_DP + MUSIC_OVER_BAR_DP) * density) + blockPx + controlsPx;
    }

    /** The icon row's speed: the rate as its glyph, at an icon's size. */
    static final int SPEED_GLYPH_SP = 16;

    /** Music's reserved text height: one line each of context, work and artist, two of title, and the gaps. */
    static int musicStackPx(int contextPx, int workPx, int titleLinePx, int artistPx, float density) {
        return contextPx + workPx + 2 * titleLinePx + artistPx
                + Math.round((MUSIC_GAP_WORK_DP + MUSIC_GAP_TITLE_DP + MUSIC_GAP_ARTIST_DP) * density);
    }

    /** Home's place for a track in its album, never another kind's: a film's is its year and length, a clip's a date. */
    static String musicPlace(dev.daysidestation.dayside.shellkit.Lexicon.Words words) { return "music".equals(words.kind) ? words.place : ""; }

    /** Music's context line (phone 371): "Album · Track 3 of 12", home's own place for the track; the album alone when it gave none. */
    static String musicContext(String album, String place) {
        String a = album == null ? "" : album.trim();
        if (a.isEmpty()) return place;
        return place.isEmpty() ? a : a + " \u00B7 " + place;
    }

    /**
     * Music's icon row (phone 371): Queue · Shuffle · Repeat, Lyrics only when there are lyrics (never greyed), at
     * most four. This phone's own player has no device button (the header is its WHERE); a screen's view has Move
     * as the fourth when there are no lyrics (with lyrics it is ⋮'s: moreRows).
     */
    static List<String> iconRow(boolean lyrics, boolean remoteView) {
        List<String> r = new ArrayList<>(Arrays.asList("queue", "shuffle", "repeat"));
        if (lyrics) r.add("lyrics");
        else if (remoteView) r.add("where");
        return r;
    }

    // ── the order ──

    /** The rows of Now playing top to bottom; the leftover height at {@link #FLEX}, between the media and the block. */
    static final String HEADER = "header", FLEX = "flex", MEDIA = "media", CONTEXT = "context", SECTION = "section",
            TITLE = "title", DETAIL = "detail", ARTIST = "artist", ALBUM = "album", QUALITY = "quality",
            BOOK = "book", AUTHOR = "author", CHAPTER = "chapter", VOLUME = "volume", STATUS = "status", BAR = "bar",
            TIMES = "times", RAIL = "rail", SPEED_LINE = "speed-line", TRANSPORT = "transport",
            BOTTOM_ROW = "bottom-row", ICON_ROW = "icon-row", PAD = "pad";

    /** The context block to the bar (or the pad): nothing between them, so no band opens up there. */
    static final int GAP_BLOCK_BAR_DP = 8;

    /** One row and the space above it. */
    static final class Row {
        final String id;
        final int gapAboveDp;
        Row(String id, int gapAboveDp) { this.id = id; this.gapAboveDp = gapAboveDp; }
        @Override public String toString() { return gapAboveDp == 0 ? id : "+" + gapAboveDp + " " + id; }
    }

    /** The context block's rows for a face, top to bottom. */
    static List<String> context(Face f) {
        switch (f) {
            case MOVIE: return Arrays.asList(TITLE, DETAIL);
            case EPISODE: return Arrays.asList(CONTEXT, SECTION, TITLE);
            case MUSIC: return Arrays.asList(CONTEXT, SECTION, TITLE, ARTIST);
            default: return Arrays.asList(TITLE, BOOK, AUTHOR, CHAPTER);
        }
    }

    /**
     * A Move on its way (MoveState): the thin indeterminate bar on the deck's top edge, in dp. It is no row: its
     * bottom margin gives its height back, and it only turns VISIBLE / INVISIBLE, so idle and moving lay out the same.
     */
    static final int MOVE_BAR_DP = 2;

    /**
     * Now playing's rows on this phone or a screen, top to bottom, with the space above each: the header, the
     * media straight under it (full bleed), the leftover height, then the stack anchored to the bottom of the
     * screen for thumb reach: the context block, the bar and its times, the transport, the bottom row. The
     * status line takes no row of the stack: it is laid over the foot of the leftover ({@link #STATUS} right
     * after {@link #FLEX}, height 0 in the stack), so it speaks without moving anything and leaves no band
     * between the block and the bar. Nothing under the bottom row.
     *
     * @param padShown  a screen's D-pad is up (it takes the bar, transport and bottom row's place)
     * @param volume    the target has Vol − and Vol + (shown with the D-pad only)
     * @param mismatch  the target plays at another rate than wanted (the amber line under the times)
     */
    static List<Row> rows(Face f, boolean padShown, boolean volume, boolean mismatch) {
        List<Row> r = new ArrayList<>();
        r.add(new Row(HEADER, 0));
        r.add(new Row(MEDIA, 0));
        // Every kind reads straight under its media (phone 370, 371): the leftover goes under the block.
        boolean under = true;
        if (!under) {
            r.add(new Row(FLEX, 0));
            r.add(new Row(STATUS, 0));
        }
        boolean first = true;
        for (String line : context(f)) {
            r.add(new Row(line, first ? GAP_UNDER_MEDIA_DP : 0));
            first = false;
        }
        if (volumeButtons(volume, padShown)) r.add(new Row(VOLUME, 0));
        if (under) {
            r.add(new Row(FLEX, 0));
            r.add(new Row(STATUS, 0));
        }
        if (padShown) {
            r.add(new Row(PAD, GAP_BLOCK_BAR_DP));
        } else {
            r.add(new Row(BAR, GAP_BLOCK_BAR_DP));
            r.add(new Row(TIMES, 0));
            if (mismatch) r.add(new Row(SPEED_LINE, 0));
            if (f == Face.SPOKEN) r.add(new Row(RAIL, 0));
            r.add(new Row(TRANSPORT, GAP_IN_GROUP_DP));
            r.add(new Row(f == Face.MUSIC ? ICON_ROW : BOTTOM_ROW, GAP_BETWEEN_GROUPS_DP));
        }
        return r;
    }

    /**
     * The context block's height in px, reserved from the first frame so nothing moves when the words land: a
     * tappable line (an episode's context) a 48 dp row, the title its most lines, an episode's section its line
     * ({@code sectionPx}, 0 with none), the rest one line each. The block's words sit on its foot.
     */
    static int blockPx(Face f, int titleLines, int titleLinePx, int linePx, int targetPx, boolean contextOpens, int sectionPx) {
        int h = 0;
        for (String id : context(f)) {
            if (TITLE.equals(id)) h += titleLines * titleLinePx;
            else if (CONTEXT.equals(id)) h += contextOpens ? targetPx : linePx;
            else if (SECTION.equals(id)) h += Math.max(0, sectionPx);
            else if (QUALITY.equals(id) || CHAPTER.equals(id)) continue;   // kept by their own rows when they are due
            else h += linePx;
        }
        return h;
    }

    // ── an episode's description (phone 371) ──

    /**
     * The description's lines in the leftover under an episode's block: what fits a box {@code boxPx} tall (its
     * weight's, never its content's) over the status line's reserved slot and {@code gapPx} under the title. Fewer
     * than two is none: the description hides inside the box.
     */
    static int descriptionLines(int boxPx, int statusReservePx, int gapPx, int lineHeightPx) {
        if (lineHeightPx <= 0) return 0;
        int n = Math.max(0, boxPx - statusReservePx - gapPx) / lineHeightPx;
        return n < 2 ? 0 : n;
    }

    /** Only an episode (or a lecture) with its leftover under the block shows its description; music and books do not. */
    static boolean describes(Face f, boolean under) { return under && f == Face.EPISODE; }

    /**
     * A video in one column, its leftover under its block, says what it is there (TitleInfoBlock, phone 387: a film
     * had ~380 px of nothing between its title and the bar). A film or an episode; music and books keep their stack.
     */
    static boolean informs(Face f, boolean under) { return under && (f == Face.EPISODE || f == Face.MOVIE); }

    // ── the status line's place (phone 369) ──

    /** The text stage's compact transport (CompactTransport): its bar row and its button row (the 64 dp play). */
    static final int COMPACT_SEEK_DP = 48, COMPACT_ROW_DP = 64;
    /** The deck's bar (a 48 dp target) and the times under it. */
    static final int BAR_DP = 48, TIMES_DP = 24;

    /**
     * Where the status line goes. With the deck under the stage it lies over the leftover's foot (no row of the
     * stack, no band). The text stage in one column has its own transport and no leftover: laid over the stage's
     * foot it lands on that transport (phone 369, "Paused from this phone" over the play button), so there it is
     * one 13 sp line straight under the text's times, taking room only while it has words.
     */
    enum Place { OVER_LEFTOVER, UNDER_TEXT_TIMES }

    static Place statusPlace(boolean textOneColumn) { return textOneColumn ? Place.UNDER_TEXT_TIMES : Place.OVER_LEFTOVER; }

    /** A horizontal band of the frame, px from the top of the window: {@code [top, bottom)}. */
    static final class Band {
        final int top, bottom;
        Band(int top, int bottom) { this.top = top; this.bottom = bottom; }
        boolean intersects(Band o) { return top < o.bottom && o.top < bottom; }
        @Override public String toString() { return "[" + top + ", " + bottom + ")"; }
    }

    /** The foot of the text's times in one column: the stage's foot less the button row and the status line ({@code statusPx}, 0 when empty). */
    static int textTimesBottom(int stageBottom, int statusPx, int pxPerDp) {
        return stageBottom - COMPACT_ROW_DP * pxPerDp - Math.max(0, statusPx);
    }

    /** The status line's band ({@code linePx} tall) where {@link #statusPlace} puts it, {@code stageBottom} the stage's foot. */
    static Band statusBand(boolean textOneColumn, int stageBottom, int linePx, int pxPerDp) {
        if (statusPlace(textOneColumn) == Place.UNDER_TEXT_TIMES) {
            int top = textTimesBottom(stageBottom, linePx, pxPerDp);
            return new Band(top, top + linePx);
        }
        int bottom = stageBottom - GAP_BLOCK_BAR_DP * pxPerDp;
        return new Band(bottom - linePx, bottom);
    }

    /**
     * The transport row's band: the text's button row at the stage's foot (one column); else under the stage, past
     * the context block ({@code blockPx}), the bar and its times.
     */
    static Band transportBand(boolean textOneColumn, int stageBottom, int statusShownPx, int blockPx, int pxPerDp) {
        if (textOneColumn) {
            int top = textTimesBottom(stageBottom, statusShownPx, pxPerDp) + Math.max(0, statusShownPx);
            return new Band(top, top + COMPACT_ROW_DP * pxPerDp);
        }
        int top = stageBottom + blockPx + (GAP_BLOCK_BAR_DP + BAR_DP + TIMES_DP + GAP_IN_GROUP_DP) * pxPerDp;
        return new Band(top, top + PLAY_DP * pxPerDp);
    }

    /** The rows' names alone. */
    static List<String> ids(List<Row> rows) {
        List<String> out = new ArrayList<>();
        for (Row row : rows) out.add(row.id);
        return out;
    }
}
