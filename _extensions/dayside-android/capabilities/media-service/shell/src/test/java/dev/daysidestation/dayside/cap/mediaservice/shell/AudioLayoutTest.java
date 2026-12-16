package dev.daysidestation.dayside.cap.mediaservice.shell;

import static org.junit.Assert.*;

import java.util.Arrays;
import java.util.List;

import org.junit.Test;

/**
 * Phone 374, the owner: "your design abstraction is poor". One audio layout for every item without a moving
 * picture; the kind picks only its slots and words. Every audio kind must be in this table: adding one fails here
 * until it is mapped.
 */
public class AudioLayoutTest {
    /** {kind, icon row, ±skips}. */
    private static final Object[][] TABLE = {
            { NowPlayingFrame.AudioKind.MUSIC, Arrays.asList("queue", "shuffle", "repeat", "move"), false },
            { NowPlayingFrame.AudioKind.POEMS, Arrays.asList("queue", "speed", "text", "move"), true },
            { NowPlayingFrame.AudioKind.BOOK, Arrays.asList("queue", "speed", "move"), true },
            { NowPlayingFrame.AudioKind.TALKS, Arrays.asList("queue", "speed", "move"), true },
            { NowPlayingFrame.AudioKind.SCRIPTURE, Arrays.asList("queue", "speed", "text", "move"), true },
            { NowPlayingFrame.AudioKind.EPISODE, Arrays.asList("queue", "speed", "move"), true },
    };

    @Test public void everyAudioKindIsMapped() {
        assertEquals("every audio kind has its row in this table", NowPlayingFrame.AudioKind.values().length, TABLE.length);
    }

    /** The same geometry for every kind: the rows, the centred stack, the cover's side, the reserved block. */
    @Test public void oneGeometryForEveryKind() {
        int d = 3;
        List<String> rows = NowPlayingFrame.audioRows(NowPlayingFrame.AudioKind.MUSIC);
        int reserved = NowPlayingFrame.musicStackPx(57, 48, 83, 66, d);
        for (Object[] row : TABLE) {
            NowPlayingFrame.AudioKind k = (NowPlayingFrame.AudioKind) row[0];
            assertEquals(k + ": the same rows", rows, NowPlayingFrame.audioRows(k));
            assertTrue(k + ": centred", NowPlayingFrame.audioCentred(k));
            // 373's real frame: the cover is 227 dp and no slack is left.
            int side = Presentation.stackHeight(360 * d, MediaShape.INSET_DP * d, (720 - 86) * d, (16 + 111 + 20 + 248) * d, 12 * d, 1f);
            assertTrue(k + ": cover", side >= 225 * d);
            // The block is reserved the same, whatever lines the kind fills: no first-draw shift.
            assertEquals(k + ": reserved", reserved, NowPlayingFrame.musicStackPx(57, 48, 83, 66, d));
            assertEquals(k + ": the waveform", true, NowPlayingFrame.audioWaveform(k));
        }
        assertEquals(Arrays.asList("header", "media", "context", "section", "title", "person", "status", "bar", "times", "transport", "icon-row"), rows);
    }

