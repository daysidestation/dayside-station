package dev.daysidestation.dayside.cap.nfctap.shell;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

import org.json.JSONObject;
import org.junit.Test;

import java.util.List;

public class AdminModelTest {
    @Test public void aMappedTagShowsItsTitleAndContent() throws Exception {
        AdminModel m = AdminModel.of(new JSONObject("{\"state\":\"mapped\",\"uid\":\"04a1b2c3d4e5f6\",\"note\":\"Ear\","
                + "\"mapping\":{\"contentId\":\"plex:674686\",\"title\":\"The Ear Book\"}}"), null);
        assertTrue(m.mapped);
        assertEquals("The Ear Book", m.title);
        assertEquals("plex:674686", m.contentId);
        assertEquals("Ear", m.note);
        assertEquals("…e5f6", m.tail());
    }

    @Test public void aNoteThatIsTheTitleIsNotShownTwice() throws Exception {
        AdminModel m = AdminModel.of(new JSONObject("{\"state\":\"mapped\",\"uid\":\"aa11\",\"note\":\"Dumbo\","
                + "\"mapping\":{\"contentId\":\"plex:1\",\"title\":\"Dumbo\"}}"), null);
        assertEquals("", m.note);
    }

    @Test public void anUnmappedTagKeepsItsNote() throws Exception {
        AdminModel m = AdminModel.of(new JSONObject("{\"state\":\"unmapped\",\"uid\":\"04a1b2c3d4e5f6\",\"note\":\"blue one\"}"), null);
        assertFalse(m.mapped);
        assertEquals("blue one", m.title);
        assertEquals("", m.contentId);
    }

    @Test public void anUnusableAnswerReadsAsUnmappedWithTheTapsUid() {
        AdminModel m = AdminModel.of(null, "04a1b2c3d4e5f6");
        assertFalse(m.mapped);
        assertEquals("04a1b2c3d4e5f6", m.uid);
    }

    @Test public void mappedWithNoContentIdIsNotMapped() throws Exception {
        assertFalse(AdminModel.of(new JSONObject("{\"state\":\"mapped\",\"uid\":\"aa11\",\"mapping\":{\"title\":\"x\"}}"), null).mapped);
    }

    @Test public void searchRowsAreLibraryContainersOfPlexOnceEach() throws Exception {
        List<AdminModel.Row> rows = AdminModel.rows(new JSONObject("{\"items\":["
                + "{\"id\":\"c:plex:620681\",\"title\":\"The Jungle Book\",\"subtitle\":\"Disney\"},"
                + "{\"id\":\"p:plex:5\",\"title\":\"A track\"},"
                + "{\"id\":\"c:hymn:12\",\"title\":\"A hymn\"},"
                + "{\"id\":\"c:plex:620681\",\"title\":\"The Jungle Book again\"},"
                + "{\"id\":\"c:plex:a|b\",\"title\":\"Odd\"},"
                + "{\"id\":\"c:plex:7\",\"title\":\"  \"},"
                + "{\"id\":\"c:plex:620669\",\"title\":\"Dumbo\"}]}"));
        assertEquals(2, rows.size());
        assertEquals("plex:620681", rows.get(0).contentId);
        assertEquals("Disney", rows.get(0).subtitle);
        assertEquals("plex:620669", rows.get(1).contentId);
    }

    @Test public void searchRowsAreCapped() throws Exception {
        StringBuilder sb = new StringBuilder("{\"items\":[");
        for (int i = 1; i <= 40; i++) sb.append(i > 1 ? "," : "").append("{\"id\":\"c:plex:").append(i).append("\",\"title\":\"T").append(i).append("\"}");
        assertEquals(AdminModel.MAX_ROWS, AdminModel.rows(new JSONObject(sb.append("]}").toString())).size());
    }

    @Test public void noAnswerIsNoRows() {
        assertTrue(AdminModel.rows(null).isEmpty());
    }

