package dev.daysidestation.dayside.cap.biometric;

import android.content.Context;
import android.os.Build;

import dev.daysidestation.dayside.cap.biometric.shell.ConfirmActivity;
import dev.daysidestation.dayside.cap.biometric.shell.KeystoreKeys;

import java.util.List;

/** The phone: the installed shell's Keystore keys and prompt, and the platform's biometric state. */
final class AndroidBiometrics implements Keys, Signer.Platform, Signer.Prompt {
    private final Context context;

    AndroidBiometrics(Context context) {
        this.context = context.getApplicationContext();
        // Fails here, not later, on a shell without the biometric half (caught by the capability).
        KeystoreKeys.class.getName();
        ConfirmActivity.class.getName();
    }

    @Override public boolean exists(String alias) { return KeystoreKeys.exists(alias); }

    @Override public Generated generate(String alias, boolean biometric, byte[] challenge) throws Exception {
        KeystoreKeys.Made made = KeystoreKeys.generate(alias, biometric, challenge);
        List<byte[]> chain = made.chain;
        return new Generated(made.publicKeySpki, chain);
    }

    @Override public byte[] sign(String alias, byte[] data) throws Exception { return KeystoreKeys.sign(alias, data); }

    @Override public boolean invalidated(String alias) { return KeystoreKeys.invalidated(alias); }

    @Override public void delete(String alias) { KeystoreKeys.delete(alias); }

    @Override public int strongBiometric() {
        if (Build.VERSION.SDK_INT < 30) return NO_HARDWARE;
        android.hardware.biometrics.BiometricManager m = context.getSystemService(android.hardware.biometrics.BiometricManager.class);
        if (m == null) return NO_HARDWARE;
        int answer = m.canAuthenticate(android.hardware.biometrics.BiometricManager.Authenticators.BIOMETRIC_STRONG);
        if (answer == android.hardware.biometrics.BiometricManager.BIOMETRIC_SUCCESS) return READY;
        if (answer == android.hardware.biometrics.BiometricManager.BIOMETRIC_ERROR_NONE_ENROLLED) return NONE_ENROLLED;
        return NO_HARDWARE;
    }

    @Override public boolean start(String id) {
        context.startActivity(ConfirmActivity.intent(context, id));
        return true;
    }
}
