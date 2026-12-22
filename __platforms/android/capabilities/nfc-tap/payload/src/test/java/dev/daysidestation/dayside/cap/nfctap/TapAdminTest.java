package dev.daysidestation.dayside.cap.nfctap;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

import dev.daysidestation.dayside.core.ProofStatement;
import dev.daysidestation.dayside.core.spi.IdentityConfirmation.Result;
import dev.daysidestation.dayside.core.spi.IdentityConfirmation.Status;

import org.json.JSONObject;
import org.junit.Test;

import java.util.ArrayList;
import java.util.List;

/** The phone as a tag administrator: an admin tap opens the admin screen, a change goes home. */
public class TapAdminTest {
    private static final String AT = "2026-12-16T10:00:00-08:00";
    private static final String UID = "04a1b2c3d4e5f6";
    private static final String UNMAPPED = "{\"ok\":true,\"status\":\"admin\",\"admin\":{\"state\":\"unmapped\",\"uid\":\"" + UID + "\"},"
            + "\"response\":{\"title\":\"New tag, not mapped\"}}";
    private static final String MAPPED = "{\"ok\":true,\"status\":\"admin\",\"admin\":{\"state\":\"mapped\",\"uid\":\"" + UID + "\",\"note\":\"Dumbo\","
            + "\"mapping\":{\"contentId\":\"plex:620669\",\"title\":\"Dumbo\"}},\"response\":{\"title\":\"Dumbo\"}}";

    private final Fakes.ScriptedHttp http = new Fakes.ScriptedHttp();
    private final Fakes.Identity identity = new Fakes.Identity();
    private final List<JSONObject> shown = new ArrayList<>();
    private final List<String> log = new ArrayList<>();
    private boolean switchedOn = true;
    private int ids;

    private TapFlow flow() {
        TapClient client = new TapClient(http, p -> "https://home.example" + p, () -> "phone", () -> "t", () -> AT, log::add);
        return new TapFlow(client, () -> switchedOn, () -> identity, () -> "allow", () -> "phone", () -> "req-000" + (++ids), () -> AT, shown::add, log::add);
    }

    private static String tap() throws Exception {
        return new JSONObject().put("op", "tap").put("uid", UID).put("lockState", "unlocked").put("screen", "on").toString();
    }

    private static String change(String action, String contentId) throws Exception {
        JSONObject o = new JSONObject().put("op", "admin").put("action", action).put("uid", UID).put("lockState", "unlocked");
        if (contentId != null) o.put("contentId", contentId);
        return o.toString();
    }

    private static JSONObject sent(Fakes.Call call) throws Exception { return new JSONObject(call.body); }

    // --- the tap ---

    @Test public void anAdminAnswerOpensTheAdminScreenAndShowsNoCard() throws Exception {
        http.then(200, UNMAPPED);
        JSONObject answer = new JSONObject(flow().handle(tap()));
        assertEquals("admin", answer.getString("effect"));
        assertEquals(UID, answer.getString("uid"));
        assertEquals("unmapped", answer.getJSONObject("admin").getString("state"));
        assertTrue(shown.isEmpty());
    }

    @Test public void aMappedTagCarriesItsMappingToTheScreen() throws Exception {
        http.then(200, MAPPED);
        JSONObject admin = new JSONObject(flow().handle(tap())).getJSONObject("admin");
        assertEquals("plex:620669", admin.getJSONObject("mapping").getString("contentId"));
        assertEquals("Dumbo", admin.getJSONObject("mapping").getString("title"));
    }

    @Test public void anAdminAnswerWithNoViewIsShownAsTheCardItCameWith() throws Exception {
        http.then(200, "{\"ok\":true,\"status\":\"admin\",\"response\":{\"title\":\"Odd\"}}");
        JSONObject answer = new JSONObject(flow().handle(tap()));
        assertEquals("done", answer.getString("effect"));
        assertEquals("Odd", shown.get(0).getString("title"));
    }

    @Test public void theTapLogNamesNoUid() throws Exception {
        http.then(200, MAPPED);
        flow().handle(tap());
        for (String line : log) assertFalse(line, line.contains(UID));
    }

    // --- Create and Edit ---

