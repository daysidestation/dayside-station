package dev.daysidestation.dayside.cap.mediaservice.shell;

import dev.daysidestation.dayside.shellkit.PlayButton;

import static org.junit.Assert.*;

import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.Paths;
import java.util.Arrays;
import java.util.List;

import org.junit.Test;
import org.json.JSONObject;
import dev.daysidestation.dayside.api.PayloadPort;
import java.util.concurrent.ExecutorService;
import com.google.common.util.concurrent.MoreExecutors;

import dev.daysidestation.dayside.shellkit.ThemeColors;

/**
 * Now playing's frame (2026-12-11) as a layout dump: the rows of each state in order, and the measures the
 * activity reads from NowPlayingFrame. There is no Robolectric here, so the activity's own source is read for
 * the elements that must be gone and the measures it must take from the frame.
 */
public class NowPlayingFrameTest {
    private static final class Bounds {
        final int transportTop, height;
        Bounds(int top, int height) { transportTop = top; this.height = height; }
    }

    private static Bounds audioFrame(MediaShape.Shape shape, int lines) {
        Presentation p = Presentation.of(shape, MediaShape.Shape.SQUARE, Presentation.Place.PHONE, false);
        int reserved = NowPlayingFrame.titlePx(lines, 66, p.stacked());
        int deckTop = 200 + 1078;
        int barTop = deckTop + 386 - 132 + reserved;
        int gap = Math.round(2.625f * NowPlayingFrame.seekMarginDp(p.stacked(), false, 4));
        return new Bounds(barTop + 232 + gap, 221);
    }

    // The emulator fixture samples getLocationOnScreen and getHeight before and after
    // the delayed bitmap, title, artist and position have all been laid out.
    @Test public void stableFrame() throws Exception {
        String src = activity();
        String opening = src.substring(src.indexOf("private void renderFrame()"), src.indexOf("private static void show(TextView"));
        assertTrue(opening.contains("reserveBlock(faceNow())"));
        assertTrue(opening.indexOf("placeLeftover();") > opening.indexOf("showStart("));
        assertTrue(src.contains("NowPlayingFrame.seekMarginDp(audio,"));
        // API 33 portrait bounds in pixels. The idle deck was 83 px lower
        // and its seek margin added another 21 px before the cover arrived.
        Bounds before = audioFrame(MediaShape.Shape.NONE, 1);
        Bounds after = audioFrame(MediaShape.Shape.SQUARE, 2);
        assertEquals(1896, before.transportTop);
        assertEquals(before.transportTop, after.transportTop);
        String log = System.getenv("FRAME_PROBE_LOG");
        if (log == null) return;
        java.util.regex.Pattern row = java.util.regex.Pattern.compile("step=([0-3]) shown=true top=([0-9]+) height=([0-9]+)");
        Bounds[] frames = new Bounds[4];
        for (String line : Files.readAllLines(Paths.get(log))) {
            java.util.regex.Matcher m = row.matcher(line);
            if (m.find()) frames[Integer.parseInt(m.group(1))] =
                    new Bounds(Integer.parseInt(m.group(2)), Integer.parseInt(m.group(3)));
        }
        before = frames[0];
        for (Bounds rowBounds : frames) {
            after = rowBounds;
            assertNotNull(after);
            assertTrue(after.height > 0);
            assertEquals(before.transportTop, after.transportTop);
            assertEquals(before.height, after.height);
        }
    }

    private static String activity() throws Exception {
        Path p = Paths.get("src/main/java/dev/daysidestation/dayside/cap/mediaservice/shell/NowPlayingActivity.java");
        return new String(Files.readAllBytes(p), StandardCharsets.UTF_8);
    }

    private static List<String> ids(NowPlayingFrame.Face f, boolean pad, boolean volume, boolean mismatch) {
        return NowPlayingFrame.ids(NowPlayingFrame.rows(f, pad, volume, mismatch));
    }

    /** Each kind's rows: the media straight under the header, the leftover, then the stack on the bottom of the screen. */
    @Test public void eachKindsRowsInOrder() {
        for (NowPlayingFrame.Face f : NowPlayingFrame.Face.values())
            System.out.println("Now playing, " + f + ": " + NowPlayingFrame.rows(f, false, false, false));
        // Every kind (phone 370, 371): the words 12 dp under the media, the leftover under them, over the bar.
        assertEquals(Arrays.asList("header", "media", "title", "detail", "flex", "status", "bar", "times", "transport", "bottom-row"),
                ids(NowPlayingFrame.Face.MOVIE, false, true, false));
        assertEquals(Arrays.asList("header", "media", "context", "section", "title", "flex", "status", "bar", "times", "transport", "bottom-row"),
                ids(NowPlayingFrame.Face.EPISODE, false, true, false));
        // Music (phone 371): "Album · Track 3 of 12", the work, the title, the artist; no format line in the stack.
        assertEquals(Arrays.asList("header", "media", "context", "section", "title", "artist", "flex", "status", "bar", "times", "transport", "icon-row"),
                ids(NowPlayingFrame.Face.MUSIC, false, false, false));
        assertEquals(Arrays.asList("header", "media", "title", "book", "author", "chapter", "flex", "status", "bar", "times", "rail", "transport", "bottom-row"),
                ids(NowPlayingFrame.Face.SPOKEN, false, false, false));
    }

    /** A film's face: the title first, then "1990 · 1 h 43 min"; no cast line at all. Music's artist is under its title. */
    @Test public void theContextBlockLeadsWithTheTitle() {
        assertEquals(Arrays.asList("title", "detail"), NowPlayingFrame.context(NowPlayingFrame.Face.MOVIE));
        assertFalse(NowPlayingFrame.context(NowPlayingFrame.Face.MOVIE).contains("artist"));
        List<String> music = NowPlayingFrame.context(NowPlayingFrame.Face.MUSIC);
        assertTrue("the artist under the title, never above", music.indexOf("title") < music.indexOf("artist"));
        assertEquals(NowPlayingFrame.Face.MOVIE, NowPlayingFrame.face(true, false, false));
        assertEquals(NowPlayingFrame.Face.EPISODE, NowPlayingFrame.face(true, true, false));
        assertEquals(NowPlayingFrame.Face.EPISODE, NowPlayingFrame.face(false, true, true));
        assertEquals(NowPlayingFrame.Face.SPOKEN, NowPlayingFrame.face(false, false, true));
        assertEquals(NowPlayingFrame.Face.MUSIC, NowPlayingFrame.face(false, false, false));
        assertEquals(NowPlayingFrame.META_SP, NowPlayingFrame.detailSp(NowPlayingFrame.Face.MOVIE));
        assertEquals(NowPlayingFrame.SECONDARY_SP, NowPlayingFrame.detailSp(NowPlayingFrame.Face.MUSIC));
    }

