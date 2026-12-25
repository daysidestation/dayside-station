package dev.daysidestation.dayside.cap.biometric;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

import dev.daysidestation.dayside.core.spi.IdentityConfirmation;
import dev.daysidestation.dayside.core.spi.IdentityConfirmation.Result;
import dev.daysidestation.dayside.core.spi.IdentityConfirmation.Status;
import dev.daysidestation.dayside.core.spi.IdentityConfirmation.Strength;

import org.json.JSONObject;
import org.junit.Before;
import org.junit.Test;

import java.util.ArrayList;
import java.util.Base64;
import java.util.List;

public class SignerTest {
    private Fakes.MemoryKeys keys;
    private KeyState state;
    private int biometric = Signer.Platform.READY;
    private int screenLock = Signer.Platform.READY;
    private final List<String> started = new ArrayList<>();
    private final List<Runnable> timers = new ArrayList<>();
    private int invalidations;
    private final List<Result> results = new ArrayList<>();
    private Signer signer;
    private boolean switchedOn = true;
    private final List<String> log = new ArrayList<>();

    @Before public void setUp() throws Exception {
        keys = new Fakes.MemoryKeys();
        state = Fakes.state();
        signer = new Signer(keys, state, new Signer.Platform() {
            @Override public int strongBiometric() { return biometric; }
            @Override public int screenLock() { return screenLock; }
        }, id -> started.add(id), (ms, task) -> timers.add(task),
                strength -> invalidations++, () -> switchedOn, log::add);
    }

    private void activeKeys() {
        keys.present.add(Keys.DEVICE_ALIAS);
        keys.present.add(Keys.BIOMETRIC_ALIAS);
        state.put(KeyState.DEVICE, "device-1", "active", null);
        state.put(KeyState.BIOMETRIC, "biometric-1", "active", null);
    }

    private static IdentityConfirmation.Request request(Strength strength, String statement) {
        IdentityConfirmation.Request r = new IdentityConfirmation.Request();
        r.strength = strength;
        r.statement = statement;
        r.context = "approval:decide";
        r.reason = "Approve 30 minutes of games";
        return r;
    }

    @Test public void theDeviceKeySignsAtOnceWhilePending() {
        keys.present.add(Keys.DEVICE_ALIAS);
        state.put(KeyState.DEVICE, "device-1", "pending", null);
        signer.confirm(request(Strength.DEVICE, "the statement"), results::add);
        Result r = results.get(0);
        assertEquals(Status.CONFIRMED, r.status);
        assertEquals("device-1", r.keyId);
        assertEquals("sig:dayside.device.v1:the statement", new String(Base64.getUrlDecoder().decode(r.signature)));
        assertEquals("device-1", signer.keyId(Strength.DEVICE));
    }

    @Test public void noDeviceKeyIsUnavailable() {
        signer.confirm(request(Strength.DEVICE, "s"), results::add);
        assertEquals(Status.UNAVAILABLE, results.get(0).status);
        assertEquals(IdentityConfirmation.KEY_NOT_ACTIVE, results.get(0).unavailableReason);
        assertNull(signer.keyId(Strength.DEVICE));
    }

    @Test public void aKeystoreRefusalIsAFailure() {
        activeKeys();
        keys.failSign = true;
        signer.confirm(request(Strength.DEVICE, "s"), results::add);
        assertEquals(Status.FAILED, results.get(0).status);
    }

    @Test public void noHardwareAndNoFingerprintAreUnavailable() {
        activeKeys();
        biometric = Signer.Platform.NO_HARDWARE;
        signer.confirm(request(Strength.STRONG, "s"), results::add);
        assertEquals(IdentityConfirmation.NO_HARDWARE, results.get(0).unavailableReason);
        biometric = Signer.Platform.NONE_ENROLLED;
        signer.confirm(request(Strength.STRONG, "s"), results::add);
        assertEquals(IdentityConfirmation.NONE_ENROLLED, results.get(1).unavailableReason);
        assertEquals(Status.UNAVAILABLE, signer.availability(Strength.STRONG));
        assertTrue(started.isEmpty());
    }