    @Test public void onlyAPlainPlexContainerIsMappable() {
        assertEquals("plex:1", AdminModel.contentIdOfContainer("c:plex:1"));
        assertNull(AdminModel.contentIdOfContainer("p:plex:1"));
        assertNull(AdminModel.contentIdOfContainer("c:plex:"));
        assertNull(AdminModel.contentIdOfContainer("c:plex:a b"));
        assertNull(AdminModel.contentIdOfContainer("c:plex:../x"));
        assertNull(AdminModel.contentIdOfContainer("c:plex:1|c:plex:2"));
        assertNull(AdminModel.contentIdOfContainer(null));
    }

    @Test public void thePlayIdIsTheLibraryContainerOfTheMappedContent() {
        assertEquals("c:plex:620681", AdminModel.playId("plex:620681"));
        assertEquals("a container id round-trips", "plex:620681", AdminModel.contentIdOfContainer(AdminModel.playId("plex:620681")));
        assertEquals("", AdminModel.playId(""));
        assertEquals("", AdminModel.playId(null));
    }

    @Test public void eachOutcomeHasItsWordsAndASuccessHasNone() {
        assertNull(AdminModel.problem("mapped", ""));
        assertNull(AdminModel.problem("removed", ""));
        assertEquals("Home not reached. Nothing was changed.", AdminModel.problem("unreachable", "x"));
        assertEquals("Not confirmed. Nothing was changed.", AdminModel.problem("not_confirmed", "x"));
        assertEquals("Unlock the phone to change tags.", AdminModel.problem("UNLOCK_REQUIRED", ""));
        assertEquals("Fingerprint not accepted", AdminModel.problem("PROOF_REFUSED", "Fingerprint not accepted"));
        assertEquals("Could not change the tag.", AdminModel.problem("failed", ""));
    }

    @Test public void twoRowsWithOneTitleShowTheirIdsAndOthersDoNot() throws Exception {
        List<AdminModel.Row> rows = AdminModel.rows(new JSONObject("{\"items\":["
                + "{\"id\":\"c:plex:1\",\"title\":\"The Jungle Book\"},"
                + "{\"id\":\"c:plex:2\",\"title\":\"the jungle book\",\"subtitle\":\"Disney\"},"
                + "{\"id\":\"c:plex:3\",\"title\":\"Dumbo\",\"subtitle\":\"Disney\"}]}"));
        assertEquals("plex:1", AdminModel.supporting(rows.get(0), rows));
        assertEquals("Disney \u00b7 plex:2", AdminModel.supporting(rows.get(1), rows));
        assertEquals("Disney", AdminModel.supporting(rows.get(2), rows));
    }

    @Test public void coversAreHttpsOnlyAndTheSearchRowKeepsItsArt() throws Exception {
        List<AdminModel.Row> rows = AdminModel.rows(new JSONObject("{\"items\":["
                + "{\"id\":\"c:plex:1\",\"title\":\"One\",\"artUrl\":\"https://home.example/a.jpg\"},"
                + "{\"id\":\"c:plex:2\",\"title\":\"Two\",\"artUrl\":\"http://home.example/b.jpg\"}]}"));
        assertEquals("https://home.example/a.jpg", rows.get(0).art);
        assertEquals("", rows.get(1).art);
    }

    @Test public void aMappedTagShowsHomesCoverOrTheOneJustPicked() throws Exception {
        AdminModel withArt = AdminModel.of(new JSONObject("{\"state\":\"mapped\",\"uid\":\"04aa\",\"mapping\":{\"contentId\":\"plex:1\",\"title\":\"One\",\"thumb\":\"https://h/x.jpg\"}}"), "04aa");
        assertEquals("https://h/x.jpg", withArt.art);
        AdminModel none = AdminModel.of(new JSONObject("{\"state\":\"mapped\",\"uid\":\"04aa\",\"mapping\":{\"contentId\":\"plex:1\",\"title\":\"One\"}}"), "04aa");
        assertEquals("", none.art);
        assertEquals("https://h/y.jpg", none.withArtIfNone("https://h/y.jpg").art);
        assertEquals("https://h/x.jpg", withArt.withArtIfNone("https://h/y.jpg").art);
    }
}
