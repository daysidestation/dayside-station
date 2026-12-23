package dev.daysidestation.dayside.cap.mediaservice.shell;

import static org.junit.Assert.*;

import java.util.Arrays;
import java.util.Collections;
import java.util.List;

import org.junit.Test;

public class StreamSessionsTest {
    @Test public void aNewIdIsAUuidTheStreamRouteAndPlexAccept() {
        String id = StreamSessions.newId();
        assertTrue(id, id.matches("[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}"));
        assertNotEquals(id, StreamSessions.newId());
    }

    @Test public void theRequestNamesItsSession() {
        assertEquals("https://home.example/api/v1/stream/plex:41?session=p&streamSession=s-1",
                StreamSessions.urlFor("https://home.example/api/v1/stream/plex:41?session=p", "s-1"));
        assertEquals("https://home.example/api/v1/stream/plex:41?streamSession=s-1",
                StreamSessions.urlFor("https://home.example/api/v1/stream/plex:41", "s-1"));
    }

    @Test public void leavingReleasesEveryItemButTheOneKept() {
        StreamSessions.Ledger l = new StreamSessions.Ledger();
        l.observe("plex:1", "s-1");
        l.observe("plex:2", "s-2");
        l.observe("plex:3", "s-3");
        List<StreamSessions.Released> out = l.leaving("plex:2");
        assertEquals(2, out.size());
        assertEquals("plex:1", out.get(0).itemId);
        assertEquals("s-1", out.get(0).sessionId);
        assertEquals("s-3", out.get(1).sessionId);
        assertEquals("handed out once", Collections.emptyList(), l.leaving("plex:2"));
        assertEquals(Arrays.asList("s-2"), ids(l.all()));
        assertTrue(l.all().isEmpty());
    }

    @Test public void anItemHasOneSessionAtATime() {
        StreamSessions.Ledger l = new StreamSessions.Ledger();
        l.observe("plex:1", "s-1");
        l.observe("plex:1", "s-1");
        l.observe(null, "x");
        l.observe("plex:9", null);
        assertEquals(Arrays.asList("s-1"), ids(l.all()));
    }

    @Test public void theLedgerIsBounded() {
        StreamSessions.Ledger l = new StreamSessions.Ledger();
        for (int i = 0; i < StreamSessions.Ledger.MAX + 5; i++) l.observe("plex:" + i, "s-" + i);
        assertEquals(StreamSessions.Ledger.MAX, l.all().size());
    }

    private static List<String> ids(List<StreamSessions.Released> released) {
        String[] out = new String[released.size()];
        for (int i = 0; i < out.length; i++) out[i] = released.get(i).sessionId;
        return Arrays.asList(out);
    }
}
