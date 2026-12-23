package dev.daysidestation.dayside.cap.biometric.shell;

import android.os.Build;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyPermanentlyInvalidatedException;
import android.security.keystore.KeyProperties;

import java.security.KeyPairGenerator;
import java.security.KeyStore;
import java.security.PrivateKey;
import java.security.Signature;
import java.security.cert.Certificate;
import java.security.spec.ECGenParameterSpec;
import java.util.ArrayList;
import java.util.List;

/**
 * The phone's two device-trust keys in the Android Keystore: EC P-256, SHA256withECDSA,
 * signing only, attested with the backend's enrollment nonce. StrongBox when the phone
 * has it, else the TEE. The biometric key needs one Class 3 biometric per signature
 * (timeout 0) and ends when a new biometric is enrolled. Private keys never leave the
 * Keystore; only public keys and certificates are read out.
 */
public final class KeystoreKeys {
    private static final String STORE = "AndroidKeyStore";

    public static final class Made {
        public final byte[] publicKeySpki;
        public final List<byte[]> chain;

        Made(byte[] publicKeySpki, List<byte[]> chain) {
            this.publicKeySpki = publicKeySpki;
            this.chain = chain;
        }
    }

    private KeystoreKeys() { }

    private static KeyStore store() throws Exception {
        KeyStore ks = KeyStore.getInstance(STORE);
        ks.load(null);
        return ks;
    }

    public static boolean exists(String alias) {
        try {
            return store().containsAlias(alias);
        } catch (Exception unreadable) {
            return false;
        }
    }

    public static void delete(String alias) {
        try {
            store().deleteEntry(alias);
        } catch (Exception ignored) {
            // Nothing to delete.
        }
    }

    /** A new key under the alias (the old one deleted), with its attestation chain. */
    public static Made generate(String alias, boolean biometric, byte[] challenge) throws Exception {
        delete(alias);
        if (Build.VERSION.SDK_INT < 28) return make(alias, biometric, challenge, false);
        try {
            return make(alias, biometric, challenge, true);
        } catch (java.security.ProviderException noStrongBox) {
            // StrongBoxUnavailableException (a ProviderException): this phone's keys live in the TEE.
            delete(alias);
            return make(alias, biometric, challenge, false);
        }
    }

    private static Made make(String alias, boolean biometric, byte[] challenge, boolean strongBox) throws Exception {
        KeyGenParameterSpec.Builder spec = new KeyGenParameterSpec.Builder(alias, KeyProperties.PURPOSE_SIGN)
                .setAlgorithmParameterSpec(new ECGenParameterSpec("secp256r1"))
                .setDigests(KeyProperties.DIGEST_SHA256)
                .setAttestationChallenge(challenge);
        if (strongBox && Build.VERSION.SDK_INT >= 28) spec.setIsStrongBoxBacked(true);
        if (biometric) {
            spec.setUserAuthenticationRequired(true).setInvalidatedByBiometricEnrollment(true);
            if (Build.VERSION.SDK_INT >= 30) {
                spec.setUserAuthenticationParameters(0, KeyProperties.AUTH_BIOMETRIC_STRONG);
            }
        }
        KeyPairGenerator g = KeyPairGenerator.getInstance(KeyProperties.KEY_ALGORITHM_EC, STORE);
        g.initialize(spec.build());
        byte[] spki = g.generateKeyPair().getPublic().getEncoded();
        Certificate[] certs = store().getCertificateChain(alias);
        List<byte[]> chain = new ArrayList<>();
        if (certs != null) for (Certificate c : certs) chain.add(c.getEncoded());
        return new Made(spki, chain);
    }

    /** DER ECDSA over the data with a key that needs no user (the device key). */
    public static byte[] sign(String alias, byte[] data) throws Exception {
        Signature s = initSign(alias);
        s.update(data);
        return s.sign();
    }

    /** A Signature ready to sign with the key; for the biometric key, to go into the prompt's CryptoObject. */
    public static Signature initSign(String alias) throws Exception {
        PrivateKey key = (PrivateKey) store().getKey(alias, null);
        if (key == null) throw new IllegalStateException("no key " + alias);
        Signature s = Signature.getInstance("SHA256withECDSA");
        s.initSign(key);
        return s;
    }

    /** True when the key exists and a new biometric (or a removed screen lock) has ended it. */
    public static boolean invalidated(String alias) {
        try {
            initSign(alias);
            return false;
        } catch (KeyPermanentlyInvalidatedException ended) {
            return true;
        } catch (Exception other) {
            return false;
        }
    }
}
