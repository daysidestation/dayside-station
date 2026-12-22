package dev.daysidestation.dayside.cap.mediaservice.shell;

import static org.junit.Assert.*;

import java.util.Arrays;
import java.util.List;

import org.junit.Test;

import dev.daysidestation.dayside.shellkit.Lexicon;

/**
 * The playback options sheet (phone 370: "poor use of space"): one order row, a notched speed slider, a notched
 * quality slider and an Audio only switch, compact enough to see whole without scrolling.
 */
public class HowSheetTest {
    /** Quality's notches are fixed resolutions only, lowest at the left to highest at the right; never Auto, never Audio only. */
    @Test public void qualityNotchesAreFixedResolutionsLowToHigh() {
        List<String> offered = Arrays.asList("audio", "240", "720", "auto", "1080", "480", "360");
        assertEquals(Arrays.asList("240", "360", "480", "720", "1080"), HowSheet.qualityNotches(offered));
        assertTrue(HowSheet.offersAudio(offered));
        assertFalse(HowSheet.offersAudio(Arrays.asList("auto", "720")));
        assertEquals(Arrays.asList(), HowSheet.qualityNotches(Arrays.asList("audio", "auto")));
        assertEquals("a rung between notches sits at the nearest", 1, HowSheet.nearestNotch(Arrays.asList("360", "720", "1080"), "800"));
        assertEquals(-1, HowSheet.nearestNotch(Arrays.asList("360"), ""));
    }

    /** The saved quality maps to {audioOnly, auto, fixed} and back without changing what is stored. */
    @Test public void theSavedQualityMapsBothWays() {
        HowSheet.Quality auto = HowSheet.Quality.from("auto");
        assertTrue(auto.auto);
        assertFalse(auto.audioOnly);
        assertEquals("auto", auto.stored());
        assertTrue(HowSheet.Quality.from(null).auto);
        assertEquals("auto", HowSheet.Quality.from("").stored());
        HowSheet.Quality fixed = HowSheet.Quality.from("720p");
        assertFalse(fixed.auto);
        assertEquals("720", fixed.fixed);
        assertEquals("720", fixed.stored());
        HowSheet.Quality audio = HowSheet.Quality.from("audio");
        assertTrue(audio.audioOnly);
        assertEquals("audio", audio.stored());
        assertEquals("audio off with nothing before it is Auto", "auto", audio.audio(false).stored());
    }

    /** Audio only disables the Auto switch and the slider; both keep their values and come back. */
    @Test public void audioOnlyDisablesBothAndRestoresThem() {
        HowSheet.Quality q = HowSheet.Quality.from("480");
        assertTrue(q.autoEnabled());
        assertTrue(q.sliderEnabled());
        q.audio(true);
        assertEquals("audio", q.stored());
        assertFalse(q.autoEnabled());
        assertFalse(q.sliderEnabled());
        assertEquals("480", q.fixed);
        assertEquals("480", q.audio(false).stored());
        q.auto(true, "720");
        q.audio(true);
        assertEquals("auto", q.audio(false).stored());
    }

    /** Auto on: the slider is disabled and its thumb follows what Auto plays; off: the slider starts there and saves it. */
    @Test public void autoIsAStateAndTheSliderFollowsIt() {
        List<String> n = Arrays.asList("360", "480", "720", "1080");
        HowSheet.Quality q = HowSheet.Quality.from("auto");
        assertFalse(q.sliderEnabled());
        assertEquals(2, q.thumb(n, "720"));
        assertEquals("unknown live: the top notch", 3, q.thumb(n, ""));
        assertEquals("Auto · 720", q.value("720"));
        assertEquals("Auto", q.value(""));
        assertEquals("720", q.auto(false, "720").stored());
        assertTrue(q.sliderEnabled());
        assertEquals("Auto off with nothing known takes the top notch", "1080",
                HowSheet.Quality.from("auto").auto(false, "", n).stored());
        assertEquals("720p", q.value("480"));
        assertEquals(2, q.thumb(n, "480"));
        // A tap on the dimmed slider while Auto is on turns Auto off and takes the tapped notch.
        HowSheet.Quality tapped = HowSheet.Quality.from("auto");
        assertEquals("480", tapped.pick("480").stored());
        assertFalse(tapped.auto);
        // While audio only is on, a pick does nothing.
        HowSheet.Quality muted = HowSheet.Quality.from("audio");
        assertEquals("audio", muted.pick("720").stored());
        assertEquals("Quality, Auto, 720p", HowSheet.Quality.from("auto").spoken("720"));
        assertEquals("Quality, 480p", HowSheet.Quality.from("480").spoken("720"));
    }

