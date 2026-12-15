package dev.daylightstation.daylight.cap.mediaservice.shell;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertTrue;

import org.json.JSONObject;
import org.junit.Test;

import java.util.ArrayList;
import java.util.List;

public class YearSectionsTest {
    private static JSONObject film(int i, int year) throws Exception {
        JSONObject r = new JSONObject().put("id", "p:plex:" + i).put("title", "Film " + i).put("video", true).put("kind", "movie");
        if (year > 0) r.put("year", String.valueOf(year)).put("subtitle", year + " \u00B7 1 h 40 min");
        return r;
    }

    private static List<String> headings(List<JSONObject> rows) {
        List<String> out = new ArrayList<>();
        for (JSONObject r : rows) if (YearSections.heading(r)) out.add(r.optString("title"));
        return out;
    }

    @Test public void aDecadeOfFilmsIsPartitionedByYear() throws Exception {
        List<JSONObject> rows = new ArrayList<>();
        for (int i = 0; i < 30; i++) rows.add(film(i, 1990 + i / 3));
        List<JSONObject> out = YearSections.apply(rows);
        assertEquals(List.of("1990", "1991", "1992", "1993", "1994", "1995", "1996", "1997", "1998", "1999"), headings(out));
        assertEquals("section", out.get(0).optString("kind"));
        assertEquals("1990", out.get(0).optString("title"));
        assertEquals(40, out.size());
        assertEquals("the heading says the year; the row does not", "1 h 40 min", out.get(1).optString("subtitle"));
        assertTrue(YearSections.present(out));
    }

    @Test public void aSparseCollectionOverDecadesIsPartitionedByDecade() throws Exception {
        List<JSONObject> rows = new ArrayList<>();
        int[] years = {1995, 1998, 1999, 2001, 2003, 2004, 2006, 2007, 2008, 2009, 2010, 2012, 2013, 2015, 2016};
        for (int i = 0; i < years.length; i++) rows.add(film(i, years[i]));
        List<JSONObject> out = YearSections.apply(rows);
        assertEquals(List.of("1990s", "2000s", "2010s"), headings(out));
        assertEquals("under a decade the row keeps its year", "1995 \u00B7 1 h 40 min", out.get(1).optString("subtitle"));
    }

    @Test public void titleOrderShortListsAndUndatedListsHaveNoHeadings() throws Exception {
        List<JSONObject> shuffled = new ArrayList<>();
        int[] years = {2001, 1994, 2010, 1990, 2003, 1999, 2015, 1991, 2008, 1997, 2012, 1993, 2005, 1995};
        for (int i = 0; i < years.length; i++) shuffled.add(film(i, years[i]));
        assertTrue(headings(YearSections.apply(shuffled)).isEmpty());
        List<JSONObject> few = new ArrayList<>();
        for (int i = 0; i < 6; i++) few.add(film(i, 1990 + i / 3));
        assertTrue(headings(YearSections.apply(few)).isEmpty());
        List<JSONObject> undated = new ArrayList<>();
        for (int i = 0; i < 20; i++) undated.add(film(i, 0));
        assertTrue(headings(YearSections.apply(undated)).isEmpty());
    }

    @Test public void newestFirstAndUndatedTail() throws Exception {
        List<JSONObject> rows = new ArrayList<>();
        for (int i = 0; i < 15; i++) rows.add(film(i, 1999 - i / 5));
        rows.add(film(99, 0));
        assertEquals(List.of("1999", "1998", "1997", "Undated"), headings(YearSections.apply(rows)));
    }

    @Test public void applyingAgainAfterMoreRowsLeavesOneHeadingPerYear() throws Exception {
        List<JSONObject> rows = new ArrayList<>();
        for (int i = 0; i < 15; i++) rows.add(film(i, 1990 + i / 5));
        List<JSONObject> once = YearSections.apply(rows);
        once.add(film(50, 1992));
        for (int i = 51; i < 54; i++) once.add(film(i, 1993));
        assertEquals(List.of("1990", "1991", "1992", "1993"), headings(YearSections.apply(once)));
    }
}
