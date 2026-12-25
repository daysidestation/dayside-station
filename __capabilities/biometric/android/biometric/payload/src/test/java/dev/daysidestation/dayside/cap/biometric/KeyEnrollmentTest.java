package dev.daysidestation.dayside.cap.biometric;

import static org.junit.Assert.assertArrayEquals;
import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

import org.json.JSONObject;
import org.junit.Before;
import org.junit.Test;

import java.util.ArrayList;
import java.util.Base64;
import java.util.List;
import java.util.Map;

public class KeyEnrollmentTest {
    private static final String NONCE = Base64.getUrlEncoder().withoutPadding().encodeToString("nonce-bytes".getBytes());
    private static final String CHALLENGE = "{\"id\":\"c-1\",\"nonce\":\"" + NONCE + "\",\"expiresAt\":\"2026-12-08T10:02:00Z\"}";

    private Fakes.MemoryKeys keys;
    private Fakes.ScriptedHttp http;
    private KeyState state;
    private final List<String> log = new ArrayList<>();
    private KeyEnrollment enrollment;

    @Before public void setUp() throws Exception {
        keys = new Fakes.MemoryKeys();
        http = new Fakes.ScriptedHttp();
        state = Fakes.state();
        enrollment = new KeyEnrollment(http, path -> "https://home" + path, () -> "phone", () -> "inbox-token-xyz",
                keys, state, log::add, () -> "abc123");
    }

    @Test public void enrollsTheDeviceKeyWithItsChainAndRemembersItPending() throws Exception {
        http.reply(200, "{\"keys\":[]}").reply(201, CHALLENGE).reply(202, "{\"ok\":true}");
        Map<String, KeyEnrollment.Outcome> out = enrollment.run(false, false);

        assertEquals(KeyEnrollment.Outcome.ENROLLED_PENDING, out.get(KeyState.DEVICE));
        assertEquals(KeyEnrollment.Outcome.UNCHANGED, out.get(KeyState.BIOMETRIC));
        Fakes.Call challenge = http.calls.get(1);
        assertEquals("https://home/api/v1/device-trust/devices/phone/challenges", challenge.url);
        assertEquals("enroll", new JSONObject(challenge.body).getString("context"));
        assertEquals("Bearer inbox-token-xyz", challenge.headers.get("Authorization"));
        assertArrayEquals("nonce-bytes".getBytes(), keys.lastChallenge.get(Keys.DEVICE_ALIAS));

        JSONObject body = new JSONObject(http.calls.get(2).body);
        assertEquals("https://home/api/v1/device-trust/devices/phone/keys", http.calls.get(2).url);
        assertEquals("device", body.getString("purpose"));
        assertEquals("c-1", body.getString("challengeId"));
        assertTrue(body.getString("keyId").matches("device-\\d{8}-\\d{6}-abc123"));
        assertEquals(2, body.getJSONArray("attestationChain").length());
        assertEquals(Base64.getEncoder().encodeToString("leaf".getBytes()), body.getJSONArray("attestationChain").getString(0));
        assertEquals("pending", state.get(KeyState.DEVICE).status);
        for (String line : log) assertFalse("token in log: " + line, line.contains("inbox-token-xyz"));
    }

    @Test public void enrollsBothKeysWhenABiometricIsReady() throws Exception {
        http.reply(200, "{\"keys\":[]}")
                .reply(201, CHALLENGE).reply(202, "{}")
                .reply(201, CHALLENGE).reply(202, "{}");
        Map<String, KeyEnrollment.Outcome> out = enrollment.run(true, false);
        assertEquals(KeyEnrollment.Outcome.ENROLLED_PENDING, out.get(KeyState.BIOMETRIC));
        assertEquals("biometric", new JSONObject(http.calls.get(4).body).getString("purpose"));
        assertTrue(keys.exists(Keys.BIOMETRIC_ALIAS));
    }

    @Test public void enrollsTheUnlockKeyThatTakesTheScreenLock() throws Exception {
        http.reply(200, "{\"keys\":[]}")
                .reply(201, CHALLENGE).reply(202, "{}")
                .reply(201, CHALLENGE).reply(202, "{}");
        assertEquals(KeyEnrollment.Outcome.ENROLLED_PENDING, enrollment.run(false, true).get(KeyState.UNLOCK));
        assertEquals("unlock", new JSONObject(http.calls.get(4).body).getString("purpose"));
        assertEquals(Keys.Asks.FINGER_OR_SCREEN_LOCK, keys.asked.get(Keys.UNLOCK_ALIAS));
        assertEquals(Keys.Asks.NOTHING, keys.asked.get(Keys.DEVICE_ALIAS));
    }

