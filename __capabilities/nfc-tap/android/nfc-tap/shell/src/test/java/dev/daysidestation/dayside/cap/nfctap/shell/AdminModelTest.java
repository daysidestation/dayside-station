package dev.daysidestation.dayside.cap.nfctap.shell;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

import org.json.JSONObject;
import org.junit.Test;

import java.util.List;

public class AdminModelTest {
    @Test public void olderServerHasNoAmbienceRooms() {
        assertEquals(0, AdminModel.of(null, "04aa").ambienceRooms.length());
    }

    @Test public void aMappedTagShowsItsTitleAndContent() throws Exception {
        AdminModel m = AdminModel.of(new JSONObject("{\"state\":\"mapped\",\"uid\":\"04a1b2c3d4e5f6\",\"note\":\"Ear\","
                + "\"mapping\":{\"contentId\":\"plex:674686\",\"title\":\"The Ear Book\"}}"), null);
        assertTrue(m.mapped);
        assertEquals("The Ear Book", m.title);
        assertEquals("plex:674686", m.contentId);
        assertEquals("Ear", m.note);
        assertEquals("…e5f6", m.tail());
    }

    @Test public void aPersonIsListedByNameAndFaceAndByIdOnlyWhenTwoShareAName() throws Exception {
        List<AdminModel.Person> people = AdminModel.of(new JSONObject("{\"state\":\"unmapped\",\"uid\":\"aa11\",\"people\":["
                + "{\"id\":\"user_1\",\"name\":\"Sam\",\"thumb\":\"https://home.example/1\"},{\"id\":\"user_2\",\"name\":\"Alex\"},"
                + "{\"id\":\"user_3\",\"name\":\"Alex\"},{\"id\":\"user_4\",\"name\":null},null,{\"name\":\"No id\"}]}"), null).people();
        assertEquals(4, people.size());
        assertEquals("Sam", people.get(0).name);
        assertEquals("", people.get(0).note);
        assertEquals("https://home.example/1", people.get(0).art);
        assertEquals("user_2", people.get(1).note);
        assertEquals("user_3", people.get(2).note);
        assertEquals("user_4", people.get(3).name);
        assertTrue(AdminModel.of(null, "aa11").people().isEmpty());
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

    @Test public void anActionTagKeepsItsTriggerEvenWithoutContent() throws Exception {
        AdminModel m = AdminModel.of(new JSONObject("{\"state\":\"action\",\"uid\":\"04aa\",\"mapping\":{\"title\":\"Movie night\","
                + "\"trigger\":{\"action\":\"scene\",\"scene\":\"scene.movie_night\"}}}"), null);
        assertTrue(m.mapped);
        assertEquals("scene", m.triggerAction);
        assertEquals("scene.movie_night", m.trigger.getString("scene"));
        assertEquals("", m.contentId);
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

    @Test public void personPreviewDoesNotSignIn() throws Exception {
        AdminModel missingPhoto = AdminModel.fromDetail(new JSONObject(
                "{kind:'person',mapping:{personId:'alex'},readerActions:[{reader:'desk',action:'agenda'}]}"));
        assertEquals("person", missingPhoto.kind);
        assertTrue(missingPhoto.mapped);
        assertEquals("alex", missingPhoto.title);
        assertEquals("", missingPhoto.art);
        assertEquals("alex", missingPhoto.effects());
        assertEquals("Desk", missingPhoto.readerActions().get(0)[0]);
        assertNull(missingPhoto.command("run", null, true));
    }

    @Test public void duplicateAlbumTitlesKeepContentIds() throws Exception {
        List<AdminModel.Row> albums = AdminModel.rows(new JSONObject(
                "{items:[{id:'c:plex:21',title:'Album'},{id:'c:plex:22',title:'Album'}]}"));
        JSONObject selected = TagAssignmentEditor.build("content",
                new JSONObject().put("contentId", albums.get(1).contentId).put("personId","unused"));
        assertEquals("plex:22", selected.getString("contentId"));
        assertEquals(1, selected.length());
    }

    @Test public void allTriggerTypesRoundTrip() throws Exception {
        for (String fields : new String[]{"action:'play',target:'a',contentId:'plex:1'",
                "action:'queue',target:'b',contentId:'plex:2'", "action:'play-next',target:'c',contentId:'plex:3'",
                "action:'scene',scene:'scene.movie'", "action:'ha-service',service:'light.on',entity:'light.one',data:{v:2}",
                "action:'open',target:'d',path:'/page'", "action:'clear',target:'e'",
                "action:'script',endpoint:'job',params:{items:[1,2]}"}) {
            JSONObject trigger = new JSONObject("{" + fields + "}");
            JSONObject assignment = TagAssignmentEditor.build("action", trigger);
            assertEquals(1, assignment.length());
            AdminModel model = AdminModel.fromDetail(new JSONObject().put("kind","action").put("mapping",assignment));
            assertEquals(trigger.length(), model.trigger.length());
            java.util.Iterator<String> keys = trigger.keys();
            while (keys.hasNext()) {
                String key = keys.next();
                assertEquals(trigger.get(key).toString(), model.trigger.get(key).toString());
            }
            assertFalse(model.effects().isEmpty());
        }
    }

    @Test public void invalidArgumentsAreRejected() throws Exception {
        for (String bad : new String[]{"action:'play'", "action:'script',endpoint:'id',params:[]",
                "action:'open',target:'a',path:'relative'", "action:'ha-service',service:'invalid'",
                "action:'clear',target:'bad room'", "action:'scene',scene:''"}) {
            try {
                TagAssignmentEditor.build("action", new JSONObject("{" + bad + "}"));
                org.junit.Assert.fail(bad);
            } catch (IllegalArgumentException expected) { }
        }
    }

    @Test public void protectedDetailKeepsItsHistoryAndRefusesEdits() throws Exception {
        AdminModel model = AdminModel.fromDetail(new JSONObject("{uid:'aa',kind:'action',revision:'r',editable:false,"
                + "canMap:true,canRemove:true,mapping:{protected:true,title:'Reserved'},"
                + "history:[{atMs:1,reader:'hall',kind:'person',outcome:'preview'},{atMs:2,reader:'desk',kind:'action',outcome:'failed'}]}"));
        assertTrue(model.mapped);
        assertNull(model.command("remove", null, true));
        assertNull(model.command("save", new JSONObject().put("personId","test"), true));
        assertEquals(2, model.history().size());
        assertTrue("Desk".equals(model.history().get(1).place));
        assertEquals("", model.history().get(0).trouble);
        assertEquals("Didn\u2019t work", model.history().get(1).trouble);
    }

    @Test public void inconsistentDetailNeverOffersAnAssignmentOrRun() throws Exception {
        for (String bad : new String[]{"kind:'person',mapping:{}", "kind:'action',mapping:{trigger:{action:'clear'},personId:'p'}",
                "kind:'unmapped',mapping:{contentId:'plex:1'}"}) {
            AdminModel view = AdminModel.fromDetail(new JSONObject("{uid:'aa',editable:true,revision:'r',canMap:true,canRemove:true," + bad + "}"));
            assertTrue(view.mapped);
            assertFalse(view.canMap || view.canRemove || view.canRun);
        }
    }

    @Test public void typeSwitchDropsOldFieldsAndUsesCurrentRevision() throws Exception {
        AdminModel view = AdminModel.fromDetail(new JSONObject("{uid:'aa',kind:'person',mapping:{personId:'p'},editable:true,revision:'r',canMap:true}"));
        JSONObject save = view.command("save", TagAssignmentEditor.build("action", new JSONObject(
                "{action:'scene',scene:'movie',target:'old',personId:'p'}")), true);
        assertEquals("r", save.getString("revision"));
        JSONObject assignment = save.getJSONObject("assignment");
        assertEquals(1, assignment.length());
        assertEquals(2, assignment.getJSONObject("trigger").length());
        assertEquals("scene.movie", assignment.getJSONObject("trigger").getString("scene"));
    }
}