    @Test public void aPendingBiometricKeyIsNotActiveAndNobodyIsPrompted() {
        activeKeys();
        state.put(KeyState.BIOMETRIC, "biometric-1", "pending", null);
        signer.confirm(request(Strength.STRONG, "s"), results::add);
        assertEquals(IdentityConfirmation.KEY_NOT_ACTIVE, results.get(0).unavailableReason);
        assertTrue(started.isEmpty());
    }

    @Test public void anEndedBiometricKeyIsReportedAndReEnrolled() {
        activeKeys();
        keys.ended.add(Keys.BIOMETRIC_ALIAS);
        signer.confirm(request(Strength.STRONG, "s"), results::add);
        assertEquals(IdentityConfirmation.KEY_INVALIDATED, results.get(0).unavailableReason);
        assertEquals(1, invalidations);
    }

    @Test public void thePromptGetsTheStatementAndItsSignatureComesBack() throws Exception {
        activeKeys();
        signer.confirm(request(Strength.STRONG, "the statement"), results::add);
        String id = started.get(0);
        JSONObject begin = new JSONObject(signer.handle(new JSONObject().put("op", "begin").put("id", id).toString()));
        assertTrue(begin.getBoolean("ok"));
        assertEquals(Keys.BIOMETRIC_ALIAS, begin.getString("alias"));
        assertEquals("the statement", begin.getString("statement"));
        assertEquals("Approve 30 minutes of games", begin.getString("subtitle"));

        signer.handle(new JSONObject().put("op", "result").put("id", id).put("outcome", "succeeded").put("signature", "c2ln").toString());
        assertEquals(Status.CONFIRMED, results.get(0).status);
        assertEquals("biometric-1", results.get(0).keyId);
        assertEquals("c2ln", results.get(0).signature);

        // A second report for the same request is ignored; so is the timeout.
        signer.handle(new JSONObject().put("op", "result").put("id", id).put("outcome", "error").put("code", 10).toString());
        timers.get(0).run();
        assertEquals(1, results.size());
    }

    @Test public void aCheckWithoutAStatementNeedsNoKey() throws Exception {
        signer.confirm(request(Strength.STRONG, null), results::add);
        String id = started.get(0);
        JSONObject begin = new JSONObject(signer.handle(new JSONObject().put("op", "begin").put("id", id).toString()));
        assertTrue(!begin.has("alias"));
        signer.handle(new JSONObject().put("op", "result").put("id", id).put("outcome", "succeeded").toString());
        assertEquals(Status.CONFIRMED, results.get(0).status);
        assertNull(results.get(0).signature);
    }

    @Test public void theKeyEndedInsideThePromptIsReported() throws Exception {
        activeKeys();
        signer.confirm(request(Strength.STRONG, "s"), results::add);
        signer.handle(new JSONObject().put("op", "result").put("id", started.get(0)).put("outcome", "invalidated").toString());
        assertEquals(IdentityConfirmation.KEY_INVALIDATED, results.get(0).unavailableReason);
        assertEquals(1, invalidations);
    }

    @Test public void anUnansweredPromptIsCancelled() {
        activeKeys();
        signer.confirm(request(Strength.STRONG, "s"), results::add);
        timers.get(0).run();
        assertEquals(Status.CANCELLED, results.get(0).status);
    }

    @Test public void promptErrorCodesMapToStatuses() {
        assertEquals(Status.CANCELLED, Signer.fromErrorCode(Signer.ERROR_USER_CANCELED).status);
        assertEquals(Status.CANCELLED, Signer.fromErrorCode(Signer.ERROR_NEGATIVE_BUTTON).status);
        assertEquals(Status.CANCELLED, Signer.fromErrorCode(Signer.ERROR_CANCELED).status);
        assertEquals(Status.FAILED, Signer.fromErrorCode(Signer.ERROR_LOCKOUT).status);
        assertEquals(Status.FAILED, Signer.fromErrorCode(Signer.ERROR_LOCKOUT_PERMANENT).status);
        assertEquals(IdentityConfirmation.NONE_ENROLLED, Signer.fromErrorCode(Signer.ERROR_NO_BIOMETRICS).unavailableReason);
        assertEquals(IdentityConfirmation.NO_HARDWARE, Signer.fromErrorCode(Signer.ERROR_HW_NOT_PRESENT).unavailableReason);
        assertEquals(IdentityConfirmation.NO_HARDWARE, Signer.fromErrorCode(Signer.ERROR_HW_UNAVAILABLE).unavailableReason);
    }