    /** Year · rating; never the length (the times say it: the SLOP report's "1 h 39 min" twice). */
    @Test public void aFilmsLine() {
        assertEquals("2020 \u00b7 PG", NowPlayingFrame.movieLine(2020, "PG"));
        assertEquals("2020", NowPlayingFrame.movieLine(2020, ""));
        assertEquals("PG-13", NowPlayingFrame.movieLine(0, "PG-13"));
        assertEquals("", NowPlayingFrame.movieLine(0, null));
    }

    /**
     * No dead band (phone 362: 110 dp of nothing between "1990" and the bar; phone 366: about 70 dp between
     * "Episode 12 of 31 · How to Talk to Kids" and the bar, the status line's reserved row and its two gaps): the
     * media sits straight under the header, the leftover height straight after it with the status line laid over
     * its foot, then the stack on the bottom of the screen. The last line of the context block is 8 dp from the bar
     * (or the pad) with no row between them, no gap anywhere in the stack is over 24 dp, nothing under the bottom row.
     */
    @Test public void noBandBetweenTheMediaAndTheWords() {
        for (NowPlayingFrame.Face f : NowPlayingFrame.Face.values()) for (boolean pad : new boolean[] { false, true })
            for (boolean mismatch : new boolean[] { false, true }) {
                List<NowPlayingFrame.Row> rows = NowPlayingFrame.rows(f, pad, false, mismatch);
                List<String> ids = NowPlayingFrame.ids(rows);
                assertEquals("media straight under the header", 0, rows.get(ids.indexOf("media")).gapAboveDp);
                assertEquals(ids.indexOf("header") + 1, ids.indexOf("media"));
                List<String> block = NowPlayingFrame.context(f);
                assertEquals(f + ": the words straight under the media", ids.indexOf("media") + 1, ids.indexOf(block.get(0)));
                assertEquals(12, rows.get(ids.indexOf(block.get(0))).gapAboveDp);
                assertTrue(f + ": the leftover under the words", ids.indexOf(block.get(block.size() - 1)) < ids.indexOf("flex"));
                assertEquals("the status line lies over the leftover's foot", ids.indexOf("flex") + 1, ids.indexOf("status"));
                int control = ids.indexOf(pad ? "pad" : "bar");
                assertEquals(ids.indexOf("status") + 1, control);
                assertEquals(f + ": 8 dp to the control", 8, rows.get(control).gapAboveDp);
                assertNotEquals("nothing under the bottom row", "flex", ids.get(ids.size() - 1));
                for (NowPlayingFrame.Row r : rows)
                    assertTrue(f + ": " + r + " is more than 24 dp below the row above it", r.gapAboveDp <= 24);
            }
    }

    /**
     * phone 370: an episode reads top down, parent to child. The context ("How to Talk to Kids · Episode 2 of 31 ›",
     * 14 sp muted, taps up to the parent) sits 12 dp under the media; the section (12 sp caps, the accent) only when
     * the title has one; then the title (22 sp bold, two lines at most). The leftover is under the block, so no dead
     * band opens between the media and the words; the status line lies over its foot, 8 dp over the control.
     */
    @Test public void anEpisodesContextSitsUnderTheMedia() {
        assertEquals(Arrays.asList("context", "section", "title"), NowPlayingFrame.context(NowPlayingFrame.Face.EPISODE));
        for (boolean pad : new boolean[] { false, true }) for (boolean volume : new boolean[] { false, true }) {
            List<NowPlayingFrame.Row> rows = NowPlayingFrame.rows(NowPlayingFrame.Face.EPISODE, pad, volume, false);
            List<String> ids = NowPlayingFrame.ids(rows);
            assertEquals(ids.indexOf("media") + 1, ids.indexOf("context"));
            assertEquals("12 dp under the media", NowPlayingFrame.GAP_UNDER_MEDIA_DP, rows.get(ids.indexOf("context")).gapAboveDp);
            assertEquals(12, NowPlayingFrame.GAP_UNDER_MEDIA_DP);
            assertTrue(ids.indexOf("context") < ids.indexOf("section") && ids.indexOf("section") < ids.indexOf("title"));
            assertTrue("the leftover under the block", ids.indexOf("title") < ids.indexOf("flex"));
            assertEquals(ids.indexOf("flex") + 1, ids.indexOf("status"));
            int control = ids.indexOf(pad ? "pad" : "bar");
            assertEquals(ids.indexOf("status") + 1, control);
            assertEquals(8, rows.get(control).gapAboveDp);
        }
        assertEquals(14, NowPlayingFrame.CONTEXT_SP);
        assertEquals(12, NowPlayingFrame.SECTION_SP);
        assertEquals(2, NowPlayingFrame.EPISODE_TITLE_LINES);
    }

    /** The block reserves its height from the first frame: a title's most lines, a tappable line's 48 dp. */
    @Test public void theBlockReservesItsMostLines() {
        // At 3x: the title 2 lines of 87 px, a 15 sp line 60 px, a 48 dp target 144 px, the section 48 px.
        int episode = NowPlayingFrame.blockPx(NowPlayingFrame.Face.EPISODE, 2, 87, 60, 144, true, 48);
        assertEquals(144 + 48 + 2 * 87, episode);
        assertEquals("no section, a context that opens nothing", 60 + 2 * 87, NowPlayingFrame.blockPx(NowPlayingFrame.Face.EPISODE, 2, 87, 60, 144, false, 0));
        assertEquals(3 * 87 + 60, NowPlayingFrame.blockPx(NowPlayingFrame.Face.MOVIE, 3, 87, 60, 144, false, 0));
        System.out.println("Now playing, an episode's block at 3x: " + episode + " px reserved");
    }

