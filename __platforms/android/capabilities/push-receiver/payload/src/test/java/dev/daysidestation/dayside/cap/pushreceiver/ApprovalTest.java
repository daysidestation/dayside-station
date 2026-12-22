package dev.daysidestation.dayside.cap.pushreceiver;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

import dev.daysidestation.dayside.core.ProofStatement;
import dev.daysidestation.dayside.core.spi.IdentityConfirmation;

import org.json.JSONArray;
import org.json.JSONObject;
import org.junit.Test;

import java.io.File;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.security.Signature;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Base64;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.concurrent.atomic.AtomicReference;

public class ApprovalTest {
    private static final String RID = "apr-0123456789abcdef";
    private static final String NONCE = "bm9uY2Utbm9uY2Utbm9uY2Utbm9uY2U";
    private static final String AT = "2026-12-08T10:00:00-08:00";
    private static final String P = "APPROVAL_" + RID + "_";

    static JSONObject block(String tier, String denyMessage) throws Exception {
        return new JSONObject()
                .put("requestId", RID).put("tier", tier).put("nonceId", "c-n1").put("nonce", NONCE)
                .put("requiresUnlock", true)
                .put("defaultTerms", new JSONObject().put("minutes", 15))
                .put("presets", new JSONArray()
                        .put(new JSONObject().put("id", "15m").put("label", "15 min").put("terms", new JSONObject().put("minutes", 15)))
                        .put(new JSONObject().put("id", "today").put("label", "Today").put("terms", new JSONObject().put("until", "end_of_day"))))
                .put("custom", new JSONArray().put("minutes").put("until").put("scope"))
                .put("minutes", new JSONObject().put("min", 5).put("max", 60))
                .put("item", new JSONObject().put("contentId", "piano-game:skyline").put("label", "Skyline"))
                .put("denyMessage", denyMessage)
                .put("expiresAt", "2026-12-08T10:20:00-08:00");
    }

    static JSONObject notification(JSONObject approval) throws Exception {
        return new JSONObject().put("id", "n-1").put("category", "approval").put("title", "A learner asks")
                .put("presentation", new JSONObject().put("tag", "approval-" + RID))
                .put("actions", new JSONArray()
                        .put(new JSONObject().put("id", P + "APPROVE").put("kind", "button").put("label", "Approve"))
                        .put(new JSONObject().put("id", P + "P_15m").put("kind", "button").put("label", "15 min"))
                        .put(new JSONObject().put("id", P + "TERMS").put("kind", "button").put("label", "Other terms"))
                        .put(new JSONObject().put("id", P + "DENY").put("kind", "reply").put("label", "Deny").put("destructive", true)))
                .put("approval", approval);
    }

    static ApprovalPrompt prompt(String tier, String deny) throws Exception {
        ApprovalPrompt p = ApprovalPrompt.of(notification(block(tier, deny)));
        assertNotNull(p);
        return p;
    }

    // ---- the block ----

    @Test public void parsesTheApprovalBlock() throws Exception {
        ApprovalPrompt p = prompt("low", "optional");
        assertEquals(RID, p.requestId);
        assertEquals(2, p.presets.size());
        assertEquals(new HashSet<>(Arrays.asList("minutes", "until", "scope")), p.custom);
        assertEquals(5, p.minMinutes);
        assertEquals(60, p.maxMinutes);
        assertFalse(p.high());
    }

    @Test public void rejectsAMalformedBlock() throws Exception {
        assertNull(ApprovalPrompt.parse(block("low", "optional").put("requestId", "apr-x\nhi")));
        assertNull(ApprovalPrompt.parse(block("low", "optional").put("requestId", "req-0123456789abcdef")));
        assertNull(ApprovalPrompt.parse(block("low", "optional").put("nonce", "short")));
        assertNull(ApprovalPrompt.parse(block("low", "optional").put("nonce", "not base64url!!!!!!!!!")));
        assertNull(ApprovalPrompt.parse(block("medium", "optional")));
        assertNull(ApprovalPrompt.parse(block("low", "sometimes")));
        assertNull(ApprovalPrompt.parse(block("low", "optional").put("custom", new JSONArray().put("days"))));
        assertNull(ApprovalPrompt.parse(block("low", "optional").put("defaultTerms", "x")));
        // Not an approval push at all.
        assertNull(ApprovalPrompt.of(notification(block("low", "optional")).put("category", "system")));
    }

