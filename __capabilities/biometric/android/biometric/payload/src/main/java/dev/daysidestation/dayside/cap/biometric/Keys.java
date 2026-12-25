package dev.daysidestation.dayside.cap.biometric;

import java.util.List;

/**
 * The Android Keystore as the capability uses it, behind an interface so JVM tests can
 * replace it. The installed shell's KeystoreKeys does the work on the phone.
 */
interface Keys {
    /** The device key: signs without the person. */
    String DEVICE_ALIAS = "dayside.device.v1";
    /** The biometric key: one Class 3 biometric per signature; a new fingerprint invalidates it. */
    String BIOMETRIC_ALIAS = "dayside.biometric.v1";

    /** Admin's lock: one finger or screen lock per signature. */
    String UNLOCK_ALIAS = "dayside.unlock.v1";

    /** What a key asks of the person at each signature. */
    enum Asks { NOTHING, FINGER, FINGER_OR_SCREEN_LOCK }

    final class Generated {
        final byte[] publicKeySpki;
        /** DER certificates, leaf first, root last. */
        final List<byte[]> chain;

        Generated(byte[] publicKeySpki, List<byte[]> chain) {
            this.publicKeySpki = publicKeySpki;
            this.chain = chain;
        }
    }

    boolean exists(String alias);

    /**
     * A new EC P-256 signing key under the alias (replacing any there), attested with the
     * challenge. StrongBox when the phone has it, else the TEE.
     */
    Generated generate(String alias, Asks asks, byte[] challenge) throws Exception;

    /** DER ECDSA over the data with a key that needs no user (the device key). */
    byte[] sign(String alias, byte[] data) throws Exception;

    /** True when a new biometric enrollment (or a removed lock screen) has ended the key. */
    boolean invalidated(String alias);

    void delete(String alias);
}
