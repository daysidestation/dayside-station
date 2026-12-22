package dev.daysidestation.dayside.cap.pushreceiver;

import dev.daysidestation.dayside.core.ProofStatement;
import dev.daysidestation.dayside.core.spi.IdentityConfirmation;

import org.json.JSONException;
import org.json.JSONObject;

import java.util.concurrent.atomic.AtomicReference;
import java.util.function.Supplier;

/**
 * Answers a push.challenge: a `push:hello` proof statement (subject the challenge id, the
 * digest of {}) signed by the device key through `biometric`'s IdentityConfirmation, no
 * person needed. Null when this phone has no such provider or no device key; home then
 * keeps refusing the hello, which is what it should do.
 */
final class HelloProver implements PushLink.Prover {
    static final String CONTEXT = "push:hello";

    private final Supplier<IdentityConfirmation> identity;
    private final Supplier<String> signedAt;

    HelloProver(Supplier<IdentityConfirmation> identity, Supplier<String> signedAt) {
        this.identity = identity;
        this.signedAt = signedAt;
    }

    @Override public JSONObject prove(String deviceId, String challengeId, String nonce) {
        IdentityConfirmation id = identity.get();
        if (id == null) return null;
        String keyId = id.keyId(IdentityConfirmation.Strength.DEVICE);
        if (keyId == null) return null;
        String at = signedAt.get();
        IdentityConfirmation.Request r = new IdentityConfirmation.Request();
        r.strength = IdentityConfirmation.Strength.DEVICE;
        r.context = CONTEXT;
        r.statement = ProofStatement.build(deviceId, keyId, CONTEXT, challengeId, ProofStatement.emptyDigest(), nonce, at);
        // DEVICE answers before confirm() returns: no prompt, no wait.
        AtomicReference<IdentityConfirmation.Result> out = new AtomicReference<>();
        id.confirm(r, out::set);
        IdentityConfirmation.Result result = out.get();
        if (result == null || result.status != IdentityConfirmation.Status.CONFIRMED || result.signature == null) return null;
        try {
            return new JSONObject()
                    .put("keyId", result.keyId)
                    .put("nonceId", challengeId)
                    .put("signedAt", at)
                    .put("signature", result.signature);
        } catch (JSONException impossible) {
            throw new IllegalStateException(impossible);
        }
    }
}
