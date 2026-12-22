package dev.daysidestation.dayside.cap.mediaservice.shell;

import dev.daysidestation.dayside.shellkit.Lexicon;
import dev.daysidestation.dayside.shellkit.MediaFacts;
import dev.daysidestation.dayside.shellkit.Relations;
import dev.daysidestation.dayside.shellkit.ScreenSnapshot;
import dev.daysidestation.dayside.shellkit.ShareRef;

import static org.junit.Assert.*;

import androidx.media3.common.MediaMetadata;

import org.json.JSONObject;
import org.junit.Test;

/** A controlled screen's item says what the phone's own player says of the same item: both read one block. */
public class ScreenWordsTest {
    private static String block(String kind, String collection, String unit, String place, String tree, String credits, String source) {
        return "{\"terms\":{\"kind\":\"" + kind + "\",\"collection\":\"" + collection + "\",\"unit\":\"" + unit + "\",\"units\":\"" + unit + "s\",\"parent\":\"" + collection + "\""
                + (place.isEmpty() ? "" : ",\"ordinal\":\"" + place + "\"") + "},\"relations\":{\"tree\":[" + tree + "],\"credits\":[" + credits + "]"
                + (source.isEmpty() ? "" : ",\"source\":" + source) + "}}";
    }

    private static String node(String kind, String id, String title) {
        return "{\"role\":\"parent\",\"kind\":\"" + kind + "\",\"id\":\"" + id + "\",\"title\":\"" + title + "\"}";
    }

    private static String maker(String label, String name) { return "{\"role\":\"maker\",\"label\":\"" + label + "\",\"name\":\"" + name + "\"}"; }

    /** {what, content id, format, block, its place, its collection, its unit, its makers, its first "Go to"}. */
    private static final String[][] ITEMS = {
            { "a film", "plex:1", "video", block("film", "film", "film", "1999", "", maker("Director", "Bo Lantern"), ""),
                    "1999", "this film", "film", "Bo Lantern", "" },
            { "an episode", "plex:2", "video", block("show", "show", "episode", "S1 E3", node("season", "plex:20", "Season 1"), "", ""),
                    "S1 E3", "this show", "episode", "", "View show" },
            { "a lesson", "plex:3", "video", block("course", "course", "lesson", "Lesson 2 of 31", node("season", "plex:30", "A Sample Course"), maker("Presenter", "Dee Harrow"), ""),
                    "Lesson 2 of 31", "this course", "lesson", "Dee Harrow", "View course" },
            { "a track", "plex:4", "audio", block("music", "album", "track", "Track 2 of 11", node("album", "plex:40", "A Sample Album"), maker("Artist", "Ada Quill"),
                    "{\"kind\":\"playlist\",\"id\":\"plex:9\",\"title\":\"Sunday\",\"ordinal\":3,\"count\":40}"),
                    "Track 2 of 11", "this album", "track", "Ada Quill", "View album" },
            { "an audiobook chapter", "plex:5", "audio", block("book", "book", "chapter", "Chapter 4 of 20", node("album", "plex:50", "A Sample Book"), maker("Author", "Mara Fenwick"), ""),
                    "Chapter 4 of 20", "this book", "chapter", "Mara Fenwick", "View book" },
            { "a poem", "readalong:poetry/sample/70", "readalong", block("poems", "poem collection", "poem", "Poem 70 of 74", node("collection", "readalong:poetry/sample", "Sample Poems"), maker("Poet", "Ada Quill"), ""),
                    "Poem 70 of 74", "this poem collection", "poem", "Ada Quill", "View poem collection" },
            { "a hymn", "singalong:hymn/140", "singalong", block("hymns", "hymnbook", "hymn", "Hymn 140", node("collection", "singalong:hymn", "Sample Hymnbook"), maker("Composer", "Cy Ember"), ""),
                    "Hymn 140", "this hymnbook", "hymn", "Cy Ember", "View hymnbook" },
            { "a talk", "talk:sample/3", "video", block("talks", "series", "talk", "Talk 3 of 33", node("collection", "talk:sample", "Sample Conference"), maker("Speaker", "Eve Marsh"), ""),
                    "Talk 3 of 33", "this series", "talk", "Eve Marsh", "View series" },
            { "a shared video", "plex:9", "hls_video", block("collection", "collection", "video", "", "", "", ""),
                    "", "this collection", "video", "", "" },
    };

