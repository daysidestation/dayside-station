package dev.daysidestation.dayside.cap.mediaservice.shell;

import static org.junit.Assert.*;

import dev.daysidestation.dayside.shellkit.MediaFacts;

import org.json.JSONObject;
import org.junit.Test;

/** The media box's shape comes from what is shown, never from the layout mode (phone 371). */
public class MediaShapeTest {
    /** Each kind's default shape, before any picture loads. */
    @Test public void everyKindHasADefaultShape() {
        assertEquals(MediaShape.Shape.LANDSCAPE, MediaShape.defaultShape(MediaShape.Kind.TV_EPISODE));
        assertEquals(MediaShape.Shape.LANDSCAPE, MediaShape.defaultShape(MediaShape.Kind.COURSE_LESSON));
        assertEquals(MediaShape.Shape.LANDSCAPE, MediaShape.defaultShape(MediaShape.Kind.FILM));
        assertEquals(MediaShape.Shape.LANDSCAPE, MediaShape.defaultShape(MediaShape.Kind.CLIP));
        assertEquals(MediaShape.Shape.LANDSCAPE, MediaShape.defaultShape(MediaShape.Kind.SESSION));
        assertEquals(MediaShape.Shape.SQUARE, MediaShape.defaultShape(MediaShape.Kind.TRACK));
        assertEquals(MediaShape.Shape.SQUARE, MediaShape.defaultShape(MediaShape.Kind.AUDIOBOOK));
        assertEquals(MediaShape.Shape.SQUARE, MediaShape.defaultShape(MediaShape.Kind.TALK));
        assertEquals(MediaShape.Shape.NONE, MediaShape.defaultShape(MediaShape.Kind.TEXT));
    }

    /** Width over height into its bucket; a vertical one only for video. */
    @Test public void everyRatioHasABucket() {
        assertEquals(MediaShape.Shape.LANDSCAPE, MediaShape.bucket(16f / 9f, true));
        assertEquals(MediaShape.Shape.LANDSCAPE, MediaShape.bucket(1.3f, false));
        assertEquals(MediaShape.Shape.SQUARE, MediaShape.bucket(1f, false));
        assertEquals(MediaShape.Shape.SQUARE, MediaShape.bucket(1.1f, false));
        assertEquals(MediaShape.Shape.SQUARE, MediaShape.bucket(0.9f, false));
        assertEquals("between square and landscape: the nearer", MediaShape.Shape.SQUARE, MediaShape.bucket(1.15f, false));
        assertEquals(MediaShape.Shape.LANDSCAPE, MediaShape.bucket(1.25f, false));
        assertEquals(MediaShape.Shape.TALL, MediaShape.bucket(2f / 3f, false));
        assertEquals(MediaShape.Shape.TALL, MediaShape.bucket(0.8f, false));
        assertEquals("a tall cover is tall, never vertical video", MediaShape.Shape.TALL, MediaShape.bucket(0.5f, false));
        assertEquals(MediaShape.Shape.VERTICAL, MediaShape.bucket(9f / 16f, true));
        assertEquals(MediaShape.Shape.NONE, MediaShape.bucket(0f, true));
    }

    /** An audio item's box is square (height over width 1); a landscape one is clamped 16:9 to 2.39:1. */
    @Test public void theBoxRatio() {
        assertEquals(1f, MediaShape.boxRatio(MediaShape.Shape.SQUARE, 0f), 0.001f);
        assertEquals(1f, MediaShape.boxRatio(MediaShape.Shape.NONE, 0f), 0.001f);
        assertEquals(9f / 16f, MediaShape.boxRatio(MediaShape.Shape.LANDSCAPE, 0f), 0.001f);
        assertEquals("taller than 16:9 is clamped", 9f / 16f, MediaShape.boxRatio(MediaShape.Shape.LANDSCAPE, 4f / 3f), 0.001f);
        assertEquals("wider than 2.39:1 is clamped", 1f / 2.39f, MediaShape.boxRatio(MediaShape.Shape.LANDSCAPE, 3f), 0.001f);
        assertEquals(1f / 2f, MediaShape.boxRatio(MediaShape.Shape.LANDSCAPE, 2f), 0.001f);
        assertEquals(1.5f, MediaShape.boxRatio(MediaShape.Shape.TALL, 2f / 3f), 0.001f);
        assertTrue(MediaShape.inset(MediaShape.Shape.SQUARE));
        assertTrue(MediaShape.inset(MediaShape.Shape.TALL));
        assertFalse(MediaShape.inset(MediaShape.Shape.LANDSCAPE));
    }

