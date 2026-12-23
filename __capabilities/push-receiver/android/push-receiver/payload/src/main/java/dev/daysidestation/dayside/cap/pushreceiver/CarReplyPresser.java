package dev.daysidestation.dayside.cap.pushreceiver;

import dev.daysidestation.dayside.core.ProofStatement;
import dev.daysidestation.dayside.core.spi.IdentityConfirmation;

import org.json.JSONException;
import org.json.JSONObject;

import java.util.function.Consumer;
import java.util.function.Supplier;

/**
 * Sends a spoken reply to a Dayside message in the car: a notification press with action
 * CAR_REPLY, signed with this phone's device key over the nonce the message carried
 * (context notification:press, subject the message id, decision the action id and the
 * reply). Home answers by sending the agent's reply as the next car message.
 *
 * The device key needs no person present, so nothing is asked of the driver. Nothing is
 * posted without a signature. Neither the reply text, the nonce nor the signature is ever
 * written to a log line: only the outcome.
 */
final class CarReplyPresser {
    static final String ACTION = "CAR_REPLY";
    static final String CONTEXT = "notification:press";
    static final int MAX_REPLY = 500;

    static final class Outcome {
        final boolean sent;
        final String code;

        Outcome(boolean sent, String code) {
            this.sent = sent;
            this.code = code;
        }
    }

    private final Supplier<IdentityConfirmation> identity;
    private final ApprovalPresser.Poster poster;
    private final Supplier<String> deviceId;
    private final Supplier<String> signedAt;
    private final Consumer<String> log;

    CarReplyPresser(Supplier<IdentityConfirmation> identity, ApprovalPresser.Poster poster, Supplier<String> deviceId,
                    Supplier<String> signedAt, Consumer<String> log) {
        this.identity = identity;
        this.poster = poster;
        this.deviceId = deviceId;
        this.signedAt = signedAt;
        this.log = log;
    }

    /** {@code done} runs once, on the thread the signature answers on. */
    void reply(String notificationId, String nonceId, String nonce, String text, Consumer<Outcome> done) {
        String reply = text == null ? "" : text.trim();
        if (notificationId == null || notificationId.isEmpty() || nonceId == null || nonceId.isEmpty() || nonce == null || nonce.isEmpty()) {
            finish(done, new Outcome(false, "NO_NONCE"));
            return;
        }
        if (reply.isEmpty() || reply.length() > MAX_REPLY) {
            finish(done, new Outcome(false, "REPLY_INVALID"));
            return;
        }
        IdentityConfirmation id = identity.get();
        String keyId = id == null ? null : id.keyId(IdentityConfirmation.Strength.DEVICE);
        if (keyId == null || id.availability(IdentityConfirmation.Strength.DEVICE) != IdentityConfirmation.Status.CONFIRMED) {
            finish(done, new Outcome(false, "UNAVAILABLE"));
            return;
        }
        String device = deviceId.get();
        String at = signedAt.get();
        String statement;
        try {
            statement = ProofStatement.build(device, keyId, CONTEXT, notificationId,
                    ProofStatement.digest(ACTION, null, reply), nonce, at);
        } catch (IllegalArgumentException unwritable) {
            finish(done, new Outcome(false, "STATEMENT_INVALID"));
            return;
        }
        IdentityConfirmation.Request r = new IdentityConfirmation.Request();
        r.strength = IdentityConfirmation.Strength.DEVICE;
        r.context = CONTEXT;
        r.statement = statement;
        r.reason = "Reply from the car";
        id.confirm(r, result -> {
            if (result == null || result.status != IdentityConfirmation.Status.CONFIRMED || result.signature == null) {
                finish(done, new Outcome(false, result == null ? "FAILED" : String.valueOf(result.status)));
                return;
            }
            String body;
            try {
                body = new JSONObject()
                        .put("notificationId", notificationId)
                        .put("actionId", ACTION)
                        .put("reply", reply)
                        .put("deviceId", device)
                        .put("proof", new JSONObject()
                                .put("keyId", result.keyId)
                                .put("nonceId", nonceId)
                                .put("signedAt", at)
                                .put("signature", result.signature))
                        .toString();
            } catch (JSONException impossible) {
                throw new IllegalStateException(impossible);
            }
            finish(done, post(body));
        });
    }

    private Outcome post(String body) {
        ApprovalPresser.Reply reply;
        try {
            reply = poster.post(body);
        } catch (java.io.IOException notSent) {
            return new Outcome(false, "NOT_SENT");
        }
        if (reply.status >= 200 && reply.status < 300) return new Outcome(true, null);
        JSONObject o;
        try { o = new JSONObject(reply.body == null ? "" : reply.body); } catch (JSONException notJson) { o = new JSONObject(); }
        return new Outcome(false, o.optString("code", "HTTP_" + reply.status));
    }

    private void finish(Consumer<Outcome> done, Outcome outcome) {
        log.accept("car reply: " + (outcome.sent ? "sent" : outcome.code));
        done.accept(outcome);
    }
}