    @Test public void scopeIsOfferedOnlyWithAnItem() throws Exception {
        JSONObject b = block("low", "optional");
        b.remove("item");
        ApprovalPrompt p = ApprovalPrompt.parse(b);
        assertFalse(p.custom.contains("scope"));
        assertTrue(p.sheet().isNull("scope"));
    }

    // ---- the decision for each action ----

    @Test public void eachActionMakesItsDecision() throws Exception {
        ApprovalPrompt p = prompt("low", "optional");
        ApprovalDecision approve = ApprovalDecision.choose(p, P + "APPROVE", null, null);
        assertEquals("approve", approve.decision);
        assertEquals(15, approve.terms.get("minutes"));

        ApprovalDecision preset = ApprovalDecision.choose(p, P + "P_today", null, null);
        assertEquals("end_of_day", preset.terms.get("until"));

        ApprovalDecision custom = ApprovalDecision.choose(p, P + "TERMS", new JSONObject().put("minutes", 30).put("scope", true), null);
        assertEquals(30, custom.terms.get("minutes"));
        assertEquals("piano-game:skyline", ((Map<?, ?>) custom.terms.get("scope")).get("contentId"));

        ApprovalDecision deny = ApprovalDecision.choose(p, P + "DENY", null, "  not now  ");
        assertEquals("deny", deny.decision);
        assertNull(deny.terms);
        assertEquals("not now", deny.message);
    }

    @Test public void refusesTermsOutsideTheOffer() throws Exception {
        ApprovalPrompt p = prompt("low", "optional");
        assertEquals(ApprovalDecision.TERMS_INVALID, ApprovalDecision.choose(p, P + "TERMS", new JSONObject().put("minutes", 61), null).refusal);
        assertEquals(ApprovalDecision.TERMS_INVALID, ApprovalDecision.choose(p, P + "TERMS", new JSONObject().put("minutes", 4), null).refusal);
        assertEquals(ApprovalDecision.TERMS_INVALID, ApprovalDecision.choose(p, P + "TERMS", new JSONObject().put("until", "tomorrow"), null).refusal);
        assertEquals(ApprovalDecision.TERMS_INVALID, ApprovalDecision.choose(p, P + "TERMS",
                new JSONObject().put("minutes", 10).put("until", "end_of_day"), null).refusal);
        assertEquals(ApprovalDecision.TERMS_INVALID, ApprovalDecision.choose(p, P + "TERMS", null, null).refusal);
        assertEquals(ApprovalDecision.UNKNOWN_ACTION, ApprovalDecision.choose(p, P + "P_never", null, null).refusal);
        assertEquals(ApprovalDecision.WRONG_REQUEST, ApprovalDecision.choose(p, "APPROVAL_apr-other0000000000_APPROVE", null, null).refusal);
    }

    @Test public void denyMessageRules() throws Exception {
        String longMessage = new String(new char[201]).replace('\0', 'x');
        assertEquals(ApprovalDecision.MESSAGE_TOO_LONG,
                ApprovalDecision.choose(prompt("low", "optional"), P + "DENY", null, longMessage).refusal);
        assertEquals(200, ApprovalDecision.choose(prompt("low", "optional"), P + "DENY", null,
                new String(new char[200]).replace('\0', 'x')).message.length());
        assertEquals(ApprovalDecision.MESSAGE_REQUIRED, ApprovalDecision.choose(prompt("low", "required"), P + "DENY", null, "   ").refusal);
        assertEquals(ApprovalDecision.MESSAGE_REQUIRED, ApprovalDecision.choose(prompt("low", "required"), P + "DENY", null, null).refusal);
        assertNull(ApprovalDecision.choose(prompt("low", "optional"), P + "DENY", null, null).message);
        // off: a typed message is never sent.
        ApprovalDecision off = ApprovalDecision.choose(prompt("low", "off"), P + "DENY", null, "hidden");
        assertTrue(off.ok());
        assertNull(off.message);
    }