    @Test public void theAmberLineOnlyOnAMismatch() {
        assertFalse(ids(NowPlayingFrame.Face.EPISODE, false, false, false).contains("speed-line"));
        List<String> rows = ids(NowPlayingFrame.Face.EPISODE, false, false, true);
        System.out.println("Now playing, Player, rate mismatch: " + rows);
        assertEquals(rows.indexOf("times") + 1, rows.indexOf("speed-line"));
    }

    /** D-pad: the pad in the player's place, Vol − / Vol + under the context block; in Player the keys do it. */
    @Test public void padRowsCarryTheVolume() {
        List<String> rows = ids(NowPlayingFrame.Face.EPISODE, true, true, false);
        System.out.println("Now playing, D-pad: " + rows);
        assertEquals(Arrays.asList("header", "media", "context", "section", "title", "volume", "flex", "status", "pad"), rows);
        assertFalse(ids(NowPlayingFrame.Face.EPISODE, false, true, false).contains("volume"));
        assertFalse(ids(NowPlayingFrame.Face.EPISODE, true, false, false).contains("volume"));
    }

    /** Full bleed: the window's width at the media's own shape; short of height it is cropped, never narrowed or letterboxed. */
    @Test public void theMediaIsFullBleed() {
        // A 1080 px phone: a 1.85:1 film, a 16:9 still, a square cover.
        assertArrayEquals(new int[] { 1080, 584 }, NowPlayingFrame.mediaBox(1080, 1400, 1 / 1.85f, 0));
        assertArrayEquals(new int[] { 1080, 608 }, NowPlayingFrame.mediaBox(1080, 1400, 9 / 16f, 0));
        assertArrayEquals(new int[] { 1080, 1080 }, NowPlayingFrame.mediaBox(1080, 1400, 1f, 0));
        // Short of height: full width, cropped to a rail (phone 366 narrowed a live video to 1008 px instead).
        assertArrayEquals(new int[] { 1080, 800 }, NowPlayingFrame.mediaBox(1080, 800, 1f, 0));
        assertArrayEquals(new int[] { 1080, 567 }, NowPlayingFrame.mediaBox(1080, 567, 9 / 16f, 0));
        // A screen's art: capped (200 dp at 2.625), full width.
        assertArrayEquals(new int[] { 1080, 525 }, NowPlayingFrame.mediaBox(1080, 1400, 9 / 16f, 525));
        // The video never grows past its full-bleed width: the rest is the leftover's.
        assertEquals(608, NowPlayingFrame.mediaBox(1080, 3000, 9 / 16f, 0)[1]);
    }

    @Test public void theFullscreenButton() {
        assertEquals(48, NowPlayingFrame.FULLSCREEN_DP);
        assertEquals(8, NowPlayingFrame.FULLSCREEN_INSET_DP);
        assertEquals("black", 0, NowPlayingFrame.FULLSCREEN_BACKING & 0x00ffffff);
        assertEquals("45 %", 0.45, ((NowPlayingFrame.FULLSCREEN_BACKING >>> 24) & 0xff) / 255.0, 0.005);
    }

    /** The transport is symmetric (phone 371): Next keeps its place and is dimmed when nothing follows, never a hole. */
    @Test public void nextIsDimmedNeverAHole() {
        assertTrue(NowPlayingFrame.nextShown(true));
        assertTrue(NowPlayingFrame.nextShown(false));
        assertTrue(NowPlayingFrame.nextEnabled(true));
        assertFalse(NowPlayingFrame.nextEnabled(false));
    }

    /**
     * Music's icon row (phone 371): Queue · Shuffle · Repeat, then Lyrics only when there are lyrics (never greyed),
     * at most four. No device button on this phone's own player: the header is its WHERE. A screen's view keeps Move
     * as the fourth when there are no lyrics, else in ⋮.
     */
    @Test public void musicsIconRow() {
        assertEquals(Arrays.asList("queue", "shuffle", "repeat"), NowPlayingFrame.iconRow(false, false));
        assertEquals(Arrays.asList("queue", "shuffle", "repeat", "lyrics"), NowPlayingFrame.iconRow(true, false));
        assertEquals(Arrays.asList("queue", "shuffle", "repeat", "where"), NowPlayingFrame.iconRow(false, true));
        assertEquals(Arrays.asList("queue", "shuffle", "repeat", "lyrics"), NowPlayingFrame.iconRow(true, true));
        for (boolean l : new boolean[] { false, true }) for (boolean r : new boolean[] { false, true })
            assertTrue(NowPlayingFrame.iconRow(l, r).size() <= 4);
        assertFalse("this phone: no device button", NowPlayingFrame.iconRow(true, false).contains("where"));
        // Phone 374: Move is always in the audio icon row (AudioLayoutTest), so lyrics are a ⋮ row, on any view.
        assertTrue(NowPlayingFrame.moreRows(more(false, true, false, true, true)).contains("lyrics"));
        assertFalse(NowPlayingFrame.moreRows(more(false, true, false, true, false)).contains("lyrics"));
        assertFalse(NowPlayingFrame.moreRows(more(false, true, false, true, true)).contains("move"));
        assertTrue("music on this phone has a visible Move", NowPlayingFrame.audioSlots(NowPlayingFrame.AudioKind.MUSIC, false).contains("move"));
    }

    /** Music's context (phone 371): "Album · Track 3 of 12"; the album alone when home gave no place. */
    @Test public void musicsContextLine() {
        assertEquals("Kind of Blue \u00B7 Track 3 of 12", NowPlayingFrame.musicContext("Kind of Blue", "Track 3 of 12"));
        assertEquals("Kind of Blue", NowPlayingFrame.musicContext("Kind of Blue", ""));
        assertEquals("Track 3", NowPlayingFrame.musicContext("", "Track 3"));
        assertEquals("home's place as it is", "Second Set \u00B7 Disc 2 \u00B7 Track 3", NowPlayingFrame.musicContext("Second Set", "Disc 2 \u00B7 Track 3"));
    }

