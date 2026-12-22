package dev.daysidestation.dayside.shellkit;

import static org.junit.Assert.assertEquals;

import java.util.ArrayList;
import java.util.List;

import org.junit.Test;

public class WatchListTest {
    @Test public void addingPutsItFirstOnce() {
        List<WatchList.Watched> l = new ArrayList<>();
        l = WatchList.added(l, new WatchList.Watched("office", "Office"));
        l = WatchList.added(l, new WatchList.Watched("green", "Green"));
        l = WatchList.added(l, new WatchList.Watched("office", "Office TV"));
        assertEquals(2, l.size());
        assertEquals("office", l.get(0).id);
        assertEquals("Office TV", l.get(0).name);
    }

    @Test public void itSurvivesARoundTripAndABrokenRecord() {
        List<WatchList.Watched> l = new ArrayList<>();
        l.add(new WatchList.Watched("green", ""));
        List<WatchList.Watched> back = WatchList.decode(WatchList.encode(l));
        assertEquals("green", back.get(0).id);
        assertEquals("a missing name reads as the id", "green", back.get(0).name);
        assertEquals(0, WatchList.decode("not json").size());
    }
}
