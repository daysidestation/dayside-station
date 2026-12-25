package dev.daysidestation.dayside.cap.webviewhost;

import dev.daysidestation.dayside.core.ProofStatement;
import dev.daysidestation.dayside.core.spi.IdentityConfirmation;
import dev.daysidestation.dayside.core.spi.IdentityConfirmation.Status;
import dev.daysidestation.dayside.core.spi.IdentityConfirmation.Strength;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.function.Supplier;
import org.json.JSONException;
import org.json.JSONObject;

/**
 * window.dayside.confirmOwner: Admin asks this device's owner for a finger or the screen lock
 * (__docs/reference/devices/ownership.md). The page passes on what home answered to
 * POST /api/v1/auth/device-unlock; the app signs it with the unlock key and dispatches
 * `dayside:confirmed` with {subject, proof} or {subject, reason}. The page chooses nothing the
 * person reads, and can have nothing signed but admin:unlock for this device. Pure Java.
 */
final class OwnerConfirm {
    /** Reasons the page gets. */
    static final String CANCELLED = "cancelled", NO_LOCK = "no_lock", NOT_READY = "not_ready", FAILED = "failed";

    interface Page {
        /** The app is open on one of our own pages and the device is unlocked. */
        boolean ready();
        /** The document that asked is still the one showing. */
        boolean showing(String token);
        void answer(JSONObject detail);
    }

    /** This device as home names it (devices.yml), which need not be the build's id. */
    private final Supplier<String> device;
    private final Supplier<IdentityConfirmation> identity;
    private final Supplier<String> signedAt;
    private final Page page;
    private final AtomicBoolean asking = new AtomicBoolean();

    OwnerConfirm(Supplier<String> device, Supplier<IdentityConfirmation> identity, Supplier<String> signedAt, Page page) {
        this.device = device;
        this.identity = identity;
        this.signedAt = signedAt;
        this.page = page;
    }

    /** True when an answer will follow; false when the request is refused and none will. */
    boolean ask(String token, String json) {
        final String deviceId = device.get(), subject, nonceId, nonce;
        try {
            JSONObject o = new JSONObject(json);
            JSONObject challenge = o.getJSONObject("challenge");
            if (!IdentityConfirmation.ADMIN_UNLOCK.equals(o.opt("context")) || !deviceId.equals(o.opt("deviceId"))) return false;
            subject = text(o, "subject");
            nonceId = text(challenge, "id");
            nonce = text(challenge, "nonce");
        } catch (JSONException malformed) {
            return false;
        }
        IdentityConfirmation id = identity.get();
        if (id == null || !page.ready() || !asking.compareAndSet(false, true)) return false;
        try {
            String keyId = id.keyId(Strength.UNLOCK);
            String at = signedAt.get();
            // With no key the statement cannot be written; availability says why instead.
            if (keyId == null || id.availability(Strength.UNLOCK) != Status.CONFIRMED) {
                finish(token, subject, reason(Status.UNAVAILABLE, id.unavailableReason(Strength.UNLOCK)), null);
                return true;
            }
            IdentityConfirmation.Request r = new IdentityConfirmation.Request();
            r.strength = Strength.UNLOCK;
            r.context = IdentityConfirmation.ADMIN_UNLOCK;
            r.reason = "";
            r.statement = ProofStatement.build(deviceId, keyId, IdentityConfirmation.ADMIN_UNLOCK, subject,
                    ProofStatement.emptyDigest(), nonce, at);
            id.confirm(r, result -> {
                boolean signed = result.status == Status.CONFIRMED && result.signature != null;
                finish(token, subject, reason(result.status, result.unavailableReason), !signed ? null
                        : object("keyId", result.keyId, "nonceId", nonceId, "signedAt", at, "signature", result.signature));
            });
            return true;
        } catch (RuntimeException refused) {
            asking.set(false);
            return false;
        }
    }

    private void finish(String token, String subject, String reason, JSONObject proof) {
        asking.set(false);
        // The person went to another page meanwhile: the signature is not for that one.
        if (!page.showing(token)) return;
        page.answer(proof == null ? object("subject", subject, "reason", reason) : object("subject", subject, "proof", proof));
    }

    private static String reason(Status status, String unavailable) {
        if (status == Status.CANCELLED) return CANCELLED;
        if (status != Status.UNAVAILABLE) return FAILED;
        return IdentityConfirmation.NONE_ENROLLED.equals(unavailable) || IdentityConfirmation.NO_HARDWARE.equals(unavailable)
                ? NO_LOCK : NOT_READY;
    }

    private static String text(JSONObject o, String name) throws JSONException {
        Object v = o.get(name);
        if (!(v instanceof String) || ((String) v).isEmpty()) throw new JSONException(name);
        return (String) v;
    }

    private static JSONObject object(Object... pairs) {
        JSONObject o = new JSONObject();
        try {
            for (int i = 0; i < pairs.length; i += 2) o.put((String) pairs[i], pairs[i + 1]);
        } catch (JSONException impossible) {
            throw new IllegalStateException(impossible);
        }
        return o;
    }
}