    /** Only music's place is a place in an album: a film played as audio has its year and length there. */
    @Test public void onlyMusicHasAPlaceInItsAlbum() throws Exception {
        assertEquals("Track 3 of 12", NowPlayingFrame.musicPlace(placed("music", "Track 3 of 12")));
        assertEquals("", NowPlayingFrame.musicPlace(placed("film", "1999 \u00B7 2h 16m")));
        assertEquals("", NowPlayingFrame.musicPlace(placed("clip", "Jul 4, 2024")));
        assertEquals("", NowPlayingFrame.musicPlace(dev.daysidestation.dayside.shellkit.Lexicon.DEFAULT));
        assertEquals("Sample Film", NowPlayingFrame.musicContext("Sample Film", NowPlayingFrame.musicPlace(placed("film", "1999 \u00B7 2h 16m"))));
    }

    private static dev.daysidestation.dayside.shellkit.Lexicon.Words placed(String kind, String ordinal) throws Exception {
        return dev.daysidestation.dayside.shellkit.Lexicon.of(new org.json.JSONObject().put("kind", kind).put("ordinal", ordinal));
    }

    private static java.lang.reflect.Field activityField(String name) throws Exception {
        java.lang.reflect.Field field = NowPlayingActivity.class.getDeclaredField(name);
        field.setAccessible(true);
        return field;
    }

    @Test public void stopTargets() throws Exception {
        assertEquals("stop", NowPlayingFrame.stopAction(true));
        assertEquals("home", NowPlayingFrame.stopAction(false));
        for (String from : Arrays.asList("paused-pill", "more", "pad")) {
            checkStop(from, "speaker", "input", Arrays.asList("transport stop"));
            checkStop(from, "shield-tv", "", Arrays.asList("input home"));
            checkStop(from, "shield-tv", "input", java.util.Collections.emptyList());
            checkStop(from, "speaker", "transport", java.util.Collections.emptyList());
        }
    }

    /** Invoke the actual activity handler on the JVM, replacing only the registry, pad executor and remote endpoint. */
    @SuppressWarnings("unchecked")
    private void checkStop(String from, String type, String locks, List<String> expected) throws Exception {
        NowPlayingActivity owner = new NowPlayingActivity();
        String id = "fixture-output";
        activityField("target").set(owner, id);
        activityField("remoteLocked").set(owner, locks);
        java.lang.reflect.Constructor<?> screen = Class.forName(NowPlayingActivity.class.getName() + "$Screen")
                .getDeclaredConstructor(String.class, String.class, String.class, String.class, Boolean.class);
        screen.setAccessible(true);
        ((List<Object>) activityField("screens").get(owner)).add(screen.newInstance(id, "Output", type, "", null));
        java.lang.reflect.Method tap = NowPlayingActivity.class.getDeclaredMethod("goHome", android.view.View.class, String.class);
        tap.setAccessible(true);
        List<String> calls = new java.util.ArrayList<>();
        PayloadPort port = PayloadPort.named(PayloadMedia.PORT);
        PayloadPort.Handler endpoint = raw -> {
            JSONObject request = new JSONObject(raw);
            if ("screen-session".equals(request.getString("op"))) return "{\"status\":204}";
            calls.add(request.getString("command") + " " + request.getString("action"));
            throw new java.io.IOException("lost acknowledgement");
        };
        ExecutorService pad = MoreExecutors.newDirectExecutorService();
        activityField("padIo").set(owner, pad);
        port.attach(endpoint);
        try {
            tap.invoke(owner, null, from);
            assertEquals(from + " " + type + " " + locks, expected, calls);
            assertTrue(port.detach(endpoint));
            port.attach(endpoint);
            PayloadMedia client = (PayloadMedia) activityField("media").get(owner);
            assertEquals(204, new JSONObject(client.screenSession(id, 100)).getInt("status"));
            assertEquals("no replay after reconnect", expected, calls);
        } finally {
            port.detach(endpoint);
            pad.shutdownNow();
        }
    }

    /** The D-pad's keys: Back on the left, the wheel in the centre, Home on the right (no empty spacer). */
    @Test public void thePadHasBackWheelHome() throws Exception {
        String src = activity();
        int b = src.indexOf("keys.addView(backPadKey()"), w = src.indexOf("keys.addView(wheel"), h = src.indexOf("keys.addView(homePadKey()");
        assertTrue(b > 0 && w > b && h > w);
        assertFalse("no spacer where Home goes", src.contains("keys.addView(new View(this)"));
        int at = src.indexOf("private View homePadKey()");
        String body = src.substring(at, src.indexOf("\n    }\n", at));
        assertTrue("the one Home command (goHome, StopHomeTest)", body.contains("goHome(v, \"pad\")"));
        assertTrue(body.contains("\"device.pad.home\""));
    }

    /**
     * Music (phone 372): centred, a fixed stack under the cover with no leftover in it; the slack (only past the
     * width cap) goes above the cover and under the deck (the player centred); the block is reserved from the first
     * frame and bottom-anchored, so a late or absent line never moves the bar.
     */
    @Test public void musicIsAFixedCentredStack() throws Exception {
        String src = activity();
        int at = src.indexOf("private void placeLeftover()");
        String body = src.substring(at, src.indexOf("\n    }\n", at));
        assertTrue(body.contains("player.setGravity(audio ? Gravity.CENTER_VERTICAL : Gravity.TOP)"));
        assertTrue(body.contains("NowPlayingFrame.MUSIC_OVER_BAR_DP"));
        assertTrue(src.contains("NowPlayingFrame.musicStackPx("));
        assertTrue(src.contains("Gravity.CENTER_HORIZONTAL"));
        assertTrue(src.contains("View.TEXT_ALIGNMENT_CENTER"));
        int f = src.indexOf("private void fitCover(");
        String fit = src.substring(f, src.indexOf("\n    }\n", f));
        assertTrue("the deck's real height", fit.contains("deck.getMeasuredHeight()"));
        assertTrue(fit.contains("Presentation.stackHeight("));
        assertFalse("no estimate", fit.contains("1.17"));
        assertTrue("reserved with its face before the names land", src.contains("reserveBlock(faceNow())"));
        int s = src.indexOf("logFrame(\"settled\")");
        assertTrue("no settled frame mid-dismissal", src.substring(s - 120, s).contains("dismissDragging"));
    }

