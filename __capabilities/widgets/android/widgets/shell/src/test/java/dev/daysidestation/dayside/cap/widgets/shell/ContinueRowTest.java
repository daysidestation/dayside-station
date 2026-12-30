package dev.daysidestation.dayside.cap.widgets.shell;

import static org.junit.Assert.*;

import org.json.JSONObject;
import org.junit.Test;

public class ContinueRowTest {
    /** The block the payload puts on a row (MediaBlock), for a unit and its kind. */
    private static JSONObject media(String kind, String unit) throws Exception {
        return new JSONObject().put("terms", new JSONObject().put("kind", kind).put("unit", unit).put("units", unit + "s"));
    }

    @Test public void aBooksRowSaysItsPartAndWhatIsLeftInTheBook() throws Exception {
        JSONObject row = new JSONObject().put("contentId", "plex:500").put("playContentId", "plex:502")
                .put("title", "Henry VI Part 3").put("subtitle", "William Shakespeare")
                .put("partIndex", 2).put("partCount", 5).put("playhead", 600).put("duration", 1500).put("remainingSec", 5400);
        assertEquals("William Shakespeare · Part 2 of 5 · 1 h 30 min left", ContinueRow.line(row));
        assertTrue(ContinueRow.grouped(row));
    }

    @Test public void aSingleItemSaysOnlyWhatIsLeftAndNeverItsTitleTwice() throws Exception {
        JSONObject row = new JSONObject().put("contentId", "plex:600").put("playContentId", "plex:600")
                .put("title", "Snakes").put("subtitle", "Snakes").put("playhead", 300).put("duration", 3000);
        assertEquals("45 min left", ContinueRow.line(row));
        assertFalse(ContinueRow.grouped(row));
    }

    @Test public void aRowWithNoKnownLengthStatesNoTimeLeft() throws Exception {
        JSONObject row = new JSONObject().put("contentId", "plex:700").put("playContentId", "plex:701")
                .put("title", "A Book").put("subtitle", "An Author").put("partIndex", 1).put("partCount", 2).put("playhead", 100).put("duration", 0);
        assertEquals("An Author · Part 1 of 2", ContinueRow.line(row));
        JSONObject single = new JSONObject().put("contentId", "plex:710").put("playContentId", "plex:710").put("title", "T").put("subtitle", "An Author");
        assertEquals("An Author", ContinueRow.line(single));
    }

    @Test public void theReviewRowCountsTheOlderItems() {
        assertEquals("", ContinueRow.reviewLabel(0));
        assertEquals("Review 1 older item", ContinueRow.reviewLabel(1));
        assertEquals("Review 3 older items", ContinueRow.reviewLabel(3));
    }

    @Test public void aTextCollectionSaysItsChapterAsThePayloadWordsIt() throws Exception {
        JSONObject row = new JSONObject().put("title", "Alma").put("subtitle", "Book of Mormon").put("partIndex", 32).put("partCount", 63)
                .put("remainingSec", 90_000).put("textLine", "Chapter 32 of 63 · 6 min left in chapter");
        assertEquals("Chapter 32 of 63 · 6 min left in chapter", ContinueRow.progress(row));
        assertEquals("Book of Mormon · Chapter 32 of 63 · 6 min left in chapter", ContinueRow.line(row));
    }

    /** A text collection's part is said in home's word: "Poem 70 of 74 · 1 min left in poem", never the row's own line. */
    @Test public void aPoemsLineIsInHomesWord() throws Exception {
        JSONObject row = new JSONObject().put("contentId", "text:poem/remedy").put("playContentId", "readalong:poetry/remedy/70")
                .put("title", "Remedy").put("textKind", "poem").put("partIndex", 70).put("partCount", 74)
                .put("playhead", 10).put("duration", 88).put("textLine", "Item 70 of 74 · stale words")
                .put("media", media("poems", "poem"));
        assertEquals("Poem 70 of 74 · 1 min left in poem", ContinueRow.progress(row));
        JSONObject talk = new JSONObject().put("contentId", "text:talk/2025/10").put("textKind", "talk").put("partIndex", 3)
                .put("partCount", 33).put("playhead", 0).put("duration", 480).put("media", media("talks", "talk"));
        assertEquals("Talk 3 of 33 · 8 min left in talk", ContinueRow.progress(talk));
        talk.put("media", media("talks", "lecture"));
        assertEquals("Lecture 3 of 33 · 8 min left in lecture", ContinueRow.progress(talk));
        talk.remove("media");
        assertEquals("no words from home", "Track 3 of 33 · 8 min left in track", ContinueRow.progress(talk));
    }

