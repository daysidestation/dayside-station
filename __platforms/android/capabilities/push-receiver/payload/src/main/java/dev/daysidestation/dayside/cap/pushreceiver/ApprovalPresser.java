package dev.daysidestation.dayside.cap.pushreceiver;

import dev.daysidestation.dayside.core.spi.IdentityConfirmation;

import org.json.JSONException;
import org.json.JSONObject;

import java.util.function.Consumer;
import java.util.function.Supplier;

/**
 * Answers an approval push: chooses the decision (ApprovalDecision), signs its statement
 * through `biometric`'s IdentityConfirmation (the device key for a deny or a low-tier approval,
 * a fingerprint to approve a high-tier one), posts it to POST /api/v1/notifications/actions and says how
 * it went. Nothing is posted without a signature. The nonce and the signature are never
 * written to a log line.
 */
final class ApprovalPresser {
    static final String PATH = "/api/v1/notifications/actions";

    /** Sends the body; answers the status and the reply's body. IOException: not sent. */
    interface Poster {
        Reply post(String json) throws java.io.IOException;
    }

    static final class Reply {
        final int status;
        final String body;

        Reply(int status, String body) {
            this.status = status;
            this.body = body;
        }
    }

    /**
     * How a press ended. {@code done}: home took the decision, so the card goes.
     * {@code refusedByHome}: home answered and refused it (the nonce is spent), so the card
     * shows why instead of its buttons. Anything else leaves the card to try again.
     */
    static final class Outcome {
        final boolean done;
        final boolean refusedByHome;
        final String code;
        final String text;

        Outcome(boolean done, String code, String text) {
            this(done, false, code, text);
        }

        Outcome(boolean done, boolean refusedByHome, String code, String text) {
            this.done = done;
            this.refusedByHome = refusedByHome;
            this.code = code;
            this.text = text;
        }

        JSONObject json() {
            try {
                return new JSONObject().put("ok", done).put("code", code == null ? JSONObject.NULL : code).put("text", text);
            } catch (JSONException impossible) {
                throw new IllegalStateException(impossible);
            }
        }
    }

    /** One press. {@code choice} for the terms sheet, {@code reply} for Deny. */
    static final class Press {
        final String notificationId;
        final String actionId;
        final ApprovalPrompt prompt;
        final JSONObject choice;
        final String reply;

        Press(String notificationId, String actionId, ApprovalPrompt prompt, JSONObject choice, String reply) {
            this.notificationId = notificationId;
            this.actionId = actionId;
            this.prompt = prompt;
            this.choice = choice;
            this.reply = reply;
        }
    }

    private final Supplier<IdentityConfirmation> identity;
    private final Poster poster;
    private final Supplier<String> deviceId;
    private final Supplier<String> signedAt;
    private final Consumer<String> log;

    ApprovalPresser(Supplier<IdentityConfirmation> identity, Poster poster, Supplier<String> deviceId,
                    Supplier<String> signedAt, Consumer<String> log) {
        this.identity = identity;
        this.poster = poster;
        this.deviceId = deviceId;
        this.signedAt = signedAt;
        this.log = log;
    }

    /** {@code done} runs once, on any thread; the post runs on the thread the confirmation answers on. */
    void press(Press p, Consumer<Outcome> done) {
        ApprovalDecision decision = ApprovalDecision.choose(p.prompt, p.actionId, p.choice, p.reply);
        if (!decision.ok()) {
            finish(p, done, new Outcome(false, decision.refusal, localText(decision.refusal)));
            return;
        }
        IdentityConfirmation id = identity.get();
        if (id == null) {
            finish(p, done, new Outcome(false, "NO_IDENTITY", "This phone cannot sign approvals."));
            return;
        }
        IdentityConfirmation.Strength strength = signingStrength(id, ApprovalDecision.strength(p.prompt, decision.decision));
        String keyId = id.keyId(strength);
        // Switched off is said first: with no key yet, it is still why nothing is asked for.
        String reason = id.unavailableReason(strength);
        if (IdentityConfirmation.SWITCHED_OFF.equals(reason)) {
            finish(p, done, new Outcome(false, "UNAVAILABLE", unavailableText(reason, strength)));
            return;
        }
        if (keyId == null || id.availability(strength) != IdentityConfirmation.Status.CONFIRMED) {
            String why = keyId == null ? IdentityConfirmation.KEY_NOT_ACTIVE : reason;
            finish(p, done, new Outcome(false, "UNAVAILABLE", unavailableText(why, strength)));
            return;
        }
        String device = deviceId.get();
        String at = signedAt.get();
        String statement;
        try {
            statement = decision.statement(device, keyId, p.prompt, at);
        } catch (IllegalArgumentException unwritable) {
            finish(p, done, new Outcome(false, "STATEMENT_INVALID", "This request cannot be answered here."));
            return;
        }
        IdentityConfirmation.Request r = new IdentityConfirmation.Request();
        r.strength = strength;
        r.context = ApprovalDecision.CONTEXT;
        r.statement = statement;
        // Shown only on a fingerprint prompt: an approval at STRONG, or a deny that fell back to it.
        r.reason = ApprovalDecision.APPROVE.equals(decision.decision) ? "Approve this request" : "Deny this request";
        id.confirm(r, result -> {
            if (result != null && IdentityConfirmation.SWITCHED_OFF.equals(result.unavailableReason)) {
                finish(p, done, new Outcome(false, "UNAVAILABLE", unavailableText(result.unavailableReason, strength)));
                return;
            }
            if (result == null || result.status != IdentityConfirmation.Status.CONFIRMED || result.signature == null) {
                String status = result == null ? "FAILED" : String.valueOf(result.status);
                finish(p, done, new Outcome(false, status, "CANCELLED".equals(status) ? "Not sent: cancelled." : "Not sent: not confirmed."));
                return;
            }
            JSONObject proof;
            try {
                proof = new JSONObject()
                        .put("keyId", result.keyId)
                        .put("nonceId", p.prompt.nonceId)
                        .put("signedAt", at)
                        .put("signature", result.signature);
            } catch (JSONException impossible) {
                throw new IllegalStateException(impossible);
            }
            finish(p, done, post(decision.body(p.notificationId, p.actionId, device, proof).toString()));
        });
    }