    /** A loaded picture whose shape differs from its box is fitted inside it with a fill; the box never reshapes. */
    @Test public void aMismatchIsFittedWithAFill() {
        assertFalse(MediaShape.fitWithFill(1f, 1f));
        assertFalse(MediaShape.fitWithFill(1f, 1.04f));
        assertTrue("a square cover in a landscape box", MediaShape.fitWithFill(16f / 9f, 1f));
        assertTrue("a tall cover in a square box", MediaShape.fitWithFill(1f, 2f / 3f));
        assertFalse("unknown: nothing to fill", MediaShape.fitWithFill(1f, 0f));
    }

    @Test public void homesShapeIsReadByName() {
        assertEquals(MediaShape.Shape.TALL, MediaShape.named("tall"));
        assertEquals(MediaShape.Shape.VERTICAL, MediaShape.named("vertical"));
        assertEquals(MediaShape.Shape.LANDSCAPE, MediaShape.named("landscape"));
        assertEquals(MediaShape.Shape.SQUARE, MediaShape.named("square"));
        assertEquals(MediaShape.Shape.NONE, MediaShape.named(""));
        assertEquals(MediaShape.Shape.NONE, MediaShape.named("round"));
        assertEquals(MediaShape.Shape.NONE, MediaShape.named(null));
        assertEquals("a JSON null, however it is read", MediaShape.Shape.NONE, MediaShape.named("null"));
        assertEquals(MediaShape.Shape.NONE, MediaShape.named(MediaFacts.decode("{\"terms\":{},\"shape\":null}").shape()));
    }

    private static MediaFacts facts(String kind, String shape) throws Exception {
        return MediaFacts.of(new JSONObject().put("terms", new JSONObject().put("kind", kind)).put("shape", shape));
    }

    private static MediaShape.Shape home(String kind, String shape) throws Exception { return MediaShape.ofHome(facts(kind, shape), true, false); }

    /** Each kind's picture as home describes it, before it loads. */
    @Test public void aVideosBoxIsHomes() throws Exception {
        assertEquals("an episode's still", MediaShape.Shape.LANDSCAPE, home("show", "landscape"));
        assertEquals("an episode with no still shows its season's poster", MediaShape.Shape.TALL, home("show", "tall"));
        assertEquals("a lesson", MediaShape.Shape.LANDSCAPE, home("course", "landscape"));
        assertEquals("a session", MediaShape.Shape.LANDSCAPE, home("sessions", "landscape"));
        assertEquals("a clip held upright", MediaShape.Shape.VERTICAL, home("clip", "vertical"));
        assertEquals("a square clip", MediaShape.Shape.SQUARE, home("clip", "square"));
    }

    /** What home says for a whole kind without looking at the picture is not the picture's shape. */
    @Test public void aKindsGuessIsNotAShape() throws Exception {
        assertEquals("a film may have a frame of itself for a poster", MediaShape.Shape.NONE, home("film", "tall"));
        assertEquals("a film whose picture was measured", MediaShape.Shape.LANDSCAPE, home("film", "landscape"));
        assertEquals("a kind home does not know", MediaShape.Shape.NONE, home("unknown", "square"));
        assertEquals(MediaShape.Shape.LANDSCAPE, home("unknown", "landscape"));
        assertEquals(MediaShape.Shape.NONE, MediaShape.ofHome(MediaFacts.NONE, true, false));
    }