    // ---- the statement, against the shared fixture ----

    @Test public void theStatementMatchesTheSharedFixture() throws Exception {
        File f = new File("../../../../../shared/contracts/fixtures/proof-statement.json");
        JSONArray cases = new JSONObject(new String(Files.readAllBytes(f.toPath()), StandardCharsets.UTF_8)).getJSONArray("cases");
        int checked = 0;
        for (int i = 0; i < cases.length(); i++) {
            JSONObject c = cases.getJSONObject(i);
            JSONObject in = c.getJSONObject("input");
            if (!"approval:decide".equals(in.getString("context")) || in.isNull("decision")) continue;
            JSONObject d = in.getJSONObject("decision");
            Map<String, Object> terms = d.isNull("terms") ? null : ApprovalDecision.toMap(d.getJSONObject("terms"));
            String message = d.isNull("message") ? null : d.getString("message");
            assertEquals(c.getString("digest"), ProofStatement.digest(d.getString("decision"), terms, message));
            checked++;
        }
        assertTrue("the fixture has approval cases", checked > 0);
    }

    @Test public void eachActionSignsTheStatementHomeRebuilds() throws Exception {
        ApprovalPrompt p = prompt("low", "optional");
        Object[][] actions = {
                { P + "APPROVE", null, null, "{\"decision\":\"approve\",\"message\":null,\"terms\":{\"minutes\":15}}" },
                { P + "P_today", null, null, "{\"decision\":\"approve\",\"message\":null,\"terms\":{\"until\":\"end_of_day\"}}" },
                { P + "TERMS", new JSONObject().put("minutes", 30), null, "{\"decision\":\"approve\",\"message\":null,\"terms\":{\"minutes\":30}}" },
                { P + "DENY", null, "Not \"now\"\n— later", "{\"decision\":\"deny\",\"message\":\"Not \\\"now\\\"\\n— later\",\"terms\":null}" },
        };
        for (Object[] a : actions) {
            ApprovalDecision d = ApprovalDecision.choose(p, (String) a[0], (JSONObject) a[1], (String) a[2]);
            String digest = sha256((String) a[3]);
            String expected = String.join("\n", "dayside-proof/v1", "phone", "device-1", "approval:decide", RID, digest, NONCE, AT);
            assertEquals((String) a[0], expected, d.statement("phone", "device-1", p, AT));
        }
    }

    private static String sha256(String text) throws Exception {
        byte[] h = java.security.MessageDigest.getInstance("SHA-256").digest(text.getBytes(StandardCharsets.UTF_8));
        return Base64.getUrlEncoder().withoutPadding().encodeToString(h);
    }

    // ---- the press ----

    static final class FakePoster implements ApprovalPresser.Poster {
        final List<String> bodies = new ArrayList<>();
        int status = 200;
        String reply = "{\"ok\":true}";

        @Override public ApprovalPresser.Reply post(String json) {
            bodies.add(json);
            return new ApprovalPresser.Reply(status, reply);
        }
    }

    private static ApprovalPresser.Outcome press(HelloProverTest.SoftwareKey key, FakePoster poster, ApprovalPrompt p,
                                                 String actionId, JSONObject choice, String reply) {
        AtomicReference<ApprovalPresser.Outcome> out = new AtomicReference<>();
        new ApprovalPresser(() -> key, poster, () -> "phone", () -> AT, line -> { })
                .press(new ApprovalPresser.Press("n-1", actionId, p, choice, reply), out::set);
        return out.get();
    }

