package dev.daysidestation.dayside.cap.location;

import org.json.JSONException;
import org.json.JSONObject;

/**
 * How often the phone asks for a position, by what it is doing. Pure.
 *
 *   activity              balanced                                  precise
 *   still                 no updates (geofences, passive, heartbeat) the same
 *   walking, on_bicycle   balanced power, 2 min, 50 m, held 10 min  high accuracy, 1 min, 25 m, 5 min
 *   in_vehicle            high accuracy, 30 s, 100 m, held 5 min    high accuracy, 15 s, 50 m, 2 min
 *   live share            high accuracy, 10 s, not held             the same
 *
 * "Held" is how long Play services may batch fixes before it delivers them: what keeps
 * the cost near zero. Running counts as walking. Before the first transition arrives
 * the activity is unknown, and unknown samples as walking, so a phone that has just
 * started is never blind.
 */
public final class Profiles {
    public static final String BALANCED = "balanced";
    public static final String PRECISE = "precise";
    /** Play services' Priority values. */
    static final int HIGH_ACCURACY = 100;
    static final int BALANCED_POWER = 102;
    static final String[] ACTIVITIES = { "still", "walking", "running", "on_bicycle", "in_vehicle", "unknown" };

    private Profiles() { }

    /** One location request. */
    static final class Request {
        final int priority;
        final long intervalMs;
        final double minDistanceM;
        final long maxDelayMs;

        Request(int priority, long intervalMs, double minDistanceM, long maxDelayMs) {
            this.priority = priority;
            this.intervalMs = intervalMs;
            this.minDistanceM = minDistanceM;
            this.maxDelayMs = maxDelayMs;
        }

        JSONObject toJson() {
            try {
                return new JSONObject().put("priority", priority).put("intervalMs", intervalMs)
                        .put("minDistanceM", minDistanceM).put("maxDelayMs", maxDelayMs);
            } catch (JSONException impossible) {
                throw new IllegalStateException(impossible);
            }
        }

        @Override public boolean equals(Object o) {
            if (!(o instanceof Request)) return false;
            Request r = (Request) o;
            return priority == r.priority && intervalMs == r.intervalMs && minDistanceM == r.minDistanceM && maxDelayMs == r.maxDelayMs;
        }

        @Override public int hashCode() { return java.util.Objects.hash(priority, intervalMs, minDistanceM, maxDelayMs); }

        @Override public String toString() { return priority + "/" + intervalMs + "ms/" + minDistanceM + "m/" + maxDelayMs + "ms"; }
    }

    static final Request SHARE = new Request(HIGH_ACCURACY, 10_000L, 0, 0);

    /** The request for an activity; null for none (still). A live share overrides the activity. */
    static Request forState(String profile, String activity, boolean sharing) {
        if (sharing) return SHARE;
        boolean precise = PRECISE.equals(profile);
        switch (activity == null ? "unknown" : activity) {
            case "still":
                return null;
            case "in_vehicle":
                return precise ? new Request(HIGH_ACCURACY, 15_000L, 50, 2 * 60_000L)
                        : new Request(HIGH_ACCURACY, 30_000L, 100, 5 * 60_000L);
            case "walking":
            case "running":
            case "on_bicycle":
            default:
                return precise ? new Request(HIGH_ACCURACY, 60_000L, 25, 5 * 60_000L)
                        : new Request(BALANCED_POWER, 2 * 60_000L, 50, 10 * 60_000L);
        }
    }

    /**
     * The table the shell half applies by itself (an activity transition, a reboot):
     * every activity's row, null for none.
     */
    static JSONObject table(String profile) {
        try {
            JSONObject rows = new JSONObject();
            for (String activity : ACTIVITIES) {
                Request r = forState(profile, activity, false);
                rows.put(activity, r == null ? JSONObject.NULL : r.toJson());
            }
            return rows;
        } catch (JSONException impossible) {
            throw new IllegalStateException(impossible);
        }
    }
}