    @Test public void aBackdropIsLandscapeAndAudioIsNeverShapedByHome() throws Exception {
        assertEquals(MediaShape.Shape.LANDSCAPE, MediaShape.ofHome(facts("film", "tall"), true, true));
        assertEquals(MediaShape.Shape.LANDSCAPE, MediaShape.ofHome(MediaFacts.NONE, true, true));
        for (String shape : new String[] { "tall", "landscape", "square" }) {
            assertEquals(MediaShape.Shape.NONE, MediaShape.ofHome(facts("book", shape), false, false));
        }
    }

    /** Facts that come late shape the box only while no picture is in it. */
    @Test public void lateFactsNeverReshapeAPicture() {
        MediaShape.Shape none = MediaShape.Shape.NONE, tall = MediaShape.Shape.TALL, wide = MediaShape.Shape.LANDSCAPE;
        assertEquals("the glyph is up: the box is right before the picture lands", wide, MediaShape.held(none, wide, false));
        assertEquals("a picture is up: the box stays its own", none, MediaShape.held(none, wide, true));
        assertEquals(tall, MediaShape.held(tall, wide, true));
        assertEquals("facts that say nothing take nothing away", tall, MediaShape.held(tall, none, false));
    }

    /** A picture of another shape than home said is shown whole in home's box; one of the same shape fills it. */
    @Test public void aPictureThatDisagreesIsFitted() {
        assertTrue("a poster where home said a still", MediaShape.disagrees(MediaShape.Shape.LANDSCAPE, 2f / 3f));
        assertTrue("a still where home said a poster", MediaShape.disagrees(MediaShape.Shape.TALL, 16f / 9f));
        assertFalse("an older still, cropped as ever", MediaShape.disagrees(MediaShape.Shape.LANDSCAPE, 4f / 3f));
        assertFalse(MediaShape.disagrees(MediaShape.Shape.TALL, 0.7f));
        assertFalse(MediaShape.disagrees(MediaShape.Shape.VERTICAL, 9f / 16f));
        assertFalse("home said nothing: the box is the picture's", MediaShape.disagrees(MediaShape.Shape.NONE, 2f / 3f));
        assertFalse("not measured", MediaShape.disagrees(MediaShape.Shape.TALL, 0f));
    }

    /** Now playing asks these, and a picture never changes a box home shaped, by its bucket or by its ratio. */
    @Test public void nowPlayingHoldsHomesShape() throws Exception {
        String np = new String(java.nio.file.Files.readAllBytes(java.nio.file.Paths.get(
                "src/main/java/dev/daysidestation/dayside/cap/mediaservice/shell/NowPlayingActivity.java")), java.nio.charset.StandardCharsets.UTF_8);
        assertTrue(np.contains("return homeShape != MediaShape.Shape.NONE ? homeShape : MediaShape.bucket(remoteArtWh, false);"));
        assertTrue(np.contains("homeShape = MediaShape.held(homeShape, says, !glyphShown);"));
        assertTrue(np.contains("private float boxArtWh() { return homeShape != MediaShape.Shape.NONE ? 0f : remoteArtWh; }"));
        assertFalse("the box's ratio is never the picture's own", np.contains("boxRatio(remoteArtWh)"));
        int late = np.indexOf("homeShape = MediaShape.held("), first = np.indexOf("homeShape = says;"), drawn = np.indexOf("if (seen != null) showArtwork(seen);");
        assertTrue("decided before a picture in memory is drawn", late > 0 && late < first && first < drawn);
    }