    @Test public void mapPostsTheChangeAndAnswersTheNewState() throws Exception {
        http.then(200, "{\"ok\":true,\"status\":\"mapped\",\"admin\":{\"state\":\"mapped\",\"uid\":\"" + UID + "\",\"mapping\":{\"contentId\":\"plex:111\",\"title\":\"The Jungle Book\"}},"
                + "\"response\":{\"title\":\"Mapped: The Jungle Book\"}}");
        JSONObject answer = new JSONObject(flow().handle(change("map", "plex:111")));
        assertEquals("mapped", answer.getString("status"));
        assertEquals("Mapped: The Jungle Book", answer.getString("message"));
        assertEquals("plex:111", answer.getJSONObject("admin").getJSONObject("mapping").getString("contentId"));
        Fakes.Call call = http.calls.get(0);
        assertEquals("https://home.example/api/v1/device/phone/nfc/admin", call.url);
        JSONObject body = sent(call);
        assertEquals("map", body.getString("op"));
        assertEquals(UID, body.getString("uid"));
        assertEquals("plex:111", body.getString("contentId"));
        assertEquals("unlocked", body.getString("lockState"));
        assertEquals("req-0001", body.getString("requestId"));
        assertTrue(body.isNull("proof"));
        assertEquals("Bearer t", call.headers.get("Authorization"));
    }

    @Test public void aTriggerPostsItsActionFields() throws Exception {
        http.then(200, "{'ok':true,'status':'admin','admin':{'uid':'"+UID+"','revision':'"+REV+"','state':'action','kind':'action','mapping':{'trigger':{'action':'scene','scene':'scene.movie_night'}}}}");
        JSONObject trigger = new JSONObject().put("action", "scene").put("scene", "movie_night");
        JSONObject request = new JSONObject().put("op","manager").put("action","save").put("uid", UID)
                .put("revision", REV).put("assignment", new JSONObject().put("trigger", trigger));
        JSONObject answer = new JSONObject(flow().handle(request.toString()));
        assertEquals("admin", answer.getString("status"));
        assertEquals("scene.movie_night", sent(http.calls.get(0)).getJSONObject("trigger").getString("scene"));
        assertEquals("scene", answer.getJSONObject("admin").getJSONObject("mapping").getJSONObject("trigger").getString("action"));
    }

    private static final String REV = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";

    @Test public void managerNeverFallsBackToTaps() throws Exception {
        http.then(403, "{}").then(404, "{}").thenUnreachable().thenUnreachable()
            .then(200, "bad").then(401, "{}").then(200, "{'ok':true,'status':'admin','admin':{}}");
        TagManagerClient manager = flow().manager("unlocked");
        for (String expected : new String[]{"denied","unsupported","unavailable","unavailable","denied","unavailable"}) {
            JSONObject result = manager.read(UID);
            assertEquals(expected, result.getString("status"));
            assertFalse(result.has("admin"));
        }
        int tapPostsDuringInspection = 0;
        for (Fakes.Call call : http.calls) {
            if (call.url.endsWith("/taps")) tapPostsDuringInspection++;
            assertEquals("read", sent(call).getString("op"));
        }
        assertEquals(0, tapPostsDuringInspection);
    }

    @Test public void nestedActionUsesServerSubjectAndStableRevision() throws Exception {
        String subject = "v2:map:04aa:req-0001:" + REV + ":3c5453dbef14314b386b4dcc34df59d58e094fb5415623b7a0d47497bc25dd2d";
        http.thenUnreachable().then(428, "{'challenge':{'id':'n','nonce':'x','subject':'"+subject+"'}}").then(409, "{}");
        identity.results.add(Result.of(Status.CONFIRMED, "bio-1", "sig", null));
        JSONObject value = new JSONObject("{'trigger':{'endpoint':' demo ','params':{'2':[2.0,-0.0,1e-7],'10':{'é':'a/b'}},'action':'script'}}");
        assertEquals("conflict", flow().manager("unlocked").save("04aa", REV, value).getString("status"));
        assertTrue(identity.requests.get(0).statement.contains(subject));
        for (Fakes.Call call : http.calls) {
            assertEquals(REV, sent(call).getString("revision"));
            assertEquals("req-0001", sent(call).getString("requestId"));
        }
        assertTrue(sent(http.calls.get(2)).has("proof"));
    }