    @Test public void aLowTierPressPostsExactlyTheAllowedKeysSignedByTheDeviceKey() throws Exception {
        HelloProverTest.SoftwareKey key = new HelloProverTest.SoftwareKey();
        FakePoster poster = new FakePoster();
        ApprovalPrompt p = prompt("low", "optional");
        ApprovalPresser.Outcome o = press(key, poster, p, P + "P_15m", null, null);
        assertTrue(o.done);
        assertEquals(IdentityConfirmation.Strength.DEVICE, key.asked.get(0).strength);

        JSONObject body = new JSONObject(poster.bodies.get(0));
        List<String> keys = new ArrayList<>();
        body.keys().forEachRemaining(keys::add);
        keys.sort(null);
        assertEquals(Arrays.asList("actionId", "decision", "deviceId", "notificationId", "proof"), keys);
        assertEquals("phone", body.getString("deviceId"));
        assertEquals(15, body.getJSONObject("decision").getJSONObject("terms").getInt("minutes"));
        assertTrue(body.getJSONObject("decision").isNull("message"));
        JSONObject proof = body.getJSONObject("proof");
        List<String> proofKeys = new ArrayList<>();
        proof.keys().forEachRemaining(proofKeys::add);
        proofKeys.sort(null);
        assertEquals(Arrays.asList("keyId", "nonceId", "signature", "signedAt"), proofKeys);
        assertEquals("c-n1", proof.getString("nonceId"));

        Signature v = Signature.getInstance("SHA256withECDSA");
        v.initVerify(key.pair.getPublic());
        v.update(key.asked.get(0).statement.getBytes(StandardCharsets.UTF_8));
        assertTrue(v.verify(Base64.getUrlDecoder().decode(proof.getString("signature"))));
    }

    @Test public void aHighTierApprovalAlwaysAsksForTheFingerprint() throws Exception {
        for (String action : new String[] { P + "APPROVE", P + "P_15m" }) {
            HelloProverTest.SoftwareKey key = new HelloProverTest.SoftwareKey();
            press(key, new FakePoster(), prompt("high", "optional"), action, null, null);
            assertEquals(1, key.asked.size());
            assertEquals(IdentityConfirmation.Strength.STRONG, key.asked.get(0).strength);
        }
        assertEquals(IdentityConfirmation.Strength.STRONG, ApprovalDecision.strength(prompt("high", "off"), ApprovalDecision.APPROVE));
    }

    @Test public void aDenyIsSignedWithTheDeviceKeyOnAnyTier() throws Exception {
        for (String tier : new String[] { "low", "high" }) {
            assertEquals(IdentityConfirmation.Strength.DEVICE, ApprovalDecision.strength(prompt(tier, "optional"), ApprovalDecision.DENY));
            HelloProverTest.SoftwareKey key = new HelloProverTest.SoftwareKey();
            FakePoster poster = new FakePoster();
            ApprovalPresser.Outcome o = press(key, poster, prompt(tier, "optional"), P + "DENY", null, "Not now");
            assertTrue(o.done);
            assertEquals(1, key.asked.size());
            assertEquals(IdentityConfirmation.Strength.DEVICE, key.asked.get(0).strength);
            JSONObject decision = new JSONObject(poster.bodies.get(0)).getJSONObject("decision");
            assertEquals("deny", decision.getString("decision"));
            assertEquals("Not now", decision.getString("message"));
        }
        assertEquals(IdentityConfirmation.Strength.DEVICE, ApprovalDecision.strength(prompt("low", "off"), ApprovalDecision.APPROVE));
    }

    /** Two keys, each ready or not, as biometric's Signer answers them. */
    static final class TwoKeys implements IdentityConfirmation {
        final List<Request> asked = new ArrayList<>();
        boolean deviceReady = true;
        boolean strongReady = true;
        boolean strongSwitchedOff = false;
        @Override public void confirm(Request request, java.util.function.Consumer<Result> done) {
            asked.add(request);
            done.accept(Result.of(Status.CONFIRMED, keyId(request.strength), "c2ln", null));
        }
        private boolean ready(Strength s) { return s == Strength.DEVICE ? deviceReady : strongReady && !strongSwitchedOff; }
        @Override public Status availability(Strength s) { return ready(s) ? Status.CONFIRMED : Status.UNAVAILABLE; }
        @Override public String unavailableReason(Strength s) {
            if (s == Strength.STRONG && strongSwitchedOff) return SWITCHED_OFF;
            return ready(s) ? null : KEY_NOT_ACTIVE;
        }
        @Override public String keyId(Strength s) {
            if (s == Strength.DEVICE) return deviceReady ? "device-1" : null;
            return strongReady ? "bio-1" : null;
        }
    }

