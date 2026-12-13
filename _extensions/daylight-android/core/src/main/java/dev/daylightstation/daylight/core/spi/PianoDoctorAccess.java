package dev.daylightstation.daylight.core.spi;

import org.json.JSONObject;

/**
 * The piano doctor, as the kiosk page reaches it: the latest check, and requests to
 * check or fix now. Checks and fixes run on the doctor's own thread; these calls never
 * wait for one.
 */
public interface PianoDoctorAccess {
    /** The latest check, the open incident and the fix in progress, for the page. */
    JSONObject summary();

    /** Start a check now. False when one is already running. */
    boolean requestCheck(String source);

    /** Start the fix for the current verdict. False when a fix is already running. */
    default boolean requestFix(String source) { return requestFix(source, null, false); }

    /**
     * Start a fix as a person's run: the lease is taken as doctor-person (pre-empting an
     * automatic owner), the ladder starts at {@code from} (null: the verdict picks) and
     * ends at L3, or runs L4 alone when {@code from} is L4 and {@code confirm} is true.
     * False when a fix is already running, an owner other than doctor-person cannot be
     * pre-empted, the rung is unknown, or L4 is not confirmed.
     */
    boolean requestFix(String source, String from, boolean confirm);

    /** A maintenance-panel event: opened, closed or action. Logged with the open incident. */
    void maintenance(String event, JSONObject detail);
}