    private static JSONObject office() throws Exception {
        return new JSONObject().put("id", "fleet:office-tv").put("name", "Office Screen").put("shortName", "Office").put("preposition", "in");
    }

    /** A row left on another device names it at the end of the second line; Resume on this phone can move it here. */
    @Test public void aRowLeftOnAScreenSaysWhere() throws Exception {
        JSONObject row = new JSONObject().put("contentId", "plex:500").put("playContentId", "plex:502")
                .put("title", "Henry VI Part 3").put("subtitle", "William Shakespeare")
                .put("partIndex", 2).put("partCount", 5).put("playhead", 600).put("duration", 1500).put("remainingSec", 5400)
                .put("device", office()).put("deviceState", "paused");
        assertEquals("William Shakespeare · Part 2 of 5 · 1 h 30 min left · In office", ContinueRow.line(row));
        assertEquals("In office", ContinueRow.place(row));
        assertTrue(ContinueRow.leftElsewhere(row));
        assertEquals("office-tv", ContinueRow.targetOf(row));
        assertEquals("Office Screen", ContinueRow.targetNameOf(row));
        // The screen has it (paused): Resume on this phone is a move from there; the ids it may hold.
        assertTrue(ContinueRow.resumeHereMoves(row));
        assertEquals("plex:502,plex:500", ContinueRow.pullIds(row));
    }

    @Test public void yamlTrueIsOnAndAnIdleScreenIsAPlainResume() throws Exception {
        JSONObject row = new JSONObject().put("contentId", "plex:600").put("playContentId", "plex:600")
                .put("title", "Snakes").put("playhead", 300).put("duration", 3000)
                .put("device", new JSONObject().put("id", "fleet:yellow-room-tablet").put("shortName", "Piano").put("preposition", true))
                .put("deviceState", "idle");
        assertEquals("45 min left · On piano", ContinueRow.line(row));
        assertFalse(ContinueRow.resumeHereMoves(row));
        assertEquals("yellow-room-tablet", ContinueRow.targetOf(row));
        // A browser screen keeps its whole id (the screens list names it so).
        row.getJSONObject("device").put("id", "browser:abc");
        assertEquals("browser:abc", ContinueRow.targetOf(row));
    }

    @Test public void noDeviceIsTodaysRow() throws Exception {
        JSONObject row = new JSONObject().put("contentId", "plex:600").put("playContentId", "plex:600")
                .put("title", "Snakes").put("playhead", 300).put("duration", 3000);
        assertEquals("45 min left", ContinueRow.line(row));
        assertEquals("", ContinueRow.place(row));
        assertFalse(ContinueRow.leftElsewhere(row));
        assertFalse(ContinueRow.resumeHereMoves(row));
    }

    @Test public void aWatchingRowSaysWhereToo() throws Exception {
        JSONObject row = new JSONObject().put("contentId", "plex:5").put("subtitle", "S1 · E2 · 20 min left").put("device", office());
        assertEquals("S1 · E2 · 20 min left · In office", WatchingRows.line(row));
        assertEquals("In office", WatchingRows.line(new JSONObject().put("device", office())));
        assertEquals("Up next", WatchingRows.line(new JSONObject().put("subtitle", "Up next")));
    }

    // ── a tap opens the item's course or collection page, armed (owner, phone 369: "it opened the readalong. fail!") ──

