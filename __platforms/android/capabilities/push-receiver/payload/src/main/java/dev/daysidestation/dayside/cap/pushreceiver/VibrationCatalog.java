package dev.daysidestation.dayside.cap.pushreceiver;

import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.Map;

/**
 * The closed set of vibration patterns a push may name (NotificationAttention on the
 * backend). Each is a waveform for VibrationEffect.createWaveform: milliseconds, off then
 * on, starting with the wait. The Home Assistant fallback sends the same numbers as the
 * companion app's vibrationPattern (PushNotificationAdapter HA_VIBRATION_PATTERNS); change
 * both together. Pure.
 */
final class VibrationCatalog {
    static final String NONE = "none";

    private static final Map<String, long[]> PATTERNS;
    static {
        Map<String, long[]> m = new LinkedHashMap<>();
        m.put("tick", new long[] { 0, 40 });
        m.put("double", new long[] { 0, 80, 120, 80 });
        m.put("long", new long[] { 0, 700 });
        m.put("car-here", new long[] { 0, 200, 120, 200, 120, 600 });
        m.put("alarm", new long[] { 0, 900, 400, 900, 400, 900, 400, 900 });
        PATTERNS = Collections.unmodifiableMap(m);
    }

    private VibrationCatalog() { }

    /** True for none and every catalog name. */
    static boolean has(String name) {
        return NONE.equals(name) || PATTERNS.containsKey(name);
    }

    /** The waveform, or null for none or an unknown name (nothing is played). A copy: callers may not change the catalog. */
    static long[] waveform(String name) {
        long[] w = name == null ? null : PATTERNS.get(name);
        return w == null ? null : w.clone();
    }

    static Iterable<String> names() {
        return PATTERNS.keySet();
    }
}
