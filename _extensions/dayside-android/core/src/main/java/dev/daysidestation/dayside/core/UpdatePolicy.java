package dev.daysidestation.dayside.core;

/**
 * The payload's own decisions behind POST /update, as pure functions: confirming the
 * system's dialog for the user, and how long an install may wait for it. The checks on
 * the APK itself are the shell's ({@link dev.daysidestation.dayside.api.ApkUpdate}),
 * shared with the lifeline.
 */
final class UpdatePolicy {
    /** How long a committed install may wait for its confirmation before GET /update calls it failed. */
    static final long CONFIRM_WINDOW_MS = 90_000L;

    /**
     * The longest the system installer may be in front of a locked kiosk for one update:
     * writing the verified APK into the install session, then the confirmation window.
     * Granted only once the download is staged and verified, because the dialog appears
     * the moment the session is committed, and withdrawn as soon as the update fails or
     * the window runs out. The time limit is the backstop for an update whose end
     * nobody asks about.
     */
    static final long INSTALLER_EXEMPT_MS = CONFIRM_WINDOW_MS + 30_000L;

    private UpdatePolicy() { }

    /**
     * Whether the system's confirmation dialog may be tapped on the user's behalf.
     * Only for an APK the caller identified by hash and that matched: without a hash
     * the install still reaches the dialog, and a person decides.
     */
    static boolean mayAutoConfirm(boolean autoConfirmSetting, boolean sha256SuppliedAndVerified) {
        return autoConfirmSetting && sha256SuppliedAndVerified;
    }

    /**
     * True when an install that was committed at committedAtMs has waited past the
     * window. A confirmed install replaces this process, so a process that is still
     * here after the window was not updated: the dialog was dismissed, or it failed.
     */
    static boolean confirmationExpired(long committedAtMs, long nowMs) {
        return nowMs - committedAtMs > CONFIRM_WINDOW_MS;
    }
}