    /** No marquee anywhere on Now playing: a title is two lines at most with an ellipsis (phone 371). */
    @Test public void noMarquee() throws Exception {
        String src = activity();
        assertFalse(src.contains("TruncateAt.MARQUEE"));
        assertFalse(src.contains("title.setSelected(true)"));
        assertEquals(2, NowPlayingFrame.TITLE_LINES);
        // Phone 397: one-line and two-line titles at track changes moved the context line 26 dp.
        int line = 78;   // 26 dp at 3 px/dp
        assertEquals(NowPlayingFrame.titlePx(1, line, true), NowPlayingFrame.titlePx(2, line, true));
        assertEquals(2 * line, NowPlayingFrame.titlePx(1, line, true));
        assertEquals("three lines are ellipsized to two", 2 * line, NowPlayingFrame.titlePx(3, line, true));
        // So the block's text (context, title, artist) is the same height for both, and nothing in it moves.
        int ctx = 57, artist = 66;
        assertEquals(ctx + NowPlayingFrame.titlePx(1, line, true) + artist, ctx + NowPlayingFrame.titlePx(2, line, true) + artist);
        assertEquals("a video's title takes what it says", line, NowPlayingFrame.titlePx(1, line, false));
    }

    /** Full bleed is the media's own (MediaShape), not the layout mode's alone: a cover is never laid out as video. */
    @Test public void fullBleedIsGatedOnTheMediaShape() throws Exception {
        String src = activity();
        int at = src.indexOf("private boolean fullBleed()");
        String body = src.substring(at, src.indexOf("\n    }\n", at));
        assertTrue("the resolver's (Presentation)", body.contains("presentation().bleed()"));
    }

    // ── colour: the app's accent on the disc, a subtle page tint, contrast measured ──

    private static final ThemeColors DARK = new ThemeColors(true, 0xff0F1916, 0xff18241F, 0xffE6F2EC, 0xff4FC99A,
            0xff8fb3a6, 0xffe5484d, 0xffe0a03a);
    private static final ThemeColors LIGHT = new ThemeColors(false, 0xffF4F7F4, 0xffFFFFFF, 0xff14382F, 0xff125B47,
            0xff3d6b5c, 0xffc62828, 0xffa86200);
    /** Covers from every corner: Home Alone's red-brown, pure primaries, white, black, a yellow. */
    private static final int[] COVERS = { 0xff6b3a36, 0xffff0000, 0xff00ff00, 0xff0000ff, 0xffffffff, 0xff000000,
            0xffffd400, 0xff4FC99A, 0xff808080 };

    @Test public void thePlayDiscReadsOnEveryPage() {
        for (ThemeColors app : new ThemeColors[] { DARK, LIGHT }) {
            int disc = NowPlayingFrame.disc(app);
            assertEquals("the app's accent, never the cover's", app.primary, disc);
            double ink = ThemeColors.contrast(NowPlayingFrame.discInk(app), disc);
            System.out.printf("%s: disc #%06X, glyph #%06X on it %.2f:1%n", app.dark ? "dark" : "light", disc & 0xffffff,
                    NowPlayingFrame.discInk(app) & 0xffffff, ink);
            assertTrue("the glyph on the disc " + ink, ink >= 4.5);
            double worst = Double.MAX_VALUE;
            for (int cover : COVERS) {
                int page = NowPlayingFrame.pageColor(app.background, cover, app.dark);
                double c = ThemeColors.contrast(disc, page);
                worst = Math.min(worst, c);
                assertTrue(String.format("disc on the page tinted by #%06X: %.2f", cover & 0xffffff, c), c >= 4.5);
            }
            System.out.printf("%s: disc on the untinted page %.2f:1, on the worst tinted page %.2f:1%n", app.dark ? "dark" : "light",
                    ThemeColors.contrast(disc, app.background), worst);
        }
    }

    /** The art tints the page by at most 12 % over the base; no cover, no tint. */
    @Test public void thePageTintIsSubtle() {
        for (ThemeColors app : new ThemeColors[] { DARK, LIGHT }) {
            assertEquals(app.background, NowPlayingFrame.pageColor(app.background, dev.daysidestation.dayside.shellkit.CoverColor.NONE, app.dark));
            for (int cover : COVERS) {
                int page = NowPlayingFrame.pageColor(app.background, cover, app.dark);
                for (int shift : new int[] { 16, 8, 0 }) {
                    int b = (app.background >> shift) & 0xff, c = (cover >> shift) & 0xff, p = (page >> shift) & 0xff;
                    assertTrue("at most 12 % of the way to the cover", Math.abs(p - b) <= Math.ceil(Math.abs(c - b) * 0.12));
                }
            }
        }
        assertEquals(0.12, NowPlayingFrame.TINT_MAX, 1e-9);
        assertTrue(NowPlayingFrame.TINT_LIGHT <= NowPlayingFrame.TINT_MAX);
    }

    /** A D-pad toggle with a fixed D-pad icon: filled while the pad shows, outlined when not; never ▶. */
    @Test public void theToggleIsAlwaysTheDpad() {
        assertEquals(R.drawable.dayside_np_dpad_outline, NowPlayingFrame.padToggle(false));
        assertEquals(R.drawable.dayside_np_dpad, NowPlayingFrame.padToggle(true));
        for (boolean on : new boolean[] { false, true }) assertNotEquals("never the play mark", R.drawable.dayside_np_play, NowPlayingFrame.padToggle(on));
        assertEquals("Remote, on", NowPlayingFrame.padToggleSaid(true));
        assertEquals("Remote, off", NowPlayingFrame.padToggleSaid(false));
    }

    /** Video's icon row (no chip row): Queue · speed · Quality when it can change · Move, bare slots. */
    @Test public void videosIconRow() {
        assertEquals(Arrays.asList("queue", "speed", "quality", "move"), NowPlayingFrame.videoSlots(true, true));
        assertEquals(Arrays.asList("queue", "speed", "move"), NowPlayingFrame.videoSlots(true, false));
        assertEquals(Arrays.asList("queue", "move"), NowPlayingFrame.videoSlots(false, false));
    }