    private static ScreenSnapshot.Entry onScreen(String id, String format, String media) throws Exception {
        return ScreenSnapshot.parse(new JSONObject("{\"ok\":true,\"status\":200,\"snapshot\":{\"state\":\"playing\",\"currentItem\":{\"contentId\":\"" + id
                + "\",\"format\":\"" + format + "\",\"title\":\"A\"" + (media.isEmpty() ? "" : ",\"media\":" + media) + "}}}")).currentEntry();
    }

    @Test public void aScreensItemSaysTheWordsThePhonesOwnItemDoes() throws Exception {
        for (String[] i : ITEMS) {
            // The phone's own item carries the block as this extra (NodeItems, from the payload's track).
            MediaFacts own = MediaFacts.decode(new JSONObject(i[3]).toString());
            MediaFacts screen = MediaFacts.decode((String) ScreenPlayer.factsExtra(onScreen(i[1], i[2], i[3])));
            for (MediaFacts f : new MediaFacts[] { own, screen }) {
                Lexicon.Words w = f.words();
                Relations r = f.relations();
                assertEquals(i[0], i[4], w.place);
                assertEquals(i[0], i[5], w.thisCollection());
                assertEquals(i[0], "Just this " + i[6], SpeedSteps.justThis(false, w));
                assertEquals(i[0], "Just this " + i[6], SpeedSteps.justThis(true, w));
                assertEquals(i[0], i[7], r.personLine());
                assertEquals(i[0], i[8], r.goTo().isEmpty() ? "" : r.goTo().get(0).label);
            }
            assertEquals(i[0], own.relations().sourceLine(), screen.relations().sourceLine());
        }
        assertEquals("From Sunday \u00B7 3 of 40", MediaFacts.decode(ITEMS[3][3]).relations().sourceLine());
    }

    @Test public void aScreenThatSaysNothingLeavesTheItemAsItWas() throws Exception {
        for (String format : new String[] { "video", "audio" }) {
            ScreenSnapshot.Entry e = onScreen("plex:1", format, "");
            assertNull(ScreenPlayer.factsExtra(e));
            assertNull(ScreenPlayer.stamp(e));
        }
    }

    // ── facts that come after their item ───────────────────────────────────────

    /** Media3 leaves the extras out of its comparison, so the facts change a compared value nothing draws. */
    @Test public void lateFactsAreAChangeAndTheSameFactsAreNot() throws Exception {
        for (String format : new String[] { "video", "audio" }) {
            ScreenSnapshot.Entry before = onScreen("plex:4", format, ""), after = onScreen("plex:4", format, ITEMS[3][3]), again = onScreen("plex:4", format, ITEMS[3][3]);
            assertNotEquals(metadata(before), metadata(after));
            assertEquals(metadata(after), metadata(again));
            assertNotEquals("other words, another change", metadata(after), metadata(onScreen("plex:4", format, ITEMS[4][3])));
        }
    }

    private static MediaMetadata metadata(ScreenSnapshot.Entry e) {
        return new MediaMetadata.Builder().setTitle(e.title).setStation(ScreenPlayer.stamp(e)).build();
    }

    private static ShareRef share() { return ShareRef.of("s7d4ae3b445c0", null, -1); }

