package dev.daysidestation.dayside.core.spi;

/**
 * A capability that applies device-owner policy (lockdown: lock task, the status bar,
 * restrictions; native-home: the persistent HOME). Any number may be provided.
 * `device-owner` releases and resumes all of them together, behind one owner hold
 * (POST /device-owner/release, /device-owner/resume), so a release never leaves one
 * holder's policy in place.
 */
public interface OwnerPolicyHolder {
    /** For the answers: which holder did or failed what. */
    String name();

    /**
     * Undo every owner policy this holder applied. The owner hold is already set when
     * this runs, so the holder applies nothing again until it is resumed. Returns null
     * when all of it was done, else what failed.
     */
    String releaseOwnerPolicy();

    /**
     * The owner hold was cleared: apply this holder's policy again where its own rules
     * say so. Returns null when that was done (or there is nothing to apply), else what failed.
     */
    String resumeOwnerPolicy();
}
