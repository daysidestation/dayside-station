package dev.daysidestation.dayside.cap.mediaservice.shell;

import dev.daysidestation.dayside.cap.mediaservice.shell.QueueModel.Region;
import dev.daysidestation.dayside.cap.mediaservice.shell.QueueRows.Kind;
import dev.daysidestation.dayside.cap.mediaservice.shell.QueueRows.Row;

import org.junit.Test;

import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.HashSet;
import java.util.List;
import java.util.Random;
import java.util.Set;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

/** The queue screen's sections (spec §4). */
public class QueueRowsTest {
    private final QueueModelTest.Player player = new QueueModelTest.Player();
    private final QueueModel<String> q = new QueueModel<>(s -> s, s -> s.startsWith("book"), s -> false, new Random(1));
    { q.attach(player); }

    private static List<String> album(String n, int count) {
        List<String> out = new ArrayList<>();
        for (int i = 1; i <= count; i++) out.add(n + i);
        return out;
    }

    private List<String> headers(List<Row> rows) {
        List<String> out = new ArrayList<>();
        for (Row r : rows) if (r.kind == Kind.HEADER) out.add(r.text);
        return out;
    }

    @Test public void sectionsInPlayOrderWithHistoryCollapsed() {
        q.replace(album("a", 4), 0, -1, 0, "Snakes & Arrows", "c:a", null, false);
        q.add(Arrays.asList("X"), false, "");
        player.current = 1; q.onTransition(1);
        player.current = 2; q.onTransition(2);
        List<Row> rows = QueueRows.build(q, false, Collections.emptySet());
        assertEquals(Arrays.asList("History · 2", "Next from Snakes & Arrows"), headers(rows));
        assertEquals(Kind.END, rows.get(rows.size() - 1).kind);
        for (Row r : rows) assertTrue(r.region != Region.HISTORY || r.kind == Kind.HEADER);
        List<Row> open = QueueRows.build(q, true, Collections.emptySet());
        assertEquals(rows.size() + 2, open.size());
    }

    @Test public void queuedByYouShowsOnlyWhenNotEmptyAndAGroupIsOneRowUntilOpened() {
        q.replace(album("a", 3), 0, -1, 0, "A", "c:a", null, false);
        assertEquals(Arrays.asList("Next from A"), headers(QueueRows.build(q, false, Collections.emptySet())));
        q.add(album("s", 13), false, "Snakes & Arrows");
        List<Row> rows = QueueRows.build(q, false, Collections.emptySet());
        assertEquals(Arrays.asList("Added by you", "Next from A"), headers(rows));
        Row group = null;
        for (Row r : rows) if (r.kind == Kind.GROUP) group = r;
        assertEquals("Snakes & Arrows · 13 tracks", group.text);
        Set<Long> opened = new HashSet<>(Collections.singletonList(group.group));
        int items = 0;
        for (Row r : QueueRows.build(q, false, opened)) if (r.kind == Kind.ITEM && r.region == Region.QUEUED) items++;
        assertEquals(13, items);
    }

    @Test public void aBookIsOneRowAndYourQueuedFollowIt() {
        q.add(Arrays.asList("m1"), false, "");
        q.add(Arrays.asList("m2"), false, "");
        q.replace(Arrays.asList("book1", "book2", "book3"), 0, -1, 0, "Consolation", "c:book", null, false);
        List<Row> rows = QueueRows.build(q, false, Collections.emptySet());
        int books = 0;
        for (Row r : rows) if (r.kind == Kind.BOOK) { books++; assertEquals(3, r.count); }
        assertEquals(1, books);
        assertEquals(Arrays.asList("History · 1", "Now playing", "Added by you"), headers(rows));
    }

    @Test public void words() {
        assertEquals("Plays next", QueueRows.added(true, 1, 1, false));
        assertEquals("Added to the queue · 3rd", QueueRows.added(false, 3, 1, false));
        assertEquals("Added to the queue · 11th", QueueRows.added(false, 11, 1, false));
        assertEquals("Playing Snakes & Arrows · your 4 queued stay", QueueRows.playing("Snakes & Arrows", 4));
        assertEquals("Playing Snakes & Arrows", QueueRows.playing("Snakes & Arrows", 0));
        assertEquals("4 h 48 min left", QueueRows.left((4 * 60 + 48) * 60_000L));
        java.util.Calendar c = java.util.Calendar.getInstance();
        c.set(2026, java.util.Calendar.NOVEMBER, 26);
        assertEquals("Queue 2026-11-26", QueueRows.playlistName(c));
    }