    /** The transport is symmetric: skips on both sides or neither; Next always has its place (dimmed when none). */
    @Test public void theTransportIsSymmetric() {
        for (MediaShape.Kind k : MediaShape.Kind.values()) {
            MediaShape.Transport t = MediaShape.transport(k);
            assertEquals(k.name(), t.back > 0, t.forward > 0);
            assertEquals(k.name() + ": prev and next together", t.prev, t.next);
        }
        assertEquals(0, MediaShape.transport(MediaShape.Kind.TRACK).back);
        assertTrue(MediaShape.transport(MediaShape.Kind.TRACK).next);
        assertEquals(15, MediaShape.transport(MediaShape.Kind.AUDIOBOOK).back);
        assertEquals(30, MediaShape.transport(MediaShape.Kind.AUDIOBOOK).forward);
        assertFalse("a film has no prev or next", MediaShape.transport(MediaShape.Kind.FILM).next);
    }

    /**
     * Phone 372, music on a 360 x 780 dp screen (3.0 px/dp): header ends at 86 dp, the player's foot at 720. The
     * cover takes what the fixed text stack and the deck leave, the text 16 dp under it and 20 dp over the bar.
     */
    @Test public void musicsCoverTakesTheRoom() {
        int d = 3;
        // Roboto's line height is about 1.17 em.
        int context = Math.round(14 * 1.17f * d), work = Math.round(12 * 1.17f * d), title = Math.round(22 * 1.17f * d),
                artist = Math.round(16 * 1.17f * d);
        int stack = NowPlayingFrame.musicStackPx(context, work, title, artist, d);
        assertEquals(context + work + 2 * title + artist + (4 + 2 + 4) * d, stack);
        int deck = NowPlayingFrame.MUSIC_UNDER_COVER_DP * d + stack + NowPlayingFrame.MUSIC_OVER_BAR_DP * d + 248 * d;
        int avail = (720 - 86 - NowPlayingFrame.GAP_UNDER_MEDIA_DP) * d;
        int side = Presentation.stackHeight(360 * d, MediaShape.INSET_DP * d, avail - deck, 0, 0, 1f);
        assertTrue("cover " + side / d + " dp", side >= 225 * d);
        assertEquals(16, NowPlayingFrame.MUSIC_UNDER_COVER_DP);
        assertEquals(20, NowPlayingFrame.MUSIC_OVER_BAR_DP);
        // A tall phone: width-capped at 328 dp, the slack split above the cover and under the deck.
        assertEquals(328 * d, Presentation.stackHeight(360 * d, MediaShape.INSET_DP * d, 2000 * d - deck, 0, 0, 1f));
    }

    /**
     * Phone 373's real frame (dp): header ends 86, the player's foot 720 (634 tall); the deck as measured on the
     * device: the block 111 + its 16 dp margin, the 20 dp status slot, bar to bottom row 248 (450 to 698). The cover
     * is then 227 dp, and with no width cap reached nothing is left for slack above it or under the deck.
     */
    @Test public void phone373sFrameGivesTheCoverItsRoom() {
        int d = 3;
        int player = (720 - 86) * d;
        int deck = (16 + 111 + 20 + 248) * d;
        int side = Presentation.stackHeight(360 * d, MediaShape.INSET_DP * d, player, deck, 12 * d, 1f);
        assertEquals(227 * d, side);
        assertTrue(side >= 225 * d);
        assertEquals("no slack", 0, player - (12 * d + side) - deck);
        // A taller phone: width-capped, the slack split by the player's centring.
        assertEquals(328 * d, Presentation.stackHeight(360 * d, 16 * d, (900 - 86) * d, deck, 12 * d, 1f));
    }