    /** Only the slots differ: the icon row (Move always, never more than four) and the ±skips. */
    @Test public void onlyTheSlotsDiffer() {
        for (Object[] row : TABLE) {
            NowPlayingFrame.AudioKind k = (NowPlayingFrame.AudioKind) row[0];
            boolean text = k == NowPlayingFrame.AudioKind.POEMS || k == NowPlayingFrame.AudioKind.SCRIPTURE;
            List<String> slots = NowPlayingFrame.audioSlots(k, text);
            assertEquals(k.name(), row[1], slots);
            assertTrue(k + ": Move", slots.contains("move"));
            assertTrue(slots.size() <= 4);
            assertEquals(k + ": skips", row[2], NowPlayingFrame.audioJumps(k));
        }
        assertTrue("a text item of any kind has its Text slot",
                NowPlayingFrame.audioSlots(NowPlayingFrame.AudioKind.BOOK, true).contains("text"));
        assertFalse("music without words: lyrics go in ⋮", NowPlayingFrame.audioSlots(NowPlayingFrame.AudioKind.MUSIC, false).contains("text"));
        // A hymn (music with words from home, 2026-12-16): Text takes Repeat's slot, and Repeat is a ⋮ row.
        assertEquals(Arrays.asList("queue", "shuffle", "text", "move"), NowPlayingFrame.audioSlots(NowPlayingFrame.AudioKind.MUSIC, true));
        NowPlayingFrame.More m = new NowPlayingFrame.More();
        m.session = true;
        m.iconRow = true;
        m.repeatInMore = true;
        assertTrue("a hymn's Repeat is in ⋮", NowPlayingFrame.moreRows(m).contains("repeat"));
        m.repeatInMore = false;
        assertFalse("music's Repeat is in its row, not ⋮", NowPlayingFrame.moreRows(m).contains("repeat"));
    }

    /** The kind from what the app knows: the face, then the lexicon's kind. */
    @Test public void theKindFromTheFaceAndTheLexicon() {
        assertEquals(NowPlayingFrame.AudioKind.EPISODE, NowPlayingFrame.audioKind(NowPlayingFrame.Face.EPISODE, dev.daysidestation.dayside.shellkit.Lexicon.Kind.COURSE));
        assertEquals(NowPlayingFrame.AudioKind.MUSIC, NowPlayingFrame.audioKind(NowPlayingFrame.Face.MUSIC, dev.daysidestation.dayside.shellkit.Lexicon.Kind.ALBUM));
        assertEquals(NowPlayingFrame.AudioKind.POEMS, NowPlayingFrame.audioKind(NowPlayingFrame.Face.SPOKEN, dev.daysidestation.dayside.shellkit.Lexicon.Kind.POEMS));
        assertEquals(NowPlayingFrame.AudioKind.POEMS, NowPlayingFrame.audioKind(NowPlayingFrame.Face.MUSIC, dev.daysidestation.dayside.shellkit.Lexicon.Kind.POEMS));
        assertEquals(NowPlayingFrame.AudioKind.SCRIPTURE, NowPlayingFrame.audioKind(NowPlayingFrame.Face.SPOKEN, dev.daysidestation.dayside.shellkit.Lexicon.Kind.SCRIPTURE));
        assertEquals(NowPlayingFrame.AudioKind.TALKS, NowPlayingFrame.audioKind(NowPlayingFrame.Face.SPOKEN, dev.daysidestation.dayside.shellkit.Lexicon.Kind.TALKS));
        assertEquals(NowPlayingFrame.AudioKind.BOOK, NowPlayingFrame.audioKind(NowPlayingFrame.Face.SPOKEN, dev.daysidestation.dayside.shellkit.Lexicon.Kind.UNKNOWN));
    }

    /** A poem with art shows the art on open: the text is opened from its slot, never instead of the cover. */
    @Test public void aPoemOpensOnItsCover() {
        assertEquals(TextStage.Open.COVER, TextStage.Rules.opening("poem", null, false));
        assertEquals(TextStage.Open.COVER, TextStage.Rules.opening("scripture", "text", false));
    }

    /** No pill over the art, and the activity builds its row from audioSlots. */
    @Test public void theActivityUsesTheTable() throws Exception {
        String src = new String(java.nio.file.Files.readAllBytes(java.nio.file.Paths.get(
                "src/main/java/dev/daysidestation/dayside/cap/mediaservice/shell/NowPlayingActivity.java")), java.nio.charset.StandardCharsets.UTF_8);
        assertTrue(src.contains("NowPlayingFrame.audioSlots("));
        assertTrue(src.contains("NowPlayingFrame.audioJumps("));
        assertFalse("no badge over the art", src.contains("lyricsBadge.setVisibility((lyricsBadgeShown || textBadgeShown)"));
    }