    /** Remedy, left paused on the office TV: its poem collection's page, the button "Resume 70 · 1 min left" on Office. */
    @Test public void aPoemLeftOnTheOfficeOpensItsCollectionArmedOnOffice() throws Exception {
        JSONObject row = new JSONObject().put("id", "p:readalong:poetry/remedy/70").put("contentId", "text:poem/remedy")
                .put("playContentId", "readalong:poetry/remedy/70").put("title", "Remedy").put("subtitle", "Poems")
                .put("textKind", "poem").put("partIndex", 70).put("partCount", 74).put("playhead", 10).put("duration", 88)
                .put("art", "https://x/remedy.jpg").put("device", office()).put("deviceState", "paused").put("media", media("poems", "poem"));
        ContinueRow.Page p = ContinueRow.page(row, false);
        assertEquals("c:text:poem/remedy", p.parent);
        assertEquals("series", p.kind);
        assertEquals("Remedy", p.title);
        assertEquals("https://x/remedy.jpg", p.art);
        assertFalse(p.lookup);
        assertEquals("p:readalong:poetry/remedy/70", p.armId);
        assertEquals("home's word for the part (phone 378)", "Resume poem 70", p.armHead);
        assertEquals("the page has its words before it asks home", "poem", p.media.words().unit);
        assertEquals("1 min left", p.armTime);
        assertEquals("poem", p.armTextKind);
        assertEquals("office-tv", p.target);
        assertEquals("Office Screen", p.targetName);
    }

    /** Phone 377: Resume on this phone queues the collection from the poem on, not the poem alone. */
    @Test public void resumeHerePlaysThePartInItsList() throws Exception {
        JSONObject poem = new JSONObject().put("id", "p:readalong:poetry/remedy/70").put("contentId", "text:poem/remedy")
                .put("playContentId", "readalong:poetry/remedy/70").put("textKind", "poem");
        assertEquals("p:readalong:poetry/remedy/70|text:poem/remedy", ContinueRow.listPlayId(poem));
        JSONObject part = new JSONObject().put("id", "p:plex:502").put("contentId", "plex:500").put("playContentId", "plex:502");
        assertEquals("p:plex:502|plex:500", ContinueRow.listPlayId(part));
        JSONObject single = new JSONObject().put("id", "p:plex:600").put("contentId", "plex:600").put("playContentId", "plex:600");
        assertEquals("p:plex:600", ContinueRow.listPlayId(single));
        JSONObject listed = new JSONObject().put("id", "p:plex:901|plex:900").put("contentId", "plex:900").put("playContentId", "plex:901");
        assertEquals("p:plex:901|plex:900", ContinueRow.listPlayId(listed));
    }

    /** No device named: the chip is this phone. A scripture book opens its chapter grid. */
    @Test public void aScriptureBookLeftHereOpensItsBookOnThisPhone() throws Exception {
        JSONObject row = new JSONObject().put("id", "p:text:scripture/bom/alma/32").put("contentId", "text:scripture/bom/alma")
                .put("playContentId", "text:scripture/bom/alma/32").put("title", "Alma").put("textKind", "scripture")
                .put("partIndex", 32).put("partCount", 63).put("playhead", 60).put("duration", 420).put("media", media("scripture", "chapter"));
        ContinueRow.Page p = ContinueRow.page(row, false);
        assertEquals("c:text:scripture/bom/alma", p.parent);
        assertEquals("scripture-book", p.kind);
        assertEquals("Resume chapter 32", p.armHead);
        assertEquals("6 min left", p.armTime);
        assertEquals("local", p.target);
        assertEquals("", p.targetName);
    }