    private static ApprovalPresser.Outcome press(IdentityConfirmation id, FakePoster poster, ApprovalPrompt p, String actionId, String reply) {
        AtomicReference<ApprovalPresser.Outcome> out = new AtomicReference<>();
        new ApprovalPresser(() -> id, poster, () -> "phone", () -> AT, line -> { })
                .press(new ApprovalPresser.Press("n-1", actionId, p, null, reply), out::set);
        return out.get();
    }

    @Test public void aDenyFallsBackToTheFingerprintWhenTheDeviceKeyIsNotActive() throws Exception {
        TwoKeys id = new TwoKeys();
        id.deviceReady = false;
        FakePoster poster = new FakePoster();
        ApprovalPresser.Outcome o = press(id, poster, prompt("high", "optional"), P + "DENY", null);
        assertTrue(o.done);
        assertEquals(IdentityConfirmation.Strength.STRONG, id.asked.get(0).strength);
        assertEquals("Deny this request", id.asked.get(0).reason);
        assertEquals("bio-1", new JSONObject(poster.bodies.get(0)).getJSONObject("proof").getString("keyId"));
    }

    @Test public void aDenyWithNeitherKeyReadySendsNothing() throws Exception {
        for (boolean switchedOff : new boolean[] { false, true }) {
            TwoKeys id = new TwoKeys();
            id.deviceReady = false;
            id.strongReady = switchedOff;
            id.strongSwitchedOff = switchedOff;
            FakePoster poster = new FakePoster();
            ApprovalPresser.Outcome o = press(id, poster, prompt("low", "optional"), P + "DENY", null);
            assertFalse(o.done);
            assertEquals("UNAVAILABLE", o.code);
            assertEquals("This phone's key is not confirmed yet.", o.text);
            assertTrue(id.asked.isEmpty());
            assertTrue(poster.bodies.isEmpty());
        }
    }

    @Test public void signingStrengthKeepsWhatIsReadyAndNeverWeakensStrong() throws Exception {
        TwoKeys id = new TwoKeys();
        assertEquals(IdentityConfirmation.Strength.DEVICE, ApprovalPresser.signingStrength(id, IdentityConfirmation.Strength.DEVICE));
        assertEquals(IdentityConfirmation.Strength.STRONG, ApprovalPresser.signingStrength(id, IdentityConfirmation.Strength.STRONG));
        id.strongReady = false;
        assertEquals(IdentityConfirmation.Strength.STRONG, ApprovalPresser.signingStrength(id, IdentityConfirmation.Strength.STRONG));
        id.strongReady = true;
        id.deviceReady = false;
        assertEquals(IdentityConfirmation.Strength.STRONG, ApprovalPresser.signingStrength(id, IdentityConfirmation.Strength.DEVICE));
    }

    @Test public void aLocalRefusalSignsAndSendsNothing() throws Exception {
        HelloProverTest.SoftwareKey key = new HelloProverTest.SoftwareKey();
        FakePoster poster = new FakePoster();
        ApprovalPresser.Outcome o = press(key, poster, prompt("low", "required"), P + "DENY", null, "");
        assertFalse(o.done);
        assertFalse(o.refusedByHome);
        assertEquals(ApprovalDecision.MESSAGE_REQUIRED, o.code);
        assertTrue(key.asked.isEmpty());
        assertTrue(poster.bodies.isEmpty());
    }