    /** The header: the view switcher, a screen's D-pad toggle, More. No close, no search icon, no state word. */
    @Test public void theHeaderIsAFlatRow() {
        assertEquals(Arrays.asList("view", "more"), NowPlayingFrame.header(false));
        assertEquals(Arrays.asList("view", "pad-toggle", "more"), NowPlayingFrame.header(true));
        assertEquals("This phone", NowPlayingFrame.chipName(PlayButton.PHONE, "This phone", ""));
        assertEquals("This phone", NowPlayingFrame.chipName("", "", ""));
        assertEquals("Office", NowPlayingFrame.chipName("office-tv", "Office Screen", ""));
        assertEquals("Piano", NowPlayingFrame.chipName("yellow-room-tablet", "Piano Tablet", "Piano"));
        assertEquals("Showing Office Screen. Change what this shows", NowPlayingFrame.viewSpoken("office-tv", "Office Screen"));
        assertEquals("Showing this phone. Change what this shows", NowPlayingFrame.viewSpoken(PlayButton.PHONE, "This phone"));
        assertEquals("Playing on office. Move to another device", NowPlayingFrame.whereSpoken("office-tv", "Office Screen", "", ""));
        assertEquals("Office", NowPlayingFrame.chipName("office-tv", "Office Screen", "Office"));
        assertEquals("Playing in office. Move to another device", NowPlayingFrame.whereSpoken("office-tv", "Office Screen", "Office", "in"));
        assertEquals("Playing on this phone. Move to another device", NowPlayingFrame.whereSpoken(PlayButton.PHONE, "This phone", "", "in"));
        assertEquals("Move to\u2026", NowPlayingFrame.MOVE_HEADING);
        assertTrue(NowPlayingFrame.pullMatches("plex:902,plex:900", "plex:900"));
        assertFalse(NowPlayingFrame.pullMatches("plex:902,plex:900", "plex:1"));
        assertFalse(NowPlayingFrame.pullMatches("plex:902", ""));
    }

    private static NowPlayingFrame.More more(boolean screen, boolean session, boolean episode, boolean iconRow, boolean lyrics) {
        NowPlayingFrame.More m = new NowPlayingFrame.More();
        m.screen = screen;
        m.session = session;
        m.episode = episode;
        m.iconRow = iconRow;
        m.lyrics = lyrics;
        return m;
    }

    /** ⋮ on this phone: search, then what it plays (shuffle and repeat not for a course, nor music), then the phone's rows. */
    @Test public void moreOnThisPhone() {
        assertEquals(Arrays.asList("search", "shuffle", "repeat", "phone"), NowPlayingFrame.moreRows(more(false, true, false, false, false)));
        assertEquals("a course plays in order", Arrays.asList("search", "phone"), NowPlayingFrame.moreRows(more(false, true, true, false, false)));
        assertEquals("music keeps them in its icon row", Arrays.asList("search", "phone"), NowPlayingFrame.moreRows(more(false, true, false, true, false)));
        assertEquals("no session", Arrays.asList("search", "phone"), NowPlayingFrame.moreRows(more(false, false, false, false, false)));
        for (boolean a : new boolean[] { false, true }) for (boolean b : new boolean[] { false, true }) {
            assertFalse("Stop and power are a screen's", NowPlayingFrame.moreRows(more(false, a, b, !a, b)).contains("stop-home"));
            assertFalse(NowPlayingFrame.moreRows(more(false, a, b, !a, b)).contains("power"));
        }
    }

    /** Phone 381: ⋮ holds every action for the device shown, in the owner's order. */
    @Test public void moreOnAScreenInTheOwnersOrder() {
        NowPlayingFrame.More m = more(true, true, false, false, false);
        m.power = true; m.volume = true; m.quality = true; m.captions = true; m.clearable = true;
        assertEquals(Arrays.asList("stop-home", "power", "volume-down", "volume-up", "quality", "captions", "search",
                "shuffle", "repeat", "clear-queue"), NowPlayingFrame.moreRows(m));
        NowPlayingFrame.More bare = more(true, true, true, false, false);
        assertEquals("Stop and go home is always first on a screen", Arrays.asList("stop-home", "search"), NowPlayingFrame.moreRows(bare));
        assertEquals("Stop and go home on Portal", NowPlayingFrame.stopHomeRow("Portal"));
    }

    /** Guard: ⋮ never switches devices or moves; each action appears once. */
    @Test public void moreNeverSwitchesDevicesAndNoActionRepeats() {
        boolean[] tf = { false, true };
        for (boolean screen : tf) for (boolean power : tf) for (boolean quality : tf) for (boolean captions : tf) for (boolean iconRow : tf) {
            NowPlayingFrame.More m = more(screen, true, false, iconRow, true);
            m.power = power; m.volume = power; m.quality = quality; m.captions = captions; m.clearable = true;
            java.util.List<String> rows = NowPlayingFrame.moreRows(m);
            assertFalse(rows.contains("view"));
            assertFalse(rows.contains("move"));
            assertEquals("no row twice", new java.util.HashSet<>(rows).size(), rows.size());
        }
    }

    /** The paused stop pill: visible only while paused; otherwise it takes no space of its own (its slot is reserved). */
    @Test public void stopShowsOnlyWhenPaused() {
        assertEquals(0, NowPlayingFrame.stopHomeVisibility(true, true));
        assertEquals(4, NowPlayingFrame.stopHomeVisibility(true, false));
        assertEquals("this phone: none", 8, NowPlayingFrame.stopHomeVisibility(false, true));
        assertEquals(8, NowPlayingFrame.stopHomeVisibility(false, false));
    }

