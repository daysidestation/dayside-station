package dev.daysidestation.dayside.cap.nfctap;

import dev.daysidestation.dayside.core.SettingsRegistry;

/**
 * The phone's own guard for a sticker tapped while it is locked: setting nfc.whenLocked.
 *
 *   allow       send it as it is (the default)
 *   unlock      ask for the lock screen to be dismissed first, then send
 *   biometric   ask for a fingerprint first (biometric's IdentityConfirmation, no proof);
 *               where no fingerprint can be asked for, unlock first instead
 *
 * A guard against a sticker brushed by a phone in a pocket: home never sees it. What a
 * sticker itself demands is its `require:` at home, which this does not replace. An
 * unlocked phone always sends. A phone whose lock state is unknown is treated as locked.
 *
 * If this phone does not read tags at the lock screen at all, `unlock` describes what
 * happens anyway; it is the one-line fallback in the device file.
 */
final class LockPolicy {
    static final String SETTING = "nfc.whenLocked";
    static final String ALLOW = "allow";
    static final String UNLOCK = "unlock";
    static final String BIOMETRIC = "biometric";

    enum Action { SEND, UNLOCK_FIRST, BIOMETRIC_FIRST }

    private LockPolicy() { }

    static void declare(SettingsRegistry s) {
        s.declare(SETTING, SettingsRegistry.Type.STRING, ALLOW, SettingsRegistry.oneOf(ALLOW, UNLOCK, BIOMETRIC));
    }

    /**
     * @param setting            nfc.whenLocked
     * @param lockState          locked, unlocked or anything else (unknown)
     * @param biometricAvailable whether a strong biometric can be asked for now
     */
    static Action decide(String setting, String lockState, boolean biometricAvailable) {
        if ("unlocked".equals(lockState)) return Action.SEND;
        if (UNLOCK.equals(setting)) return Action.UNLOCK_FIRST;
        if (BIOMETRIC.equals(setting)) return biometricAvailable ? Action.BIOMETRIC_FIRST : Action.UNLOCK_FIRST;
        return Action.SEND;
    }
}