    @Test public void noProviderOrNoConfirmationSendsNothing() throws Exception {
        FakePoster poster = new FakePoster();
        AtomicReference<ApprovalPresser.Outcome> out = new AtomicReference<>();
        new ApprovalPresser(() -> null, poster, () -> "phone", () -> AT, line -> { })
                .press(new ApprovalPresser.Press("n-1", P + "APPROVE", prompt("low", "optional"), null, null), out::set);
        assertEquals("NO_IDENTITY", out.get().code);

        HelloProverTest.SoftwareKey refusing = new HelloProverTest.SoftwareKey();
        refusing.answer = IdentityConfirmation.Status.CANCELLED;
        ApprovalPresser.Outcome o = press(refusing, poster, prompt("low", "optional"), P + "APPROVE", null, null);
        assertFalse(o.done);
        assertTrue(poster.bodies.isEmpty());
    }

    /** The fingerprint switched off on This device, as biometric's Signer answers it. */
    static final class SwitchedOff implements IdentityConfirmation {
        final boolean saysSoUpFront;
        final List<Request> asked = new ArrayList<>();
        String keyId = "key-1";
        SwitchedOff(boolean saysSoUpFront) { this.saysSoUpFront = saysSoUpFront; }
        @Override public void confirm(Request request, java.util.function.Consumer<Result> done) {
            asked.add(request);
            done.accept(Result.of(Status.UNAVAILABLE, null, null, SWITCHED_OFF));
        }
        @Override public Status availability(Strength strength) {
            return saysSoUpFront && strength == Strength.STRONG ? Status.UNAVAILABLE : Status.CONFIRMED;
        }
        @Override public String unavailableReason(Strength strength) {
            return saysSoUpFront && strength == Strength.STRONG ? SWITCHED_OFF : null;
        }
        @Override public String keyId(Strength strength) { return keyId; }
    }

    @Test public void aFingerprintSwitchedOffRefusesAHighTierPressOnThePhoneAndSaysWhy() throws Exception {
        for (boolean upFront : new boolean[] { true, false }) {
            SwitchedOff id = new SwitchedOff(upFront);
            FakePoster poster = new FakePoster();
            AtomicReference<ApprovalPresser.Outcome> out = new AtomicReference<>();
            new ApprovalPresser(() -> id, poster, () -> "phone", () -> AT, line -> { })
                    .press(new ApprovalPresser.Press("n-1", P + "APPROVE", prompt("high", "optional"), null, null), out::set);
            ApprovalPresser.Outcome o = out.get();
            assertFalse(o.done);
            assertFalse(o.refusedByHome);
            assertEquals("UNAVAILABLE", o.code);
            assertEquals("Turned off on the This device page.", o.text);
            assertTrue("nothing is sent home", poster.bodies.isEmpty());
        }
    }

    /** Switched off says so even when no fingerprint key was ever made active. */
    @Test public void aFingerprintSwitchedOffWithNoKeySaysItIsTurnedOff() throws Exception {
        SwitchedOff id = new SwitchedOff(true);
        id.keyId = null;
        FakePoster poster = new FakePoster();
        AtomicReference<ApprovalPresser.Outcome> out = new AtomicReference<>();
        new ApprovalPresser(() -> id, poster, () -> "phone", () -> AT, line -> { })
                .press(new ApprovalPresser.Press("n-1", P + "APPROVE", prompt("high", "optional"), null, null), out::set);
        assertEquals("UNAVAILABLE", out.get().code);
        assertEquals("Turned off on the This device page.", out.get().text);
        assertTrue(id.asked.isEmpty());
        assertTrue(poster.bodies.isEmpty());
    }

    @Test public void homesRefusalIsReported() throws Exception {
        FakePoster poster = new FakePoster();
        poster.status = 409;
        poster.reply = "{\"ok\":false,\"code\":\"ALREADY_DECIDED\"}";
        ApprovalPresser.Outcome o = press(new HelloProverTest.SoftwareKey(), poster, prompt("low", "optional"), P + "APPROVE", null, null);
        assertFalse(o.done);
        assertTrue(o.refusedByHome);
        assertEquals("ALREADY_DECIDED", o.code);
        assertEquals("Someone already answered.", o.text);

        poster.status = 401;
        poster.reply = "{\"ok\":false,\"code\":\"DEVICE_UNAUTHORIZED\",\"reason\":\"NONCE_USED\"}";
        o = press(new HelloProverTest.SoftwareKey(), poster, prompt("low", "optional"), P + "APPROVE", null, null);
        assertEquals("DEVICE_UNAUTHORIZED", o.code);
        assertTrue(o.text.contains("NONCE_USED"));
    }

