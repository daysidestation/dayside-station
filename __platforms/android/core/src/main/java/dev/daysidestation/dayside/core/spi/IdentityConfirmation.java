package dev.daysidestation.dayside.core.spi;

import java.util.function.Consumer;

/**
 * Provided by `biometric`: proof that this phone (and, at STRONG, the person holding it)
 * agrees to one exact statement, signed by a Keystore key the household's owner has
 * confirmed. In process only, through core.services(); no Android type crosses it. A
 * consumer must cope with the provider being absent (a device without the capability).
 *
 * Three keys, each enrolled with the backend's device trust and confirmed by the owner:
 *   DEVICE  `dayside.device.v1`, no user presence: hellos, taps, low-tier presses.
 *   STRONG  `dayside.biometric.v1`, one Class 3 biometric per signature (no time window).
 *   UNLOCK  `dayside.unlock.v1`, a finger or the phone's screen lock per signature: Admin's
 *           own lock, the context admin:unlock and nothing else.
 *
 * The statement is built by the caller with core's ProofStatement, using {@link #keyId}
 * for the key line. A null statement at STRONG asks for a biometric without a proof (a
 * local check, such as a lock setting); at DEVICE it fails.
 */
public interface IdentityConfirmation {
    enum Strength { DEVICE, STRONG, UNLOCK }

    enum Status { CONFIRMED, FAILED, CANCELLED, UNAVAILABLE }

    /** The one context UNLOCK signs, and which only UNLOCK signs. */
    String ADMIN_UNLOCK = "admin:unlock";

    /** Why a confirmation is UNAVAILABLE. NONE_ENROLLED at UNLOCK: the phone has no screen lock. */
    String NONE_ENROLLED = "none_enrolled";
    String NO_HARDWARE = "no_hardware";
    String KEY_INVALIDATED = "key_invalidated";
    String KEY_NOT_ACTIVE = "key_not_active";
    /** The person turned the fingerprint off in the app (setting feature.biometric.on). STRONG only. */
    String SWITCHED_OFF = "switched_off";
    /** What a consumer shows the person for {@link #SWITCHED_OFF}. */
    String SWITCHED_OFF_TEXT = "Turned off on the This device page";

    final class Request {
        /** What the prompt says it is for, shown to the person (STRONG and UNLOCK). */
        public String reason;
        /** The proof context (push:hello, nfc:tap, nfc:admin, approval:decide, notification:press, admin:unlock). */
        public String context;
        /** The exact text to sign; null for a STRONG confirmation without a proof. */
        public String statement;
        public Strength strength = Strength.STRONG;
    }

    final class Result {
        public Status status;
        /** The key that signed; null without a signature. */
        public String keyId;
        /** base64url DER ECDSA over the statement's UTF-8 bytes; null without a statement. */
        public String signature;
        /** One of the reasons above when UNAVAILABLE, else null. */
        public String unavailableReason;

        public static Result of(Status status, String keyId, String signature, String unavailableReason) {
            Result r = new Result();
            r.status = status;
            r.keyId = keyId;
            r.signature = signature;
            r.unavailableReason = unavailableReason;
            return r;
        }

        @Override public String toString() {
            return status + (unavailableReason == null ? "" : " (" + unavailableReason + ")") + (keyId == null ? "" : " by " + keyId);
        }
    }

    /** Asks for the confirmation; `done` runs once, on any thread. */
    void confirm(Request request, Consumer<Result> done);

    /** CONFIRMED when a confirmation at this strength can succeed now, else UNAVAILABLE. */
    Status availability(Strength strength);

    /** Why {@link #availability} is UNAVAILABLE, or null when it is not. */
    String unavailableReason(Strength strength);

    /**
     * The id of the key that signs at this strength (enrolled, pending or active), for the
     * statement's key line; null when there is none.
     */
    String keyId(Strength strength);
}
