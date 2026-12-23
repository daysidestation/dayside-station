package dev.daysidestation.dayside.cap.nfctap;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

import dev.daysidestation.dayside.core.ProofStatement;
import dev.daysidestation.dayside.core.spi.IdentityConfirmation;
import dev.daysidestation.dayside.core.spi.IdentityConfirmation.Result;
import dev.daysidestation.dayside.core.spi.IdentityConfirmation.Status;

import org.json.JSONObject;
import org.junit.Test;

import java.util.ArrayList;
import java.util.List;

public class TapFlowTest {
    private static final String AT = "2026-12-08T12:00:00-08:00";
    private static final String OK = "{\"ok\":true,\"status\":\"triggered\",\"response\":{\"attention\":\"heads-up\",\"title\":\"TV: ambience\"}}";

    private final Fakes.ScriptedHttp http = new Fakes.ScriptedHttp();
    private final Fakes.Identity identity = new Fakes.Identity();
    private final List<JSONObject> shown = new ArrayList<>();
    private final List<String> log = new ArrayList<>();
    private String setting = "allow";
    private boolean switchedOn = true;
    private int ids;

    private TapFlow flow() {
        TapClient client = new TapClient(http, p -> "https://home.example" + p, () -> "phone", () -> "t", () -> AT, log::add);
        return new TapFlow(client, () -> switchedOn, () -> identity, () -> setting, () -> "phone", () -> "tap-000" + (++ids), () -> AT, shown::add, log::add);
    }

    private static String tap(String lockState) throws Exception {
        return new JSONObject().put("op", "tap").put("uid", "04a1b2c3d4e5f6").put("lockState", lockState).put("screen", "on").toString();
    }

    private static JSONObject sent(Fakes.Call call) throws Exception { return new JSONObject(call.body); }

    @Test public void allowSendsALockedTapAndShowsHomesCard() throws Exception {
        http.then(200, OK);
        JSONObject answer = new JSONObject(flow().handle(tap("locked")));
        assertEquals("done", answer.getString("effect"));
        assertEquals("locked", sent(http.calls.get(0)).getString("lockState"));
        assertEquals("TV: ambience", shown.get(0).getString("title"));
    }

    @Test public void everyTapLogsItsLockStateScreenAndSetting() throws Exception {
        http.then(200, OK);
        flow().handle(tap("locked"));
        assertTrue(log.get(0), log.get(0).contains("lock=locked screen=on whenLocked=allow -> send"));
        for (String line : log) assertTrue(line, !line.contains("04a1b2c3d4e5f6"));
    }

    @Test public void unlockAsksTheActivityAndSendsTheSameTapOnceUnlocked() throws Exception {
        setting = "unlock";
        TapFlow f = flow();
        JSONObject answer = new JSONObject(f.handle(tap("locked")));
        assertEquals("unlock", answer.getString("effect"));
        assertTrue(http.calls.isEmpty());
        http.then(200, OK);
        String tapId = answer.getString("tapId");
        new JSONObject(f.handle(new JSONObject().put("op", "unlocked").put("tapId", tapId).toString()));
        JSONObject body = sent(http.calls.get(0));
        assertEquals(tapId, body.getString("tapId"));
        assertEquals("unlocked", body.getString("lockState"));
        assertEquals(1, shown.size());
    }

    @Test public void anUnlockRefusedSendsNothing() throws Exception {
        setting = "unlock";
        TapFlow f = flow();
        String tapId = new JSONObject(f.handle(tap("locked"))).getString("tapId");
        f.handle(new JSONObject().put("op", "unlock-cancelled").put("tapId", tapId).toString());
        f.handle(new JSONObject().put("op", "unlocked").put("tapId", tapId).toString());
        assertTrue(http.calls.isEmpty());
    }

    @Test public void homesUnlockRequiredAsksForTheLockScreenThenResends() throws Exception {
        http.then(200, "{\"ok\":false,\"status\":\"UNLOCK_REQUIRED\",\"response\":{\"title\":\"Unlock to use this sticker\"}}")
                .then(200, OK);
        TapFlow f = flow();
        JSONObject answer = new JSONObject(f.handle(tap("locked")));
        assertEquals("unlock", answer.getString("effect"));
        assertTrue(shown.isEmpty());
        f.handle(new JSONObject().put("op", "unlocked").put("tapId", answer.getString("tapId")).toString());
        assertEquals(2, http.calls.size());
        assertEquals(sent(http.calls.get(0)).getString("tapId"), sent(http.calls.get(1)).getString("tapId"));
        assertEquals("TV: ambience", shown.get(0).getString("title"));
    }

    @Test public void biometricAsksForAFingerprintWithNoProofBeforeSending() throws Exception {
        setting = "biometric";
        identity.results.add(Result.of(Status.CONFIRMED, null, null, null));
        http.then(200, OK);
        flow().handle(tap("locked"));
        assertEquals(1, identity.requests.size());
        assertNull(identity.requests.get(0).statement);
        assertEquals(IdentityConfirmation.Strength.STRONG, identity.requests.get(0).strength);
        assertEquals(1, http.calls.size());
    }

    @Test public void biometricCancelledSendsNothing() throws Exception {
        setting = "biometric";
        identity.results.add(Result.of(Status.CANCELLED, null, null, null));
        JSONObject answer = new JSONObject(flow().handle(tap("locked")));
        assertEquals("done", answer.getString("effect"));
        assertTrue(http.calls.isEmpty());
        assertEquals("Not sent", shown.get(0).getString("title"));
    }