    @Test public void aRefusedAttestationIsRememberedWithItsReasonAndNotRetriedThisStart() throws Exception {
        http.reply(200, "{\"keys\":[]}").reply(201, CHALLENGE)
                .reply(400, "{\"ok\":false,\"code\":\"ATTESTATION_INVALID\",\"reason\":\"signer_not_allowed\"}");
        assertEquals(KeyEnrollment.Outcome.REFUSED, enrollment.run(false, false).get(KeyState.DEVICE));
        assertEquals("refused", state.get(KeyState.DEVICE).status);
        assertEquals("signer_not_allowed", state.get(KeyState.DEVICE).reason);

        http.reply(200, "{\"keys\":[]}");
        assertEquals(KeyEnrollment.Outcome.UNCHANGED, enrollment.run(false, false).get(KeyState.DEVICE));
        assertEquals(4, http.calls.size());
    }

    @Test public void aKeyIdTakenAtHomeIsReportedAndNotStored() throws Exception {
        http.reply(200, "{\"keys\":[]}").reply(201, CHALLENGE).reply(409, "{\"code\":\"KEY_EXISTS\"}");
        assertEquals(KeyEnrollment.Outcome.KEY_EXISTS, enrollment.run(false, false).get(KeyState.DEVICE));
        assertNull(state.get(KeyState.DEVICE));
    }

    @Test public void takesTheStatusHomeReportsAndEnrollsNothingNew() throws Exception {
        state.put(KeyState.DEVICE, "device-1", "pending", null);
        keys.present.add(Keys.DEVICE_ALIAS);
        http.reply(200, "{\"keys\":[{\"keyId\":\"device-1\",\"status\":\"active\"}]}");
        assertEquals(KeyEnrollment.Outcome.UNCHANGED, enrollment.run(false, false).get(KeyState.DEVICE));
        assertEquals("active", state.get(KeyState.DEVICE).status);
        assertEquals(1, http.calls.size());
    }

    @Test public void aRevokedKeyIsReplaced() throws Exception {
        state.put(KeyState.DEVICE, "device-1", "active", null);
        keys.present.add(Keys.DEVICE_ALIAS);
        http.reply(200, "{\"keys\":[{\"keyId\":\"device-1\",\"status\":\"revoked\"}]}")
                .reply(201, CHALLENGE).reply(202, "{}");
        assertEquals(KeyEnrollment.Outcome.ENROLLED_PENDING, enrollment.run(false, false).get(KeyState.DEVICE));
        assertFalse("device-1".equals(state.get(KeyState.DEVICE).keyId));
    }

    @Test public void aBiometricKeyEndedByANewFingerprintIsEnrolledAgain() throws Exception {
        state.put(KeyState.DEVICE, "device-1", "active", null);
        state.put(KeyState.BIOMETRIC, "biometric-1", "active", null);
        keys.present.add(Keys.DEVICE_ALIAS);
        keys.present.add(Keys.BIOMETRIC_ALIAS);
        keys.ended.add(Keys.BIOMETRIC_ALIAS);
        http.reply(200, "{\"keys\":[{\"keyId\":\"device-1\",\"status\":\"active\"},{\"keyId\":\"biometric-1\",\"status\":\"active\"}]}")
                .reply(201, CHALLENGE).reply(202, "{}");
        Map<String, KeyEnrollment.Outcome> out = enrollment.run(true, false);
        assertEquals(KeyEnrollment.Outcome.UNCHANGED, out.get(KeyState.DEVICE));
        assertEquals(KeyEnrollment.Outcome.ENROLLED_PENDING, out.get(KeyState.BIOMETRIC));
        assertEquals("pending", state.get(KeyState.BIOMETRIC).status);
        assertFalse(keys.invalidated(Keys.BIOMETRIC_ALIAS));
    }

    @Test public void homeNotReachedChangesNothing() throws Exception {
        http.unreachable();
        Map<String, KeyEnrollment.Outcome> out = enrollment.run(true, false);
        assertEquals(KeyEnrollment.Outcome.UNREACHABLE, out.get(KeyState.DEVICE));
        assertNull(state.get(KeyState.DEVICE));
        assertFalse(keys.exists(Keys.DEVICE_ALIAS));
    }
}