    @Test public void personPreviewThroughManager() throws Exception {
        http.then(200, "{'ok':true,'status':'admin','admin':{'uid':'04aa','revision':'"+REV+"','state':'person','kind':'person','mapping':{'personId':'p','thumb':'/pic'}}}");
        JSONObject personDetail = new JSONObject(flow().handle("{'op':'manager','action':'read','uid':'04aa'}")).getJSONObject("admin");
        assertEquals("person", personDetail.getString("state"));
        assertEquals("https://home.example/pic", personDetail.getJSONObject("mapping").getString("thumb"));
    }

    @Test public void removePostsNoContentId() throws Exception {
        http.then(200, "{\"ok\":true,\"status\":\"removed\",\"admin\":{\"state\":\"unmapped\",\"uid\":\"" + UID + "\"},\"response\":{\"title\":\"Mapping removed\"}}");
        JSONObject answer = new JSONObject(flow().handle(change("remove", null)));
        assertEquals("removed", answer.getString("status"));
        assertFalse(sent(http.calls.get(0)).has("contentId"));
    }

    @Test public void aLostReplyIsSentOnceMoreWithTheSameRequestId() throws Exception {
        http.thenUnreachable().then(200, "{\"ok\":true,\"status\":\"mapped\",\"response\":{\"title\":\"Mapped\"}}");
        JSONObject answer = new JSONObject(flow().handle(change("map", "plex:111")));
        assertEquals("mapped", answer.getString("status"));
        assertEquals(2, http.calls.size());
        assertEquals(sent(http.calls.get(0)).getString("requestId"), sent(http.calls.get(1)).getString("requestId"));
    }

    @Test public void homeNotReachedSaysNothingWasChanged() throws Exception {
        http.thenUnreachable().thenUnreachable();
        JSONObject answer = new JSONObject(flow().handle(change("map", "plex:111")));
        assertEquals("unreachable", answer.getString("status"));
        assertEquals("Home not reached", answer.getString("message"));
    }

    @Test public void aStickerAndAnUnknownTagAreAnswersNotFailures() throws Exception {
        http.then(200, "{\"ok\":false,\"status\":\"STICKER_TAG\",\"response\":{\"title\":\"Stickers are changed at home\"}}");
        JSONObject answer = new JSONObject(flow().handle(change("map", "plex:111")));
        assertEquals("STICKER_TAG", answer.getString("status"));
        assertEquals("Stickers are changed at home", answer.getString("message"));
    }

    @Test public void aPhoneThatIsNotAnAdminIsToldSo() throws Exception {
        http.then(403, "{\"ok\":false,\"status\":\"NOT_ADMIN\",\"response\":{\"title\":\"This phone cannot change tags\"}}");
        JSONObject answer = new JSONObject(flow().handle(change("remove", null)));
        assertEquals("NOT_ADMIN", answer.getString("status"));
    }

    // --- the fingerprint ---

    @Test public void aChangeThatNeedsAFingerprintIsSignedForExactlyThatChange() throws Exception {
        http.then(428, "{\"ok\":false,\"status\":\"CONFIRMATION_REQUIRED\",\"challenge\":{\"id\":\"n1\",\"nonce\":\"AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8\"}}")
                .then(200, "{\"ok\":true,\"status\":\"mapped\",\"response\":{\"title\":\"Mapped\"}}");
        identity.results.add(Result.of(Status.CONFIRMED, "bio-1", "sig-1", null));
        JSONObject answer = new JSONObject(flow().handle(change("map", "plex:111")));
        assertEquals("mapped", answer.getString("status"));
        assertEquals(1, identity.requests.size());
        assertEquals("nfc:admin", identity.requests.get(0).context);
        String expected = ProofStatement.build("phone", "bio-1", "nfc:admin", "map:" + UID + ":plex:111:req-0001", ProofStatement.emptyDigest(),
                "AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8", AT);
        assertEquals(expected, identity.requests.get(0).statement);
        JSONObject second = sent(http.calls.get(1));
        assertEquals("req-0001", second.getString("requestId"));
        assertEquals("n1", second.getJSONObject("proof").getString("nonceId"));
        assertEquals("sig-1", second.getJSONObject("proof").getString("signature"));
    }