    @Test public void biometricWithNoFingerprintEnrolledFallsBackToUnlock() throws Exception {
        setting = "biometric";
        identity.strong = Status.UNAVAILABLE;
        assertEquals("unlock", new JSONObject(flow().handle(tap("locked"))).getString("effect"));
    }

    @Test public void a428SignsTheNfcTapStatementForThisTapWithTheBiometricKey() throws Exception {
        http.then(428, "{\"ok\":false,\"code\":\"CONFIRMATION_REQUIRED\",\"challenge\":{\"id\":\"c-9\",\"nonce\":\"bm9uY2U\",\"expiresAt\":\"x\"}}")
                .then(200, OK);
        identity.results.add(Result.of(Status.CONFIRMED, "bio-1", "c2lnbmF0dXJlLXNpZ25hdHVyZQ", null));
        flow().handle(tap("unlocked"));
        String tapId = sent(http.calls.get(0)).getString("tapId");
        IdentityConfirmation.Request asked = identity.requests.get(0);
        assertEquals(IdentityConfirmation.Strength.STRONG, asked.strength);
        assertEquals("nfc:tap", asked.context);
        assertEquals(ProofStatement.build("phone", "bio-1", "nfc:tap", tapId, ProofStatement.emptyDigest(), "bm9uY2U", AT), asked.statement);
        JSONObject proof = sent(http.calls.get(1)).getJSONObject("proof");
        assertEquals("bio-1", proof.getString("keyId"));
        assertEquals("c-9", proof.getString("nonceId"));
        assertEquals(AT, proof.getString("signedAt"));
        assertEquals("c2lnbmF0dXJlLXNpZ25hdHVyZQ", proof.getString("signature"));
        assertEquals("TV: ambience", shown.get(0).getString("title"));
    }

    @Test public void a428WithNoActiveBiometricKeySendsNothingMoreAndSaysSo() throws Exception {
        http.then(428, "{\"challenge\":{\"id\":\"c-9\",\"nonce\":\"n\"}}");
        identity.strong = Status.UNAVAILABLE;
        flow().handle(tap("unlocked"));
        assertEquals(1, http.calls.size());
        assertTrue(identity.requests.isEmpty());
        assertEquals("Not confirmed", shown.get(0).getString("title"));
    }

    @Test public void aMalformedUidIsRefusedWithoutSending() throws Exception {
        String req = new JSONObject().put("op", "tap").put("uid", "zz;drop").put("lockState", "unlocked").toString();
        assertEquals(false, new JSONObject(flow().handle(req)).getBoolean("ok"));
        assertTrue(http.calls.isEmpty());
    }

    @Test public void thePortIsNamedNfc() {
        assertEquals("nfc", NfcTapCapability.PORT);
    }

    @Test public void switchedOffATapIsIgnoredAndSaysSo() throws Exception {
        switchedOn = false;
        JSONObject answer = new JSONObject(flow().handle(tap("unlocked")));
        assertEquals("done", answer.getString("effect"));
        assertTrue(http.calls.isEmpty());
        assertTrue(shown.isEmpty());
        assertEquals(java.util.Arrays.asList("nfc tap ignored: switched off"), log);
    }

    @Test public void switchedOffWhileWaitingForTheLockScreenSendsNothing() throws Exception {
        setting = "unlock";
        TapFlow f = flow();
        String tapId = new JSONObject(f.handle(tap("locked"))).getString("tapId");
        switchedOn = false;
        f.handle(new JSONObject().put("op", "unlocked").put("tapId", tapId).toString());
        assertTrue(http.calls.isEmpty());
        assertTrue(log.toString(), log.contains("nfc tap ignored: switched off"));
    }

    @Test public void switchedOnATapIsSent() throws Exception {
        http.then(200, OK);
        flow().handle(tap("unlocked"));
        assertEquals(1, http.calls.size());
    }

    @Test public void aStickerThatNeedsASwitchedOffFingerprintSaysWhereToTurnItOn() throws Exception {
        http.then(428, "{\"challenge\":{\"id\":\"c-9\",\"nonce\":\"n\"}}");
        identity.strong = Status.UNAVAILABLE;
        identity.reason = IdentityConfirmation.SWITCHED_OFF;
        flow().handle(tap("unlocked"));
        assertEquals(1, http.calls.size());
        assertTrue(identity.requests.isEmpty());
        assertEquals("Needs a fingerprint", shown.get(0).getString("title"));
        assertEquals("Turned off on the This device page.", shown.get(0).getString("body"));
    }

    @Test public void actionGoesStraightToDispatch() throws Exception {
        http.then(200, OK);
        TapFlow flow = flow();
        assertTrue(!new JSONObject(flow.handle("{'op':'edit-mode'}")).getBoolean("ok"));
        boolean actionOpenedEditor = "admin".equals(new JSONObject(flow.handle(tap("unlocked"))).getString("effect"));
        int normalActionPosts = http.calls.size();
        assertEquals(1, normalActionPosts);
        org.junit.Assert.assertFalse(actionOpenedEditor);
        assertTrue(http.calls.get(0).url.endsWith("/taps"));
        assertTrue(!sent(http.calls.get(0)).has("edit"));
    }
}