    /** An audiobook's part opens the book; a single item with no book of its own is looked up (its album). */
    @Test public void aBookPartOpensTheBookAndASingleItemIsLookedUp() throws Exception {
        JSONObject book = new JSONObject().put("id", "p:plex:502").put("contentId", "plex:500").put("playContentId", "plex:502")
                .put("title", "Henry VI Part 3").put("partIndex", 2).put("partCount", 5).put("playhead", 600).put("duration", 1500)
                .put("media", media("book", "chapter"));
        ContinueRow.Page p = ContinueRow.page(book, false);
        assertEquals("c:plex:500", p.parent);
        assertEquals("book", p.kind);
        assertFalse(p.lookup);
        assertEquals("Resume chapter 2", p.armHead);
        assertEquals("15 min left", p.armTime);
        // A row with no words from home (kept before home sent them): the default row's, and no block to carry.
        book.remove("media");
        assertEquals("Resume track 2", ContinueRow.page(book, false).armHead);
        assertEquals("", ContinueRow.page(book, false).media.encode());
        JSONObject single = new JSONObject().put("id", "p:plex:600").put("contentId", "plex:600").put("playContentId", "plex:600")
                .put("title", "Snakes").put("playhead", 300).put("duration", 3000);
        ContinueRow.Page s = ContinueRow.page(single, false);
        assertTrue(s.lookup);
        assertEquals("Resume", s.armHead);
        assertEquals("45 min left", s.armTime);
        assertEquals("p:plex:600", s.armId);
    }

    /** A video episode opens its season's page armed on that episode; a film its own page; the device carried. */
    @Test public void anEpisodeOpensItsSeasonArmedOnItAndAFilmItsPage() throws Exception {
        JSONObject ep = new JSONObject().put("id", "p:plex:901|plex:900").put("contentId", "plex:901").put("kind", "episode")
                .put("title", "The Show").put("subtitle", "S1 E3 · 20 min left").put("playhead", 600).put("duration", 1800)
                .put("device", office());
        ContinueRow.Page p = ContinueRow.page(ep, true);
        assertEquals("c:plex:900", p.parent);
        assertEquals("season", p.kind);
        assertEquals("", p.title);           // the season's name comes with its page (home's about)
        assertEquals("The Show", p.subtitle);
        assertEquals("p:plex:901|plex:900", p.armId);
        assertEquals("plex:901", p.armContent);
        assertEquals("office-tv", p.target);
        assertFalse("begun: its own place", p.armNext);
        assertTrue("up next: its beginning", ContinueRow.page(new JSONObject(ep.toString()).put("upNext", true).put("playhead", 0), true).armNext);
        JSONObject loose = new JSONObject().put("id", "p:plex:905").put("contentId", "plex:905").put("kind", "episode").put("title", "The Show");
        assertEquals("p:plex:905", ContinueRow.page(loose, true).parent);
        assertEquals("episode", ContinueRow.page(loose, true).kind);
        JSONObject film = new JSONObject().put("id", "p:plex:77").put("contentId", "plex:77").put("kind", "movie").put("title", "Snakes");
        ContinueRow.Page f = ContinueRow.page(film, true);
        assertEquals("p:plex:77", f.parent);
        assertEquals("movie", f.kind);
        assertEquals("Snakes", f.title);
        assertEquals("local", f.target);
    }

    private static String src(String file) throws Exception {
        return new String(java.nio.file.Files.readAllBytes(java.nio.file.Paths.get(file)), java.nio.charset.StandardCharsets.UTF_8);
    }

    /** The armed page's words cross to Browse by the extra's name: both sides must spell it the same. */
    @Test public void theArmedPagesWordsCrossUnderOneName() throws Exception {
        assertTrue(src("src/main/java/dev/daysidestation/dayside/cap/widgets/shell/PhoneHomeActivity.java")
                .contains(".putExtra(\"arm.media\", p.media.encode())"));
        String browse = src("../../../../media-service/android/media-service/shell/src/main/java/dev/daysidestation/dayside/cap/mediaservice/shell/BrowseActivity.java");
        assertTrue(browse.contains("EXTRA_ARM_MEDIA = \"arm.media\""));
        assertTrue("broken or missing text is NONE", browse.contains("armMedia = MediaFacts.decode(in.getStringExtra(EXTRA_ARM_MEDIA));"));
    }
}
