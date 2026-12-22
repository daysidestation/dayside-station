package dev.daysidestation.dayside.api;

import java.io.File;

/**
 * Implemented by the shell, handed to the payload in Payload.start().
 * Keep it small: every method is a promise the shell keeps for every future payload.
 */
public interface ShellServices {
    /** The shell service's android.content.Context. */
    Object context();

    String deviceId();

    int shellVersionCode();

    /** Legacy payloads receive an unreachable process-local value. */
    String controlToken();
    default boolean acceptsControl(String token, boolean recovery) { return false; }
    default void watchControl(String token, Runnable abort) { abort.run(); }
    default void forgetControl(Runnable abort) { }
    /** Public HTTPS origin pinned by the installed kiosk shell. */
    default String stationOrigin() { return ""; }

    /** Older payloads cannot enforce origin binding. */
    default String inboxToken() { return ""; }
    /** Recheck the current phone binding online before replaying queued media. */
    default boolean mediaReplayAllowed() { return phoneOrigin().isEmpty(); }
    default long phoneBindingRevision() { return 0; }
    default String phoneOrigin() { return ""; }
    default String phoneCredential(String origin) { return ""; }

    /** Native Home's workload only, bound to the installed HTTPS backend. */
    default String tabletCredential(String origin) { return ""; }

    /** Directory payloads live in. A payload may keep its own state beneath it. */
    File payloadDir();

    /**
     * A shell-owned object by name (for example "accessibility" or "synth-engine"),
     * or null when absent. Replaces one getter per capability.
     */
    Object component(String name);

    void updateNotification(String text);

    /** Fetch, verify and activate a new payload. sha256 is required. Asynchronous. */
    String requestPayloadSwap(String url, String sha256);

    String requestPayloadRollback();

    /** Stop and start the current payload in place, with no fetch. Asynchronous. */
    String requestPayloadRestart();

    /** JSON: current, previous, available, boots, lastError. */
    String payloadStatusJson();

    /** One durable line in the shell log, which survives payload swaps. */
    void note(String kind, String message);

    /**
     * The shell's installer for an APK of this app (POST /update). The shell owns it
     * because the lifeline installs with the same code when the payload cannot serve.
     * Null for a shell older than this method: the payload then answers not_ready.
     */
    default ApkUpdate.Installer apkInstaller() { return null; }
}
