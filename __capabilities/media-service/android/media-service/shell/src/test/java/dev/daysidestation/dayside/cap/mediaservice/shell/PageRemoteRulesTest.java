package dev.daysidestation.dayside.cap.mediaservice.shell;

import static org.junit.Assert.*;

import org.json.JSONArray;
import org.json.JSONObject;
import org.junit.Test;

import java.util.ArrayList;
import java.util.List;

/** The phone's page view: which pages go together, what a finger does to them, and what the screen is told. */
public class PageRemoteRulesTest {
    private static PageBook book(int... widths) throws Exception {
        JSONArray pages = new JSONArray();
        for (int w : widths) pages.put(new JSONObject().put("url", "https://home/p/" + pages.length()).put("width", w).put("height", 100));
        return PageBook.parse("komga:a", new JSONObject().put("title", "Winter").put("pages", pages)
                .put("contents", new JSONArray().put(new JSONObject().put("title", "Wolves").put("page", 2)).put(new JSONObject().put("title", "Gone").put("page", 99))));
    }

    private static String said(List<int[]> groups) {
        StringBuilder out = new StringBuilder();
        for (int[] g : groups) out.append(PageBook.numbers(g)).append(' ');
        return out.toString().trim();
    }

    @Test public void pagesGoTogetherAsOnTheScreen() throws Exception {
        PageBook b = book(70, 70, 70, 70, 150, 70, 70);
        assertEquals("1 2\u20133 4 5 6\u20137", said(b.groups(true)));
        assertEquals("1 2 3 4 5 6 7", said(b.groups(false)));
        assertEquals(1, PageBook.groupOf(b.groups(true), 3));
        assertEquals("Pages 2\u20133 of 7", b.said(b.groups(true).get(1)));
        assertEquals("an article past the end is left out", 1, b.contents.size());
        assertEquals("https://home/p/0?w=1200", b.page(1).at(1200));
    }

    @Test public void aBookWithNoPicturesHasNoView() throws Exception {
        assertNull(PageBook.parse("a", new JSONObject().put("pages", new JSONArray())));
        assertNull(PageBook.parse("a", new JSONObject().put("pages", new JSONArray().put(new JSONObject().put("width", 3)))));
    }

    private static PageLens lens() { PageLens l = new PageLens(); l.size(1000, 2000, 1.6f); return l; }

    @Test public void thePointUnderTheFingersStaysThere() {
        PageLens l = lens();
        l.zoomAt(2f, 400, 1000);
        assertEquals(2f, l.zoom, 0.001f);
        assertEquals("40% across is still at 400", 400f, l.left() + 0.4f * l.fitW * l.zoom, 0.5f);
    }

    @Test public void theEdgeIsAWallAndEveryCornerIsReached() {
        PageLens l = lens();
        l.set(2f, 0.5f, 0.5f);
        float[] past = l.drag(5000, 5000);
        assertEquals(0.25f, l.x, 0.001f);
        assertEquals(0.25f, l.y, 0.001f);
        assertTrue(past[0] > 0 && past[1] > 0);
        assertEquals(0f, l.left(), 0.5f);
        l.set(0.3f, 0.9f, 0.1f);
        assertTrue(l.whole());
        assertEquals("the whole page is in the middle", 0.5f, l.x, 0.001f);
    }

    @Test public void aPageTurnsWhenDraggedFarOrThrown() {
        assertEquals(1, PageLens.turn(-300, 0, 1000, 800));
        assertEquals(-1, PageLens.turn(300, 0, 1000, 800));
        assertEquals(0, PageLens.turn(-200, 0, 1000, 800));
        assertEquals(1, PageLens.turn(-60, -2000, 1000, 800));
        assertEquals("thrown back", 0, PageLens.turn(-400, 2000, 1000, 800));
    }

    private static final class Wire implements PageLink.Wire {
        final List<String> sent = new ArrayList<>();
        PageLink.Answer open;
        Runnable waiting;
        int refused;
        @Override public void page(int page, PageLink.Answer a) { sent.add("page " + page); open = a; }
        @Override public void view(int page, float z, float x, float y, PageLink.Answer a) { sent.add("view " + page + " " + z); open = a; }
        @Override public void later(Runnable run, long ms) { waiting = run; }
        @Override public void refused() { refused++; }
        void answer(boolean ok) { open.came(ok); Runnable r = waiting; waiting = null; if (r != null) r.run(); }
    }

    @Test public void oneCommandAtATimeTheNewestWinsAndTheLastIsSent() {
        Wire w = new Wire();
        PageLink link = new PageLink(w);
        link.view(4, 1.5f, .5f, .5f);
        link.view(4, 2f, .5f, .5f);
        link.view(4, 3f, .5f, .5f);
        assertEquals(1, w.sent.size());
        w.answer(true);
        w.answer(true);
        assertEquals("[view 4 1.5, view 4 3.0]", w.sent.toString());
        assertTrue(link.idle());
    }

    @Test public void aPageGoesBeforeItsViewAndDropsTheOldOne() {
        Wire w = new Wire();
        PageLink link = new PageLink(w);
        link.view(4, 1.5f, .5f, .5f);
        link.view(4, 2f, .5f, .5f);
        link.page(6);
        link.view(6, 2f, .5f, .25f);
        w.answer(true);
        w.answer(true);
        assertEquals("[view 4 1.5, page 6, view 6 2.0]", w.sent.toString());
    }

    @Test public void aRefusedPageIsSaidOnceAndADroppedAnswerNever() {
        Wire w = new Wire();
        PageLink link = new PageLink(w);
        link.page(6);
        link.page(8);
        w.answer(false);
        assertEquals("a newer page is on its way", 0, w.refused);
        w.answer(false);
        assertEquals(1, w.refused);
        link.page(10);
        link.drop();
        w.answer(false);
        assertEquals(1, w.refused);
    }
}