    /** One small type scale, a 20 dp margin, a 4 dp grid, 48 dp targets, 56 dp transport, one primary action. */
    @Test public void theMeasures() {
        assertEquals("an episode's context line is 14 sp (phone 370), music's artist 16 sp (371)", Arrays.asList(12, 13, 14, 15, 16, 22), NowPlayingFrame.typeScale());
        assertEquals(20, NowPlayingFrame.MARGIN_DP);
        for (int dp : new int[] { NowPlayingFrame.MARGIN_DP, NowPlayingFrame.GAP_IN_GROUP_DP, NowPlayingFrame.GAP_BETWEEN_GROUPS_DP,
                NowPlayingFrame.GAP_STATUS_DP, NowPlayingFrame.TARGET_DP, NowPlayingFrame.TRANSPORT_DP, NowPlayingFrame.PLAY_DP,
                NowPlayingFrame.TARGET_GAP_DP, NowPlayingFrame.REMOTE_ART_MAX_DP })
            assertEquals(dp + " dp is on the 4 dp grid", 0, dp % 4);
        assertTrue(NowPlayingFrame.TARGET_DP >= 48);
        assertTrue(NowPlayingFrame.TRANSPORT_DP >= 56);
        assertTrue("play is the largest target", NowPlayingFrame.PLAY_DP > NowPlayingFrame.TRANSPORT_DP);
        assertTrue(NowPlayingFrame.TARGET_GAP_DP >= 8);
        assertTrue(NowPlayingFrame.GAP_BETWEEN_GROUPS_DP > NowPlayingFrame.GAP_IN_GROUP_DP);
    }

    /** The removed elements stay removed: the chips, the segmented switch, the strip, the spacer, the caps labels. */
    @Test public void theRemovedElementsAreGone() throws Exception {
        String src = activity();
        for (String gone : new String[] { "buildContextRow", "contextChip", "viewSeason", "viewShow", "padSwitch",
                "switchSide", "playerSide", "deckSpacer", "applyRemoteStrip", "REMOTE_STRIP_DP", "setFill(",
                "\"SPEED\"", "\"QUEUE\"", "\"QUALITY\"", "\"CHAPTERS\"", "\"elapsed\")", "chipWords",
                "setAutoSizeTextTypeUniformWithConfiguration(10, 14", "Move playback here", "Just control it",
                "switchChoices", "dismiss(\"chevron\")", "reachLabel", "moreChip", "searchButton" })
            assertFalse("still in NowPlayingActivity: " + gone, src.contains(gone));
    }

    /**
     * Phone 362's faults stay fixed: no centred text block, no blurred cover behind the page, no cover-coloured
     * theme, no tile round the media, and the bar's time scale reserves no band at rest.
     */
    @Test public void phone362StaysFixed() throws Exception {
        String src = activity();
        for (String gone : new String[] { "centred()", "Gravity.CENTER_HORIZONTAL);\n        t.setMaxLines", "withAccent(",
                "backdrop.setImageBitmap", "backdropFade", "paintArtTile", "alignNames" })
            assertFalse("still in NowPlayingActivity: " + gone, src.contains(gone));
        assertTrue("the disc is the frame's colour", src.contains("NowPlayingFrame.disc(t.colors)"));
        assertTrue("the page tint is the frame's", src.contains("NowPlayingFrame.pageColor("));
        assertTrue("the media's box is the frame's", src.contains("NowPlayingFrame.mediaBox("));
        assertTrue("Next is greyed, never hidden", src.contains("NowPlayingFrame.nextEnabled("));
        String bar = new String(Files.readAllBytes(Paths.get(
                "src/main/java/dev/daysidestation/dayside/cap/mediaservice/shell/WaveformBar.java")), StandardCharsets.UTF_8);
        assertFalse("the time scale's band takes no room at rest", bar.contains("hasScale() ? Math.round(SCALE_DP"));
    }

    /** The player face's words take their sizes from the frame's scale, not the house type roles. */
    @Test public void thePlayerFaceUsesTheScale() throws Exception {
        String src = activity();
        for (String styled : new String[] {
                "npStyle(title, NowPlayingFrame.TITLE_SP", "npStyle(artistLine, episode ? NowPlayingFrame.CONTEXT_SP : NowPlayingFrame.SECONDARY_SP",
                "npStyle(albumLine, NowPlayingFrame.SECTION_SP",
                "npStyle(albumLine, NowPlayingFrame.detailSp(", "npStyle(status, NowPlayingFrame.META_SP",
                "npStyle(elapsed, NowPlayingFrame.TIMES_SP", "npStyle(remaining, NowPlayingFrame.TIMES_SP",
                "npStyle(stopHome, NowPlayingFrame.LABEL_SP" })
            assertTrue("not styled from the scale: " + styled, src.contains(styled));
        assertTrue(src.contains("elapsed.setFontFeatureSettings(\"tnum\")"));
    }

    /**
     * Phone 369: "Paused from this phone" sat over the play button. The text stage in one column has its own
     * transport and no leftover, so the line laid over the stage's foot landed on it (status 694+18, the
     * transport row's band). The status line's rect never intersects the transport row, in every frame: over
     * the leftover's foot with the deck under the stage, else the one 13 sp line under the text's times.
     */
    @Test public void theStatusLineNeverCoversTheTransport() {
        int d = 3, line = 18 * d;   // phone 369: 3 px a dp, a 13 sp line 18 dp
        for (boolean text : new boolean[] { false, true }) for (int stageBottom : new int[] { 400 * d, 600 * d, 722 * d })
            for (int blockPx : new int[] { 0, 60 * d, 120 * d }) for (boolean shown : new boolean[] { false, true }) {
                NowPlayingFrame.Band status = NowPlayingFrame.statusBand(text, stageBottom, line, d);
                NowPlayingFrame.Band transport = NowPlayingFrame.transportBand(text, stageBottom, shown ? line : 0, blockPx, d);
                assertFalse((text ? "text" : "deck") + " at " + stageBottom + ": " + status + " covers " + transport,
                        status.intersects(transport));
                assertTrue("the line is above the transport", status.bottom <= transport.top);
            }
        // The 369 frame itself: the text stage to 722 dp, its times ending 48 dp above its 64 dp row.
        NowPlayingFrame.Band status = NowPlayingFrame.statusBand(true, 722 * d, line, d);
        NowPlayingFrame.Band transport = NowPlayingFrame.transportBand(true, 722 * d, line, 0, d);
        assertFalse(status.intersects(transport));
        assertEquals("the line sits straight under the times, no band above it", NowPlayingFrame.textTimesBottom(722 * d, line, d), status.top);
        assertEquals("nothing reserved when there is nothing to say", NowPlayingFrame.textTimesBottom(722 * d, 0, d),
                NowPlayingFrame.transportBand(true, 722 * d, 0, 0, d).top);
        assertEquals(NowPlayingFrame.Place.UNDER_TEXT_TIMES, NowPlayingFrame.statusPlace(true));
        assertEquals(NowPlayingFrame.Place.OVER_LEFTOVER, NowPlayingFrame.statusPlace(false));
    }