    /**
     * The strength to sign at. The wanted one when it can sign now; a DEVICE press on a phone
     * whose device key is not ready but whose fingerprint key is signs with the fingerprint
     * instead (home takes the biometric key wherever the device key is enough). STRONG never
     * falls back.
     */
    static IdentityConfirmation.Strength signingStrength(IdentityConfirmation id, IdentityConfirmation.Strength wanted) {
        if (wanted != IdentityConfirmation.Strength.DEVICE || ready(id, wanted)) return wanted;
        return ready(id, IdentityConfirmation.Strength.STRONG) ? IdentityConfirmation.Strength.STRONG : wanted;
    }

    private static boolean ready(IdentityConfirmation id, IdentityConfirmation.Strength strength) {
        return id.keyId(strength) != null && id.availability(strength) == IdentityConfirmation.Status.CONFIRMED;
    }

    private Outcome post(String body) {
        Reply reply;
        try {
            reply = poster.post(body);
        } catch (java.io.IOException notSent) {
            return new Outcome(false, "NOT_SENT", "Not sent: home did not answer.");
        }
        if (reply.status >= 200 && reply.status < 300) return new Outcome(true, null, "Sent.");
        JSONObject o;
        try { o = new JSONObject(reply.body == null ? "" : reply.body); } catch (JSONException notJson) { o = new JSONObject(); }
        String code = o.optString("code", "HTTP_" + reply.status);
        String reason = o.isNull("reason") ? null : o.optString("reason", null);
        return new Outcome(false, true, code, homeText(code, reason));
    }

    private void finish(Press p, Consumer<Outcome> done, Outcome outcome) {
        String prefix = p.prompt.actionPrefix();
        String action = p.actionId != null && p.actionId.startsWith(prefix) ? p.actionId.substring(prefix.length()) : "?";
        log.accept("approval " + p.prompt.requestId + " " + action + ": " + (outcome.done ? "sent" : outcome.code));
        done.accept(outcome);
    }

    static String localText(String code) {
        switch (code) {
            case ApprovalDecision.MESSAGE_REQUIRED: return "A message is needed to deny this.";
            case ApprovalDecision.MESSAGE_TOO_LONG: return "Keep the message under " + ApprovalDecision.MAX_MESSAGE + " characters.";
            case ApprovalDecision.TERMS_INVALID: return "Those terms are not offered for this request.";
            default: return "This request cannot be answered here.";
        }
    }

    static String unavailableText(String why, IdentityConfirmation.Strength strength) {
        if (IdentityConfirmation.SWITCHED_OFF.equals(why)) return IdentityConfirmation.SWITCHED_OFF_TEXT + ".";
        if (IdentityConfirmation.NONE_ENROLLED.equals(why)) return "Add a fingerprint in Settings to approve this.";
        if (IdentityConfirmation.KEY_INVALIDATED.equals(why)) return "A fingerprint changed: the owner must confirm this phone again.";
        if (IdentityConfirmation.NO_HARDWARE.equals(why)) return "This phone has no fingerprint reader.";
        return strength == IdentityConfirmation.Strength.STRONG
                ? "This phone's fingerprint key is not confirmed yet."
                : "This phone's key is not confirmed yet.";
    }

    static String homeText(String code, String reason) {
        switch (code) {
            case "ALREADY_DECIDED": return "Someone already answered.";
            case "REQUEST_CLOSED":
            case "REQUEST_EXPIRED": return "This request has closed.";
            case "NOT_AN_APPROVER": return "You are not an approver of this request.";
            case "TERMS_NOT_ALLOWED": return "Those terms are not allowed.";
            case "BIOMETRIC_REQUIRED": return "This needs a fingerprint.";
            case "MESSAGE_REQUIRED": return "A message is needed to deny this.";
            case "DEVICE_UNAUTHORIZED": return "Home did not accept this phone's signature" + (reason == null ? "." : " (" + reason + ").");
            default: return "Not accepted (" + code + ").";
        }
    }
}