    /** One field holds both stamps: neither a share's upgrade nor the facts hides a change of the other. */
    @Test public void theUpgradeAndTheFactsKeepTheirOwnPlace() throws Exception {
        ScreenSnapshot.Entry e = onScreen("plex:9", "video", ITEMS[8][3]);
        String facts = ScreenPlayer.stamp(e);
        e.share(share().withUpgrade(true, 0.5f));
        String both = ScreenPlayer.stamp(e);
        assertTrue(both, both.contains("hd:50") && both.contains(facts));
        e.share(share().withUpgrade(true, 0.6f));
        assertNotEquals(both, ScreenPlayer.stamp(e));
        e.share(share());
        assertEquals("the swap leaves the facts' own", facts, ScreenPlayer.stamp(e));
        ScreenSnapshot.Entry bare = onScreen("plex:9", "video", "");
        bare.share(share().withUpgrade(true, 0.5f));
        assertEquals("hd:50", ScreenPlayer.stamp(bare));
    }

    // ── what a row carries ─────────────────────────────────────────────────────

    /** The facts go with a row on both branches, a video's and any other's, beside the row's other extras. */
    @Test public void aRowCarriesItsFactsWhetherItIsAVideoOrNot() throws Exception {
        for (String[] i : ITEMS) {
            ScreenSnapshot.Entry e = onScreen(i[1], i[2], i[3]);
            java.util.Map<String, Object> x = ScreenPlayer.itemExtras(e);
            assertEquals(i[0], new JSONObject(i[3]).toString(), x.get(MediaFacts.EXTRA));
            assertEquals(i[0], e.video ? Boolean.TRUE : null, x.get(NodeItems.EXTRA_VIDEO));
            assertEquals(i[0], e.textKind.isEmpty() ? null : e.textKind, x.get(TextFields.EXTRA_TEXT));
        }
        assertTrue("both branches are here", onScreen("plex:1", "video", "").video && !onScreen("plex:4", "audio", "").video);
    }

    /** With no facts a video row still says it is one, and an audio row has no extras at all. */
    @Test public void aRowWithNoFactsCarriesNone() throws Exception {
        assertEquals(java.util.Collections.singletonMap(NodeItems.EXTRA_VIDEO, (Object) true), ScreenPlayer.itemExtras(onScreen("plex:1", "video", "")));
        assertTrue(ScreenPlayer.itemExtras(onScreen("plex:4", "audio", "")).isEmpty());
    }

    @Test public void aSharedVideoRowKeepsItsShare() throws Exception {
        ScreenSnapshot.Entry e = onScreen("plex:9", "video", ITEMS[8][3]);
        e.backdrop = "https://home.example/b.jpg";
        e.series = "{}";
        e.share(share().withUpgrade(true, 0.5f));
        java.util.Map<String, Object> x = ScreenPlayer.itemExtras(e);
        java.util.Map<String, Object> want = new java.util.HashMap<>();
        want.put(NodeItems.EXTRA_VIDEO, true);
        want.put(NodeItems.EXTRA_BACKDROP, "https://home.example/b.jpg");
        want.put(ShareRef.EXTRA_JOB, "s7d4ae3b445c0");
        want.put(ShareRef.EXTRA_UPGRADE, true);
        want.put(ShareRef.EXTRA_UPGRADE_PROGRESS, 0.5f);
        want.put(dev.daysidestation.dayside.shellkit.SeriesLine.EXTRA, "{}");
        want.put(MediaFacts.EXTRA, new JSONObject(ITEMS[8][3]).toString());
        assertEquals(want, x);
    }

    /** The player asks for every row on every state: a row's facts are written out once, and read the same each time. */
    @Test public void aRowsFactsAreWrittenOutOnce() throws Exception {
        for (String[] i : ITEMS) {
            ScreenSnapshot.Entry e = onScreen(i[1], i[2], i[3]);
            String first = ScreenPlayer.factsExtra(e), stamp = ScreenPlayer.stamp(e);
            assertEquals(i[0], new JSONObject(i[3]).toString(), first);
            assertEquals(i[0], "facts:" + Integer.toHexString(first.hashCode()), stamp);
            assertSame(i[0], first, ScreenPlayer.factsExtra(e));
            assertSame(i[0], first, ScreenPlayer.itemExtras(e).get(MediaFacts.EXTRA));
            assertEquals(i[0], stamp, ScreenPlayer.stamp(e));
        }
    }
}