    /** The activity puts the line where the frame says: under the text's times in one column (CompactTransport.setStatus). */
    @Test public void theActivityPlacesTheStatusLineByTheFrame() throws Exception {
        String src = activity();
        assertTrue(src.contains("NowPlayingFrame.statusPlace("));
        assertTrue(src.contains("textStage.transport().setStatus("));
        String compact = new String(Files.readAllBytes(Paths.get(
                "src/main/java/dev/daysidestation/dayside/cap/mediaservice/shell/CompactTransport.java")), StandardCharsets.UTF_8);
        assertTrue("the line is one 13 sp line", compact.contains("NowPlayingFrame.META_SP"));
        assertTrue("the line takes no room when empty", compact.contains("View.GONE"));
    }

    /**
     * phone 371: the episode's leftover is laid out by weights alone. placeLeftover read the media's and the block's
     * places and sized a spacer in px; that moved the stage, which moved them back, every 16 ms. It reads no view's
     * place or size, nothing re-runs it on layout, and it sets params only when its mode flips (a second call is a no-op).
     */
    @Test public void theLeftoverIsWeightsNotMeasures() throws Exception {
        String src = activity();
        int at = src.indexOf("private void placeLeftover()");
        String body = src.substring(at, src.indexOf("\n    }\n", at));
        for (String measure : new String[] { "getLocationOnScreen", "getHeight()", "getTop()", "getBottom()", "getMeasured" })
            assertFalse("placeLeftover reads " + measure, body.contains(measure));
        assertTrue("idempotent: nothing set unless the mode flips", body.contains("if (leftoverMode == mode) return;"));
        int guard = body.indexOf("leftoverMode == mode) return;");
        assertTrue("the guard comes before any params are set", guard > 0 && guard < body.indexOf("setLayoutParams"));
        assertFalse("nothing re-runs it on layout", src.contains("main.post(this::placeLeftover)"));
        assertTrue(body.contains("new LinearLayout.LayoutParams(-1, -2, 0)") && body.contains("new LinearLayout.LayoutParams(-1, 0, 1)"));
    }

    /**
     * phone 371: an episode's description fills the leftover under its block. The box's height is its weight's; the
     * lines are what fits over the status line's reserved slot and 8 dp under the title. Under two lines it hides.
     */
    @Test public void theDescriptionTakesTheLinesThatFit() {
        int line = 60, status = 54, gap = 24;
        assertEquals(0, NowPlayingFrame.descriptionLines(0, status, gap, line));
        assertEquals("one line fits: hidden", 0, NowPlayingFrame.descriptionLines(status + gap + line, status, gap, line));
        assertEquals(2, NowPlayingFrame.descriptionLines(status + gap + 2 * line, status, gap, line));
        assertEquals(2, NowPlayingFrame.descriptionLines(status + gap + 3 * line - 1, status, gap, line));
        assertEquals(7, NowPlayingFrame.descriptionLines(status + gap + 7 * line + 30, status, gap, line));
        assertEquals(0, NowPlayingFrame.descriptionLines(900, status, gap, 0));
        assertEquals("only an episode under its media", true, NowPlayingFrame.describes(NowPlayingFrame.Face.EPISODE, true));
        assertFalse(NowPlayingFrame.describes(NowPlayingFrame.Face.EPISODE, false));
        assertFalse(NowPlayingFrame.describes(NowPlayingFrame.Face.MUSIC, true));
        assertFalse(NowPlayingFrame.describes(NowPlayingFrame.Face.SPOKEN, true));
    }

    /** Fitting the description never sizes its box: no description code sets the leftover's params. */
    @Test public void theDescriptionNeverSizesItsBox() throws Exception {
        String src = activity();
        int at = src.indexOf("private void fitDescription(");
        assertTrue(at > 0);
        String body = src.substring(at, src.indexOf("\n    }\n", at));
        assertFalse(body.contains("leftoverBelow.setLayoutParams"));
        assertFalse(body.contains("getLayoutParams()"));
        assertTrue("it hides inside the box: GONE, no size", body.contains("View.GONE"));
        int ask = src.indexOf("private void askDescription(");
        String asking = src.substring(ask, src.indexOf("\n    }\n", ask));
        assertFalse(asking.contains("setLayoutParams"));
        assertTrue("asked once per item", asking.contains("descriptionFor"));
    }

    /** ⋮'s Picture row: a screen showing a picture gets it, after volume; nothing else changes. */
    @Test public void aScreensPictureRowComesAfterItsVolume() {
        NowPlayingFrame.More m = new NowPlayingFrame.More();
        m.screen = true; m.power = true; m.volume = true; m.picture = true;
        assertEquals(Arrays.asList("stop-home", "power", "volume-down", "volume-up", "picture", "search"), NowPlayingFrame.moreRows(m));
        m.picture = false;
        assertFalse(NowPlayingFrame.moreRows(m).contains("picture"));
    }

    @Test public void theFitCyclesFitZoomFillAndWordsThem() {
        assertEquals("zoom", NowPlayingFrame.nextFit(null));
        assertEquals("zoom", NowPlayingFrame.nextFit("fit"));
        assertEquals("fill", NowPlayingFrame.nextFit("zoom"));
        assertEquals("fit", NowPlayingFrame.nextFit("fill"));
        assertEquals("Fit", NowPlayingFrame.fitWord(null));
        assertEquals("Zoom", NowPlayingFrame.fitWord("zoom"));
        assertEquals("Fill", NowPlayingFrame.fitWord("fill"));
    }

    /** A screen's channels open from a long press on its volume control, never from a ⋮ row. */
    @Test public void moreHasNoSoundRow() {
        NowPlayingFrame.More m = more(true, false, false, false, false);
        m.volume = true;
        assertEquals(Arrays.asList("stop-home", "volume-down", "volume-up", "search"), NowPlayingFrame.moreRows(m));
    }
}