    @Test public void theLogNeverCarriesTheNonceOrTheSignature() throws Exception {
        List<String> lines = new ArrayList<>();
        HelloProverTest.SoftwareKey key = new HelloProverTest.SoftwareKey();
        new ApprovalPresser(() -> key, new FakePoster(), () -> "phone", () -> AT, lines::add)
                .press(new ApprovalPresser.Press("n-1", P + "APPROVE", prompt("low", "optional"), null, null), o -> { });
        assertEquals(1, lines.size());
        assertFalse(lines.get(0).contains(NONCE));
    }

    // ---- the port and the views ----

    static final class Renderer implements PushRenderer {
        final List<String> calls = new ArrayList<>();
        @Override public Result post(JSONObject n) { return new Result(true, "heads-up", "heads-up", null); }
        @Override public void cancel(String id) { calls.add("cancel " + id); }
        @Override public void dismiss(String tag) { calls.add("dismiss " + tag); }
        @Override public void outcome(String tag, String notificationId, String text) { calls.add("outcome " + tag); }
        @Override public void restore(String tag) { calls.add("restore " + tag); }
    }

    private static String portPress(String actionId, String reply) throws Exception {
        JSONObject press = prompt("low", "optional").press(notification(block("low", "optional")), actionId).put("op", "press");
        if (reply != null) press.put("reply", reply);
        return press.toString();
    }

    @Test public void thePortRemovesTheCardHomeTookAndMarksOneHomeRefused() throws Exception {
        Renderer r = new Renderer();
        FakePoster poster = new FakePoster();
        HelloProverTest.SoftwareKey key = new HelloProverTest.SoftwareKey();
        ApprovalPort port = new ApprovalPort(new ApprovalPresser(() -> key, poster, () -> "phone", () -> AT, l -> { }), r);
        JSONObject ok = new JSONObject(port.handle(portPress(P + "APPROVE", null)));
        assertTrue(ok.getBoolean("ok"));
        assertEquals(Arrays.asList("dismiss approval-" + RID), r.calls);

        r.calls.clear();
        poster.status = 409;
        poster.reply = "{\"code\":\"REQUEST_CLOSED\"}";
        assertFalse(new JSONObject(port.handle(portPress(P + "APPROVE", null))).getBoolean("ok"));
        assertEquals(Arrays.asList("outcome approval-" + RID), r.calls);

        r.calls.clear();
        assertFalse(new JSONObject(port.handle(portPress(P + "DENY", new String(new char[300]).replace('\0', 'x')))).getBoolean("ok"));
        assertEquals(Arrays.asList("restore approval-" + RID), r.calls);
    }

    @Test public void theFullScreenViewDrawsTheAnswers() throws Exception {
        JSONObject view = AttentionView.build(notification(block("low", "optional")), "push-tag:approval-" + RID, 0, d -> null, u -> null);
        List<String> ids = new ArrayList<>();
        JSONArray blocks = view.getJSONArray("blocks");
        for (int i = 0; i < blocks.length(); i++) {
            if ("approval".equals(blocks.getJSONObject(i).optString("type"))) ids.add(blocks.getJSONObject(i).getString("actionId"));
        }
        assertEquals(Arrays.asList(P + "APPROVE", P + "P_15m", P + "TERMS", P + "DENY"), ids);
        JSONObject press = view.getJSONObject("approval").getJSONObject("press");
        assertEquals("n-1", press.getString("notificationId"));
        assertFalse(press.has("actionId"));
        assertEquals(RID, view.getJSONObject("approval").getJSONObject("sheet").getString("requestId"));
    }
}