    @Test public void aSuccessWithoutTheSignatureItOwedIsAFailure() throws Exception {
        Result r = Signer.fromReport(new JSONObject().put("outcome", "succeeded"), "biometric-1", true);
        assertEquals(Status.FAILED, r.status);
    }

    // ── Admin's lock ──────────────────────────────────────────────────────────

    private void unlockKey(String status) {
        keys.present.add(Keys.UNLOCK_ALIAS);
        state.put(KeyState.UNLOCK, "unlock-1", status, null);
    }

    private static IdentityConfirmation.Request unlock() {
        IdentityConfirmation.Request r = request(Strength.UNLOCK, "the statement");
        r.context = IdentityConfirmation.ADMIN_UNLOCK;
        return r;
    }

    @Test public void adminTakesAFingerOrTheScreenLockAndSignsWithItsOwnKey() throws Exception {
        activeKeys();
        unlockKey("active");
        signer.confirm(unlock(), results::add);
        JSONObject begin = new JSONObject(signer.handle(new JSONObject().put("op", "begin").put("id", started.get(0)).toString()));
        assertEquals(Keys.UNLOCK_ALIAS, begin.getString("alias"));
        assertEquals("Unlock Admin", begin.getString("title"));
        assertTrue(begin.getBoolean("screenLock"));
        assertTrue(begin.getBoolean("finger"));
        signer.handle(new JSONObject().put("op", "result").put("id", started.get(0)).put("outcome", "succeeded").put("signature", "c2ln").toString());
        assertEquals(Status.CONFIRMED, results.get(0).status);
        assertEquals("unlock-1", results.get(0).keyId);
    }

    @Test public void theScreenLockNeverStandsInForAFingerprint() throws Exception {
        activeKeys();
        signer.confirm(request(Strength.STRONG, "s"), results::add);
        JSONObject begin = new JSONObject(signer.handle(new JSONObject().put("op", "begin").put("id", started.get(0)).toString()));
        assertTrue(!begin.has("screenLock"));
    }

    @Test public void theUnlockKeySignsAdminOnlyAndNothingElseSignsAdmin() {
        activeKeys();
        unlockKey("active");
        signer.confirm(request(Strength.UNLOCK, "an approval"), results::add);
        IdentityConfirmation.Request strong = unlock();
        strong.strength = Strength.STRONG;
        signer.confirm(strong, results::add);
        IdentityConfirmation.Request device = unlock();
        device.strength = Strength.DEVICE;
        signer.confirm(device, results::add);
        IdentityConfirmation.Request bare = unlock();
        bare.statement = null;
        signer.confirm(bare, results::add);
        assertEquals(4, results.size());
        for (Result r : results) assertEquals(Status.FAILED, r.status);
        assertTrue(started.isEmpty());
    }

    @Test public void withFingerprintSwitchedOffAdminAsksForTheScreenLockAlone() throws Exception {
        activeKeys();
        unlockKey("active");
        switchedOn = false;
        signer.confirm(unlock(), results::add);
        JSONObject begin = new JSONObject(signer.handle(new JSONObject().put("op", "begin").put("id", started.get(0)).toString()));
        assertTrue(begin.getBoolean("ok"));
        assertEquals(false, begin.getBoolean("finger"));
        signer.handle(new JSONObject().put("op", "result").put("id", started.get(0)).put("outcome", "succeeded").put("signature", "c2ln").toString());
        assertEquals(Status.CONFIRMED, results.get(0).status);
    }