    // ── a video source keeps its remaining episodes as rows ──────────────────

    @Test public void aVideoSeasonShowsItsRemainingEpisodesAsRows() {
        QueueModel<String> v = new QueueModel<>(x -> x, x -> false, x -> x.startsWith("film"), new Random(1));
        QueueModelTest.Player p = new QueueModelTest.Player();
        v.attach(p);
        v.replace(Arrays.asList("film1", "film2", "film3"), 0, -1, 0, "Season", "c:s", null, false);
        List<Row> rows = QueueRows.build(v, false, Collections.emptySet());
        assertEquals(Arrays.asList("Next from Season"), headers(rows));
        int items = 0;
        for (Row r : rows) if (r.kind == Kind.ITEM && r.region == Region.SOURCE) items++;
        assertEquals("the two other episodes are rows", 2, items);
        for (Row r : rows) assertTrue("no book row for a video", r.kind != Kind.BOOK);
    }

    @Test public void aVideoSeasonStaysAheadOfWhatYouQueued() {
        QueueModel<String> v = new QueueModel<>(x -> x, x -> false, x -> x.startsWith("film"), new Random(1));
        v.attach(new QueueModelTest.Player());
        v.replace(Arrays.asList("film1", "film2", "film3"), 0, -1, 0, "Season", "c:s", null, false);
        v.add(Arrays.asList("song"), false, "");
        assertEquals(Arrays.asList("Next from Season", "Added by you"),
                headers(QueueRows.build(v, false, Collections.emptySet())));
    }

    @Test public void aBookIsStillOneRow() {
        q.replace(Arrays.asList("book1", "book2", "book3"), 0, -1, 0, "Book", "c:b", null, false);
        List<Row> rows = QueueRows.build(q, false, Collections.emptySet());
        boolean book = false;
        for (Row r : rows) { if (r.kind == Kind.BOOK) book = true; assertTrue(r.region != Region.SOURCE || r.kind == Kind.END); }
        assertTrue(book);
    }

    /** What plays now has no row of its own (the strip shows it); a book keeps its one row. */
    @Test public void whatPlaysNowIsTheStripNotARow() {
        q.replace(album("a", 3), 1, -1, 0, "A", "c:a", null, false);
        for (Row r : QueueRows.build(q, true, Collections.emptySet()))
            assertTrue(r.toString(), r.region != Region.NOW);
    }

    /** Only "Added by you" has drag handles: a course's own order is not reordered by hand. */
    @Test public void onlyWhatYouAddedIsDragged() {
        assertTrue(QueueRows.draggable(Region.QUEUED));
        assertFalse(QueueRows.draggable(Region.SOURCE));
        assertFalse(QueueRows.draggable(Region.NOW));
        assertFalse(QueueRows.draggable(Region.HISTORY));
        assertFalse(QueueRows.draggable(Region.RADIO));
    }

    @Test public void aSectionSaysHowMuchIsLeft() {
        assertEquals("12 left · 4 h 12 min", QueueRows.summary(12, (4 * 60 + 12) * 60_000L));
        assertEquals("3 left · 38 min", QueueRows.summary(3, 38 * 60_000L));
        assertEquals("1 left · 2 h", QueueRows.summary(1, 120 * 60_000L));
        assertEquals("5 left", QueueRows.summary(5, 0));
        assertEquals("", QueueRows.summary(0, 60_000L));
        assertEquals("1 min", QueueRows.length(20_000L));
    }

    /** An episode's queue row says its place in its series (spec S6), then the show unless the line ends with it. */
    @Test public void anEpisodesRowSaysItsSeriesLine() throws Exception {
        SeriesLine series = SeriesLine.parse(new org.json.JSONObject(
                "{\"title\":\"Sample Courses\",\"season\":{\"number\":5,\"title\":\"Talking With Kids\"},\"episode\":{\"number\":2,\"of\":31}}"));
        assertEquals("Lesson 2 of 31 · Talking With Kids · Sample Courses", QueueRows.byWords(series, "Sample Courses"));
        assertEquals("a song keeps its artist", "An Artist", QueueRows.byWords(null, "An Artist"));
        assertEquals("", QueueRows.byWords(null, null));
    }
}