    /**
     * Phone 374's settled frame: header to 86, cover 98+203, block 333+111, bar 472, bottom row to 720. The cover
     * left 32 dp over the block and 28 under it (16 and 20 doubled by the deck's padding and the seek row's margin).
     * With the gaps once each the cover takes all of it: 227, the block at 341, the bar where it was.
     */
    @Test public void phone374sCoverTakesAllTheSlack() {
        int d = 3, headerEnd = 86, rowEnd = 720, block = 111, bar = 472;
        int controls = rowEnd - bar;
        int deck = NowPlayingFrame.audioDeckPx(block * d, controls * d, d);
        assertEquals((16 + 111 + 20 + 248) * d, deck);
        int side = Presentation.stackHeight(360 * d, MediaShape.INSET_DP * d, (rowEnd - headerEnd) * d, deck, 12 * d, 1f);
        assertEquals(227 * d, side);
        int coverTop = headerEnd + 12, blockTop = coverTop + side / d + NowPlayingFrame.MUSIC_UNDER_COVER_DP;
        assertEquals(341, blockTop);
        assertEquals("no band over the bar", bar, blockTop + block + NowPlayingFrame.MUSIC_OVER_BAR_DP);
    }

    /** Each gap is drawn once: the deck's padding is the cover gap, the status slot the bar gap. */
    @Test public void theGapsAreNotDoubled() throws Exception {
        String src = new String(java.nio.file.Files.readAllBytes(java.nio.file.Paths.get(
                "src/main/java/dev/daysidestation/dayside/cap/mediaservice/shell/NowPlayingActivity.java")), java.nio.charset.StandardCharsets.UTF_8);
        assertTrue(src.contains("dp(NowPlayingFrame.MUSIC_UNDER_COVER_DP) - deck.getPaddingTop()"));
        assertTrue(src.contains("int seekTop = audio ? 0 :"));
    }

    /**
     * Phone 374's first draw called the poem music and reserved 101 dp, then 111 when the names came: the block
     * is reserved by role at each role's own style, and the face comes from the queue item before the names.
     */
    @Test public void theFirstDrawIsTheSettledDraw() throws Exception {
        String src = new String(java.nio.file.Files.readAllBytes(java.nio.file.Paths.get(
                "src/main/java/dev/daysidestation/dayside/cap/mediaservice/shell/NowPlayingActivity.java")), java.nio.charset.StandardCharsets.UTF_8);
        assertFalse("never the lines by position", src.contains("lh[i] = ((TextView) block.getChildAt(i)).getLineHeight()"));
        assertTrue(src.contains("roleLineHeight(NowPlayingFrame.TITLE_SP, true)"));
        assertFalse("never music for want of the names", src.contains("detailFace == null ? NowPlayingFrame.Face.MUSIC"));
        assertTrue(src.contains("NowPlayingFrame.face(isVideo(), false, longForm())"));
    }

    /** The speed slot is an icon slot (phone 374: a filled 64 dp tile): 48 dp, no fill, the rate drawn as the glyph. */
    @Test public void theSpeedSlotIsAnIconSlot() throws Exception {
        String src = new String(java.nio.file.Files.readAllBytes(java.nio.file.Paths.get(
                "src/main/java/dev/daysidestation/dayside/cap/mediaservice/shell/NowPlayingActivity.java")), java.nio.charset.StandardCharsets.UTF_8);
        assertFalse(src.contains("addView(speedButton, new FrameLayout.LayoutParams(dp(64)"));
        assertTrue(src.contains("addView(speedButton, new FrameLayout.LayoutParams(dp(48), dp(48), Gravity.CENTER))"));
        String paint = src.substring(src.indexOf("private void paintChip("), src.indexOf("\n    }\n", src.indexOf("private void paintChip(")));
        assertTrue("the icon row's speed is a glyph: no fill", paint.contains("v.setBackground(null)"));
        assertTrue(paint.contains("NowPlayingFrame.SPEED_GLYPH_SP"));
    }
}