    @Test public void adminNeedsAScreenLockAndAConfirmedKey() {
        activeKeys();
        unlockKey("pending");
        assertEquals(IdentityConfirmation.KEY_NOT_ACTIVE, signer.unavailableReason(Strength.UNLOCK));
        screenLock = Signer.Platform.NONE_ENROLLED;
        assertEquals(IdentityConfirmation.NONE_ENROLLED, signer.unavailableReason(Strength.UNLOCK));
        signer.confirm(unlock(), results::add);
        assertEquals(Status.UNAVAILABLE, results.get(0).status);
        assertTrue(started.isEmpty());
    }

    @Test public void anUnknownRequestIdIsRefused() throws Exception {
        JSONObject out = new JSONObject(signer.handle(new JSONObject().put("op", "begin").put("id", "nope").toString()));
        assertEquals(false, out.getBoolean("ok"));
    }

    @Test public void switchedOffAFingerprintIsRefusedOnThePhoneWithoutAPrompt() {
        activeKeys();
        switchedOn = false;
        assertEquals(Status.UNAVAILABLE, signer.availability(Strength.STRONG));
        assertEquals(IdentityConfirmation.SWITCHED_OFF, signer.unavailableReason(Strength.STRONG));
        signer.confirm(request(Strength.STRONG, "the statement"), results::add);
        signer.confirm(request(Strength.STRONG, null), results::add);
        for (Result r : results) {
            assertEquals(Status.UNAVAILABLE, r.status);
            assertEquals(IdentityConfirmation.SWITCHED_OFF, r.unavailableReason);
            assertNull(r.signature);
        }
        assertTrue("no prompt was started", started.isEmpty());
        assertTrue(log.toString(), log.contains("approval:decide refused: fingerprint switched off"));
        // The device key needs no fingerprint and still signs.
        assertEquals(Status.CONFIRMED, signer.availability(Strength.DEVICE));
        results.clear();
        signer.confirm(request(Strength.DEVICE, "the statement"), results::add);
        assertEquals(Status.CONFIRMED, results.get(0).status);
    }

    /** A prompt started just before the switch-off is not shown. */
    @Test public void switchedOffBeforeThePromptBeginsFinishesSwitchedOff() throws Exception {
        activeKeys();
        signer.confirm(request(Strength.STRONG, "the statement"), results::add);
        String id = started.get(0);
        switchedOn = false;
        JSONObject begin = new JSONObject(signer.handle(new JSONObject().put("op", "begin").put("id", id).toString()));
        assertEquals("the activity shows no prompt", false, begin.getBoolean("ok"));
        assertEquals(1, results.size());
        assertEquals(Status.UNAVAILABLE, results.get(0).status);
        assertEquals(IdentityConfirmation.SWITCHED_OFF, results.get(0).unavailableReason);
    }

    /** A prompt open while the switch goes off: its signature is not passed on. */
    @Test public void switchedOffWhileThePromptIsOpenFinishesSwitchedOffAndSignsNothing() throws Exception {
        activeKeys();
        signer.confirm(request(Strength.STRONG, "the statement"), results::add);
        String id = started.get(0);
        signer.handle(new JSONObject().put("op", "begin").put("id", id).toString());
        switchedOn = false;
        signer.handle(new JSONObject().put("op", "result").put("id", id).put("outcome", "succeeded").put("signature", "c2ln").toString());
        assertEquals(1, results.size());
        assertEquals(Status.UNAVAILABLE, results.get(0).status);
        assertEquals(IdentityConfirmation.SWITCHED_OFF, results.get(0).unavailableReason);
        assertNull(results.get(0).signature);
    }

    @Test public void switchedOnAgainTheFingerprintIsAskedFor() {
        activeKeys();
        switchedOn = false;
        signer.confirm(request(Strength.STRONG, "the statement"), results::add);
        switchedOn = true;
        assertEquals(Status.CONFIRMED, signer.availability(Strength.STRONG));
        signer.confirm(request(Strength.STRONG, "the statement"), results::add);
        assertEquals(1, started.size());
    }
}
