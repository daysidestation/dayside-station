package dev.daysidestation.dayside.cap.pushreceiver;

import android.content.Context;
import android.os.health.HealthStats;
import android.os.health.SystemHealthManager;
import android.os.health.TimerStat;
import android.os.health.UidHealthStats;

import java.util.Map;

/**
 * The app's own use from SystemHealthManager.takeMyUidSnapshot() (public since API 24; no
 * permission): CPU time, partial wake-lock time and network bytes. A figure the snapshot
 * does not hold, or a platform that refuses, reads as -1.
 */
final class AndroidUidHealth implements UidHealthSource {
    private final Context context;

    AndroidUidHealth(Context context) {
        this.context = context.getApplicationContext();
    }

    @Override public Snapshot take() {
        try {
            SystemHealthManager m = context.getSystemService(SystemHealthManager.class);
            if (m == null) return Snapshot.UNKNOWN;
            HealthStats s = m.takeMyUidSnapshot();
            if (s == null) return Snapshot.UNKNOWN;
            long cpu = sum(s, UidHealthStats.MEASUREMENT_USER_CPU_TIME_MS, UidHealthStats.MEASUREMENT_SYSTEM_CPU_TIME_MS);
            long net = sum(s, UidHealthStats.MEASUREMENT_MOBILE_RX_BYTES, UidHealthStats.MEASUREMENT_MOBILE_TX_BYTES,
                    UidHealthStats.MEASUREMENT_WIFI_RX_BYTES, UidHealthStats.MEASUREMENT_WIFI_TX_BYTES);
            long wakeLock = -1;
            if (s.hasTimers(UidHealthStats.TIMERS_WAKELOCKS_PARTIAL)) {
                wakeLock = 0;
                Map<String, TimerStat> timers = s.getTimers(UidHealthStats.TIMERS_WAKELOCKS_PARTIAL);
                for (TimerStat t : timers.values()) wakeLock += Math.max(0, t.getTime());
            }
            return new Snapshot(cpu, wakeLock, net);
        } catch (RuntimeException refused) {
            return Snapshot.UNKNOWN;
        }
    }

    /** The sum of the measurements the snapshot holds; -1 when it holds none of them. */
    private static long sum(HealthStats s, int... keys) {
        long total = -1;
        for (int k : keys) {
            if (!s.hasMeasurement(k)) continue;
            total = Math.max(total, 0) + Math.max(0, s.getMeasurement(k));
        }
        return total;
    }
}