    @Test public void aRemoveIsSignedWithADashForItsContent() throws Exception {
        http.then(428, "{\"ok\":false,\"status\":\"CONFIRMATION_REQUIRED\",\"challenge\":{\"id\":\"n1\",\"nonce\":\"nonce1\"}}")
                .then(200, "{\"ok\":true,\"status\":\"removed\",\"response\":{\"title\":\"Mapping removed\"}}");
        identity.results.add(Result.of(Status.CONFIRMED, "bio-1", "sig-1", null));
        flow().handle(change("remove", null));
        assertTrue(identity.requests.get(0).statement, identity.requests.get(0).statement.contains("\nremove:" + UID + ":-:req-0001\n"));
    }

    @Test public void aFingerprintThatIsNotConfirmedSendsNothingMore() throws Exception {
        http.then(428, "{\"ok\":false,\"status\":\"CONFIRMATION_REQUIRED\",\"challenge\":{\"id\":\"n1\",\"nonce\":\"nonce1\"}}");
        identity.results.add(Result.of(Status.CANCELLED, null, null, null));
        JSONObject answer = new JSONObject(flow().handle(change("map", "plex:111")));
        assertEquals("not_confirmed", answer.getString("status"));
        assertEquals(1, http.calls.size());
    }

    @Test public void aProofIsNeverSentTwice() throws Exception {
        http.then(428, "{\"ok\":false,\"status\":\"CONFIRMATION_REQUIRED\",\"challenge\":{\"id\":\"n1\",\"nonce\":\"nonce1\"}}")
                .thenUnreachable().then(200, "{\"ok\":true,\"status\":\"mapped\"}");
        identity.results.add(Result.of(Status.CONFIRMED, "bio-1", "sig-1", null));
        JSONObject answer = new JSONObject(flow().handle(change("map", "plex:111")));
        assertEquals("unreachable", answer.getString("status"));
        assertEquals(2, http.calls.size());
    }

    // --- guards ---

    @Test public void aMalformedRequestIsRefusedBeforeAnythingIsSent() throws Exception {
        TapFlow f = flow();
        for (String bad : new String[] {
                new JSONObject().put("op", "admin").put("action", "delete").put("uid", UID).toString(),
                new JSONObject().put("op", "admin").put("action", "map").put("uid", UID).toString(),
                new JSONObject().put("op", "admin").put("action", "map").put("uid", "04:A1").put("contentId", "plex:1").toString(),
                new JSONObject().put("op", "admin").put("action", "remove").put("uid", "").toString() }) {
            assertFalse(bad, new JSONObject(f.handle(bad)).getBoolean("ok"));
        }
        assertTrue(http.calls.isEmpty());
    }

    @Test public void nfcSwitchedOffChangesNothing() throws Exception {
        switchedOn = false;
        JSONObject answer = new JSONObject(flow().handle(change("map", "plex:111")));
        assertEquals("OFF", answer.getString("status"));
        assertTrue(http.calls.isEmpty());
    }

    @Test public void nothingSecretIsLogged() throws Exception {
        http.then(428, "{\"ok\":false,\"status\":\"CONFIRMATION_REQUIRED\",\"challenge\":{\"id\":\"n1\",\"nonce\":\"nonce-secret\"}}")
                .then(200, "{\"ok\":true,\"status\":\"mapped\"}");
        identity.results.add(Result.of(Status.CONFIRMED, "bio-1", "sig-secret", null));
        flow().handle(change("map", "plex:111"));
        for (String line : log) {
            assertFalse(line, line.contains(UID) || line.contains("sig-secret") || line.contains("nonce-secret") || line.contains("Bearer"));
        }
        assertNull(null);
    }

    @Test public void runRequiresConfirmationAndBindsRevision() throws Exception {
        TapFlow flow = flow();
        JSONObject request = new JSONObject().put("op", "manager").put("action", "run").put("uid", UID)
                .put("revision", REV).put("lockState","unlocked");
        assertFalse(new JSONObject(flow.handle(request.toString())).getBoolean("ok"));
        assertTrue(http.calls.isEmpty());
        String subject = "run:" + UID + ":req-0001:" + REV;
        http.then(428, "{'challenge':{'id':'n','nonce':'x','subject':'"+subject+"'}}")
                .then(200, "{'ok':true,'status':'triggered'}");
        identity.results.add(Result.of(Status.CONFIRMED, "bio-1", "sig", null));
        assertEquals("triggered",new JSONObject(flow.handle(request.put("confirmed",true).toString())).getString("status"));
        assertEquals("nfc:tap",identity.requests.get(0).context);
        assertTrue(identity.requests.get(0).statement.contains(subject));
        for (Fakes.Call call : http.calls) {
            assertTrue(call.url.endsWith("/taps"));
            assertEquals(REV,sent(call).getString("runRevision"));
            assertEquals("req-0001",sent(call).getString("tapId"));
        }
    }