    /** Home's "tall" is said for what Plex files an item as, so a picture of another shape has the box; its other shapes hold. */
    @Test public void tallGivesWayToAPictureThatIsNot() throws Exception {
        for (String kind : new String[] { "clip", "course", "show" }) {
            MediaShape.Shape says = home(kind, "tall");
            assertEquals(kind + ": the box before the picture", MediaShape.Shape.TALL, says);
            assertEquals(kind + ": a frame of itself", MediaShape.Shape.NONE, MediaShape.settled(says, 16f / 9f));
            assertEquals(kind + ": a poster", MediaShape.Shape.TALL, MediaShape.settled(says, 2f / 3f));
        }
        assertEquals("not measured", MediaShape.Shape.TALL, MediaShape.settled(MediaShape.Shape.TALL, 0f));
        assertEquals("a poster set as an episode's still", MediaShape.Shape.LANDSCAPE, MediaShape.settled(MediaShape.Shape.LANDSCAPE, 2f / 3f));
        assertEquals(MediaShape.Shape.VERTICAL, MediaShape.settled(MediaShape.Shape.VERTICAL, 16f / 9f));
        assertEquals(MediaShape.Shape.NONE, MediaShape.settled(MediaShape.Shape.NONE, 16f / 9f));
    }

    /** A still more than 5 % wider than its box is shown whole over the fill; a narrower one fills it, cropped above and below. */
    @Test public void aWideStillIsFitted() {
        assertTrue("scope in home's 16:9 box", MediaShape.wider(0f, 2.39f));
        assertTrue("1.85:1 is 4 % wider: no", !MediaShape.wider(0f, 1.85f));
        assertTrue(MediaShape.wider(0f, 2f));
        assertFalse(MediaShape.wider(0f, 16f / 9f));
        assertFalse("an older still", MediaShape.wider(0f, 4f / 3f));
        assertFalse("the box is the picture's own", MediaShape.wider(2.2f, 2.2f));
        assertTrue("wider than any box", MediaShape.wider(3f, 3f));
        assertFalse(MediaShape.wider(0f, 0f));
        assertFalse("a poster", MediaShape.wider(0f, 2f / 3f));
    }

    /** The fill lies over the video's surface, so only art with no moving picture in its box has one. */
    @Test public void onlyArtWithoutAMovingPictureIsFitted() throws Exception {
        String np = new String(java.nio.file.Files.readAllBytes(java.nio.file.Paths.get(
                "src/main/java/dev/daysidestation/dayside/cap/mediaservice/shell/NowPlayingActivity.java")), java.nio.charset.StandardCharsets.UTF_8);
        assertTrue(np.contains("boolean artBox = pictureArt && (remote() || audioOnlyHere());"));
        assertTrue(np.contains("boolean other = artBox && (MediaShape.disagrees(homeShape, wh) || MediaShape.wider(boxArtWh(), wh));"));
    }

    /** A swipe draws the next picture in the next item's box: decided from that item before anything is drawn. */
    @Test public void aSwipedPictureHasItsOwnBox() throws Exception {
        String np = new String(java.nio.file.Files.readAllBytes(java.nio.file.Paths.get(
                "src/main/java/dev/daysidestation/dayside/cap/mediaservice/shell/NowPlayingActivity.java")), java.nio.charset.StandardCharsets.UTF_8);
        int at = np.indexOf("private void showIncoming(MediaItem item)");
        assertTrue(at > 0);
        String body = np.substring(at, np.indexOf("shownArtwork = null;", at));
        int measured = body.indexOf("remoteArtWh = 0f;"), shape = body.indexOf("homeShape = MediaShape.ofHome(NodeItems.media(item), video, remoteArtBackdrop);");
        int drawn = body.indexOf("showArtwork(seen)");
        assertTrue(measured > 0 && shape > 0 && measured < drawn && shape < drawn);
    }

    /** Audio only turned on for the item playing draws its picture again: its box is then the picture's. */
    @Test public void audioOnlyIsAnotherDrawing() throws Exception {
        String np = new String(java.nio.file.Files.readAllBytes(java.nio.file.Paths.get(
                "src/main/java/dev/daysidestation/dayside/cap/mediaservice/shell/NowPlayingActivity.java")), java.nio.charset.StandardCharsets.UTF_8);
        assertTrue(np.contains("+ \"|\" + textItem + \"|\" + audioOnlyHere();"));
    }
}