    /** Speed's notches: SpeedSteps' presets, 1× to 2× in quarters; a rate between them sits at the nearest and says itself. */
    @Test public void speedNotchesAndTheirWords() {
        assertArrayEquals("SpeedSteps' presets", SpeedSteps.PRESETS, HowSheet.SPEEDS, 0.001f);
        assertEquals(6, HowSheet.speedNotch(2f));
        assertEquals(2, HowSheet.speedNotch(1f));
        assertEquals(3, HowSheet.speedNotch(1.3f));
        assertEquals(8, HowSheet.speedNotch(3f));
        assertEquals(0, HowSheet.speedNotch(0.5f));
        assertEquals("2×", HowSheet.speedValue(2f));
        assertEquals("1.3×", HowSheet.speedValue(1.3f));
        assertEquals("Speed, 2 times", HowSheet.speedSpoken(2f));
        assertEquals("Speed, normal", HowSheet.speedSpoken(1f));
        // Not 1×: marked as the play button marks it (its indicator, ItemPage.speedNote).
        assertTrue(HowSheet.speedMarked(2f));
        assertFalse(HowSheet.speedMarked(1f));
    }

    /** One order row: a course says "In order" with the lexicon's reason, a shuffleable collection a switch. */
    @Test public void theOrderRowIsOneRow() {
        HowSheet.Order course = HowSheet.order(false, HomeWords.COURSE.words());
        assertFalse(course.toggle);
        assertEquals("Order", course.label);
        assertEquals("In order", course.value);
        assertEquals("Courses play in order", course.reason);
        HowSheet.Order show = HowSheet.order(true, HomeWords.SHOW.words());
        assertTrue(show.toggle);
        assertEquals("Shuffle", show.label);
        assertEquals("", show.reason);
        assertEquals("home's words, no order of their own", "Plays in order", HowSheet.order(false, HomeWords.SHOW.words()).reason);
    }

    /** Before home has said what the page is, the sheet offers no Shuffle and claims no order. */
    @Test public void withNoWordsThereIsNoOrderRow() {
        assertNull(HowSheet.order(false, Lexicon.DEFAULT));
        assertNull(HowSheet.order(false, null));
        assertTrue("a page that offers Shuffle whatever its words", HowSheet.order(true, Lexicon.DEFAULT).toggle);
    }

    /** The whole sheet for a course (no shuffle, video quality) is under 45 % of a 780 dp screen at 3.0 density. */
    @Test public void theCourseSheetFitsUnder45PercentOfTheScreen() {
        int d = 3;
        int content = HowSheet.contentDp(true, true) * d;
        assertTrue(content + " px", content < Math.round(0.45f * 780 * d));
        // Without quality (an audiobook) it is shorter still.
        assertTrue(HowSheet.contentDp(false, false) < HowSheet.contentDp(true, true));
        // Each section's height (title, speed, quality and its state, the chips), as sheet.frame logs them (phone 387).
        assertEquals(Arrays.asList(40, 92, 90, 48), HowSheet.sectionsDp(true, true));
        assertEquals(40 + 92 + 90 + 48 + 3 * 8, HowSheet.contentDp(true, true));
    }
}