    @Test public void wrongSubjectNeverPrompts() throws Exception {
        http.then(428, "{'challenge':{'id':'n','nonce':'x','subject':'wrong'}}");
        assertEquals("denied",flow().manager("unlocked").remove(UID, REV).getString("status"));
        assertTrue(identity.requests.isEmpty());
        assertEquals(1,http.calls.size());
    }

    @Test public void managerListsThenSavesAndRemovesPerson() throws Exception {
        http.then(200, "{'ok':true,'status':'listed','tags':[{'uid':'04aa','kind':'person','thumb':'/pic'}]}")
            .then(200, "{'ok':true,'status':'admin','admin':{'uid':'04aa','revision':'"+REV+"','state':'person','kind':'person','mapping':{'personId':'p'}}}")
            .then(200, "{'ok':true,'status':'admin','admin':{'uid':'04aa','revision':'"+REV+"','state':'unmapped','kind':'unmapped','mapping':null}}");
        TagManagerClient manager = flow().manager("unlocked");
        assertEquals("https://home.example/pic", manager.read(null).getJSONArray("tags").getJSONObject(0).getString("thumb"));
        assertFalse(sent(http.calls.get(0)).has("uid"));
        assertEquals("person", manager.save("04aa", REV, new JSONObject().put("personId", " p ")).getJSONObject("admin").getString("state"));
        assertEquals("p", sent(http.calls.get(1)).getString("personId"));
        assertEquals("unmapped", manager.remove("04aa", REV).getJSONObject("admin").getString("state"));
        assertEquals("remove", sent(http.calls.get(2)).getString("op"));
        assertEquals(REV, sent(http.calls.get(2)).getString("revision"));
        for (Fakes.Call call : http.calls) assertTrue(call.url.endsWith("/admin"));
    }

    @Test public void unassignedDetailRequiresExplicitNullMapping() throws Exception {
        String prefix = "{'ok':true,'status':'admin','admin':{'uid':'04aa','revision':'" + REV
                + "','state':'unmapped','kind':'unmapped'";
        http.then(200, prefix + "}}").then(200, prefix + ",'mapping':null}}");
        TagManagerClient manager = flow().manager("unlocked");

        JSONObject incomplete = manager.read("04aa");
        assertEquals("unavailable", incomplete.getString("status"));
        assertFalse(incomplete.has("admin"));

        JSONObject unassigned = manager.read("04aa");
        assertTrue(unassigned.getBoolean("ok"));
        assertEquals("unmapped", unassigned.getJSONObject("admin").getString("state"));
        assertEquals(JSONObject.NULL, unassigned.getJSONObject("admin").get("mapping"));
    }

    @Test public void managerRejectsRedirectedDetailAndInvalidAssignments() throws Exception {
        http.then(200, "{'ok':true,'status':'admin','admin':{'uid':'04bb','revision':'"+REV+"','state':'unmapped','kind':'unmapped','mapping':null}}");
        TagManagerClient manager = flow().manager("unlocked");
        assertFalse(manager.read("04aa").has("admin"));
        assertFalse(manager.save(UID, REV, new JSONObject().put("runRevision", REV)).getBoolean("ok"));
        assertFalse(manager.remove(UID, "").getBoolean("ok"));
        assertEquals(1, http.calls.size());
    }

    @Test public void legacyUidDoesNotHideSupportedTags() throws Exception {
        http.then(200, "{'ok':true,'status':'listed','tags':[{'uid':'oldtag','kind':'content'},"
                + "{'uid':'1001','kind':'person'},{'uid':'04050607','kind':'action'}]}");
        JSONObject result = flow().manager("unlocked").read(null);
        assertTrue(result.getBoolean("ok"));
        assertEquals(2, result.getJSONArray("tags").length());
        assertEquals("1001", result.getJSONArray("tags").getJSONObject(0).getString("uid"));
        assertEquals("04050607", result.getJSONArray("tags").getJSONObject(1).getString("uid"));
    }
}
