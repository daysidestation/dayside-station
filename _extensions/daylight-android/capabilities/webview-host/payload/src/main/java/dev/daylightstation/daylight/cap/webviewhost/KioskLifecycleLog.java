package dev.daylightstation.daylight.cap.webviewhost;

import org.json.JSONException;
import org.json.JSONObject;

/**
 * The kiosk Activity's lifecycle, as log-store lines (`kiosk.lifecycle`). Pure Java:
 * the session gathers the facts, this shapes them. A kiosk window that vanished with
 * nothing in the log store could not be explained afterwards; these lines carry the
 * cause candidates (finishing, a configuration change, memory trims, what was in front).
 */
final class KioskLifecycleLog {
    private KioskLifecycleLog() { }

    /** What is known when the event happens. Null: not known, logged as JSON null. */
    static final class Facts {
        Boolean finishing, changingConfig, screenOn, keyguardLocked;
        String frontPackage;
        Long ramFreeMb, uptimeSec;
        Integer trimLevel;
        /** Why, when known: replaced-or-fault (a detach without a destroy), closed-by-kiosk. */
        String cause;
    }

    // ComponentCallbacks2 levels, copied so this class needs no Android.
    static final int TRIM_RUNNING_MODERATE = 5, TRIM_RUNNING_LOW = 10, TRIM_RUNNING_CRITICAL = 15,
            TRIM_UI_HIDDEN = 20, TRIM_BACKGROUND = 40, TRIM_MODERATE = 60, TRIM_COMPLETE = 80;

    static JSONObject event(String event, Facts f) throws JSONException {
        JSONObject o = new JSONObject().put("event", event)
                .put("finishing", orNull(f.finishing))
                .put("changingConfig", orNull(f.changingConfig))
                .put("frontPackage", orNull(f.frontPackage))
                .put("screenOn", orNull(f.screenOn))
                .put("keyguardLocked", orNull(f.keyguardLocked))
                .put("ramFreeMb", orNull(f.ramFreeMb))
                .put("uptimeSec", orNull(f.uptimeSec));
        if (f.trimLevel != null) o.put("trimLevel", (int) f.trimLevel).put("trimName", trimName(f.trimLevel));
        if (f.cause != null) o.put("cause", f.cause);
        return o;
    }

    /**
     * A destroyed window is a warning. A detach without a destroy is usually a payload
     * swap, and hiding or showing is routine.
     */
    static String level(String event) {
        return "destroyed".equals(event) ? "warn" : "info";
    }

    /**
     * Only trims that say memory is short. UI_HIDDEN arrives with every hide, which the
     * hidden event already says.
     */
    static boolean worthLogging(int level) {
        return level >= TRIM_RUNNING_LOW && level != TRIM_UI_HIDDEN;
    }

    static String trimName(int level) {
        switch (level) {
            case TRIM_RUNNING_MODERATE: return "RUNNING_MODERATE";
            case TRIM_RUNNING_LOW: return "RUNNING_LOW";
            case TRIM_RUNNING_CRITICAL: return "RUNNING_CRITICAL";
            case TRIM_UI_HIDDEN: return "UI_HIDDEN";
            case TRIM_BACKGROUND: return "BACKGROUND";
            case TRIM_MODERATE: return "MODERATE";
            case TRIM_COMPLETE: return "COMPLETE";
            default: return "level " + level;
        }
    }

    private static Object orNull(Object v) { return v == null ? JSONObject.NULL : v; }
}
