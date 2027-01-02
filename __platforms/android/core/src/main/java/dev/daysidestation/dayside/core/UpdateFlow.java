package dev.daysidestation.dayside.core;

import dev.daysidestation.dayside.api.ApkUpdate;

import java.io.File;

/**
 * POST /update: the shell's install flow ({@link ApkUpdate}: fetch, hash, package and
 * version checks, commit), then what only the payload decides: whether the system's
 * confirmation dialog is tapped for the user.
 */
final class UpdateFlow {
    static final class Result {
        final long bytes;
        /** The confirmation dialog will be tapped for the user. */
        final boolean confirming;
        /** The system installs it with no confirmation (this app is device owner). */
        final boolean silent;
        Result(long bytes, boolean confirming) { this(bytes, confirming, false); }
        Result(long bytes, boolean confirming, boolean silent) { this.bytes = bytes; this.confirming = confirming; this.silent = silent; }
    }

    /** The shell's installer plus the payload's confirmation. */
    interface Device extends ApkUpdate.Installer {
        boolean autoConfirmSetting();
        /** Start tapping the confirmation for this session. */
        void confirm(int sessionId);
        /** Just before an update whose hash was checked is handed to the system, where that shows a dialog. */
        void pauseChecker();
        /** The update did not reach the system. */
        void resumeChecker();
    }

    private UpdateFlow() { }

    /** See {@link ApkUpdate#run}. A silent install has no dialog, so nothing is confirmed. */
    static Result run(String url, String sha256, File staged, ApkUpdate.Fetcher fetcher, Device device, Runnable verified) throws Exception {
        ApkUpdate.Committed c;
        try {
            c = ApkUpdate.run(url, sha256, staged, fetcher, device, () -> {
                verified.run();
                if (sha256 != null && !device.installsSilently()) device.pauseChecker();
            });
        } catch (Exception notCommitted) {
            device.resumeChecker();
            throw notCommitted;
        }
        boolean confirming = !c.silent && UpdatePolicy.mayAutoConfirm(device.autoConfirmSetting(), sha256 != null);
        if (confirming) device.confirm(c.sessionId);
        return new Result(c.bytes, confirming, c.silent);
    }
}
