package dev.daysidestation.dayside.cap.pushreceiver;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.time.Instant;
import java.time.ZoneId;
import java.time.format.DateTimeFormatter;
import java.time.format.FormatStyle;
import java.util.ArrayDeque;
import java.util.Deque;

/**
 * Whether the push link is costing more battery than its budget, decided from samples of
 * cumulative counters. Pure: the counters come in (UidHealthSource for the platform's,
 * BatteryWatch for the app's own), so the whole rule runs in JVM tests.
 *
 * Android gives an app no share of the battery, so the budget is set on what the app can
 * measure of itself, each turned into a rate over the time between two samples:
 *
 *   wake-ups        pushes received with the screen off, plus socket reconnects   per hour
 *   wake-lock time  the app's partial wake locks, plus the screen kept on by
 *                   wake pushes                                                    minutes a day
 *   CPU time        the app's user and system CPU                                  minutes a day
 *
 * Over any budget for two samples in a row turns economy on; one sample under every
 * budget turns it off. A sample whose counters went back (a reboot, or the platform's
 * battery statistics reset on a charge) is a new starting point with no verdict, and the
 * run of samples over starts again. A measure the platform will not give is left out.
 *
 * While economy is on each push shown smaller is recorded (the last 20 kept) for the
 * Battery row on the phone's home and GET /push/status.
 */
final class BatteryBudget {
    static final int DOWNGRADES_KEPT = 20;
    static final int OVER_SAMPLES_TO_SAVE = 2;
    private static final int TITLE_MAX = 60;

    enum Measure {
        WAKEUPS("wakeups", "wake-ups"), WAKE_LOCK("wakeLock", "wake-lock time"), CPU("cpu", "CPU time");

        final String key;
        final String words;

        Measure(String key, String words) {
            this.key = key;
            this.words = words;
        }

        static Measure of(String key) {
            for (Measure m : values()) if (m.key.equals(key)) return m;
            return null;
        }
    }

    enum Change { NONE, ON, OFF }

    /** push.budget.*: the most the link may cost. */
    static final class Budgets {
        final int wakeupsPerHour;
        final int wakeLockMinPerDay;
        final int cpuMinPerDay;

        Budgets(int wakeupsPerHour, int wakeLockMinPerDay, int cpuMinPerDay) {
            this.wakeupsPerHour = wakeupsPerHour;
            this.wakeLockMinPerDay = wakeLockMinPerDay;
            this.cpuMinPerDay = cpuMinPerDay;
        }
    }

    /** Cumulative counters at one moment. The platform's are -1 when it will not say. */
    static final class Counters {
        /** Time since boot, deep sleep included. */
        final long elapsedMs;
        final long cpuMs;
        final long wakeLockMs;
        final long networkBytes;
        /** Pushes received with the screen off, plus socket reconnects. */
        final long wakeups;
        /** The screen kept on by wake pushes. */
        final long wakeMs;

        Counters(long elapsedMs, long cpuMs, long wakeLockMs, long networkBytes, long wakeups, long wakeMs) {
            this.elapsedMs = elapsedMs;
            this.cpuMs = cpuMs;
            this.wakeLockMs = wakeLockMs;
            this.networkBytes = networkBytes;
            this.wakeups = wakeups;
            this.wakeMs = wakeMs;
        }

        JSONObject toJson() throws JSONException {
            return new JSONObject().put("elapsedMs", elapsedMs).put("cpuMs", cpuMs).put("wakeLockMs", wakeLockMs)
                    .put("networkBytes", networkBytes).put("wakeups", wakeups).put("wakeMs", wakeMs);
        }

        static Counters fromJson(JSONObject o) {
            if (o == null || !o.has("elapsedMs")) return null;
            return new Counters(o.optLong("elapsedMs"), o.optLong("cpuMs", -1), o.optLong("wakeLockMs", -1),
                    o.optLong("networkBytes", -1), o.optLong("wakeups"), o.optLong("wakeMs"));
        }
    }

    /** The rates between the last two samples; -1 for a measure the platform did not give. */
    static final class Rates {
        final double wakeupsPerHour;
        final double wakeLockMinPerDay;
        final double cpuMinPerDay;
        final double networkKbPerHour;

        Rates(double wakeupsPerHour, double wakeLockMinPerDay, double cpuMinPerDay, double networkKbPerHour) {
            this.wakeupsPerHour = wakeupsPerHour;
            this.wakeLockMinPerDay = wakeLockMinPerDay;
            this.cpuMinPerDay = cpuMinPerDay;
            this.networkKbPerHour = networkKbPerHour;
        }

        /** The first measure over its budget, or null. */
        Measure over(Budgets b) {
            if (wakeupsPerHour > b.wakeupsPerHour) return Measure.WAKEUPS;
            if (wakeLockMinPerDay > b.wakeLockMinPerDay) return Measure.WAKE_LOCK;
            if (cpuMinPerDay > b.cpuMinPerDay) return Measure.CPU;
            return null;
        }

        JSONObject toJson() throws JSONException {
            return new JSONObject().put("wakeupsPerHour", round(wakeupsPerHour)).put("wakeLockMinPerDay", round(wakeLockMinPerDay))
                    .put("cpuMinPerDay", round(cpuMinPerDay)).put("networkKbPerHour", round(networkKbPerHour));
        }

        static Rates fromJson(JSONObject o) {
            if (o == null) return null;
            return new Rates(o.optDouble("wakeupsPerHour", -1), o.optDouble("wakeLockMinPerDay", -1),
                    o.optDouble("cpuMinPerDay", -1), o.optDouble("networkKbPerHour", -1));
        }
    }

    private Counters last;
    private Rates lastRates;
    private int overStreak;
    private boolean economy;
    private long sinceMs;
    private Measure overMeasure;
    private int shownSmaller;
    /** Newest first. */
    private final Deque<JSONObject> downgrades = new ArrayDeque<>();

    boolean economy() { return economy; }
    long sinceMs() { return sinceMs; }
    Measure overMeasure() { return overMeasure; }
    int shownSmaller() { return shownSmaller; }
    Rates lastRates() { return lastRates; }
    long lastElapsedMs() { return last == null ? -1 : last.elapsedMs; }

    /** A sample is due after the period, at once with none taken, and after a reboot. */
    boolean due(long elapsedMs, long periodMs) {
        return last == null || elapsedMs < last.elapsedMs || elapsedMs - last.elapsedMs >= periodMs;
    }

    Change sample(Counters now, long wallMs, Budgets b) {
        Counters before = last;
        last = now;
        if (before == null || wentBack(before, now)) {
            overStreak = 0;
            return Change.NONE;
        }
        double hours = (now.elapsedMs - before.elapsedMs) / 3_600_000.0;
        double days = hours / 24.0;
        long partial = known(before.wakeLockMs, now.wakeLockMs) ? now.wakeLockMs - before.wakeLockMs : 0;
        double wakeLockMin = (partial + (now.wakeMs - before.wakeMs)) / 60_000.0;
        lastRates = new Rates(
                (now.wakeups - before.wakeups) / hours,
                wakeLockMin / days,
                known(before.cpuMs, now.cpuMs) ? (now.cpuMs - before.cpuMs) / 60_000.0 / days : -1,
                known(before.networkBytes, now.networkBytes) ? (now.networkBytes - before.networkBytes) / 1024.0 / hours : -1);
        Measure over = lastRates.over(b);
        if (over == null) {
            overStreak = 0;
            if (!economy) return Change.NONE;
            economy = false;
            return Change.OFF;
        }
        overStreak++;
        if (economy) {
            overMeasure = over;
            return Change.NONE;
        }
        if (overStreak < OVER_SAMPLES_TO_SAVE) return Change.NONE;
        economy = true;
        sinceMs = wallMs;
        overMeasure = over;
        shownSmaller = 0;
        return Change.ON;
    }

    /** A push shown smaller than asked because of economy. */
    void downgraded(String id, String title, String requested, long wallMs) {
        shownSmaller++;
        JSONObject d = new JSONObject();
        try {
            String t = title == null ? "" : title;
            d.put("id", id == null ? "" : id).put("title", t.length() > TITLE_MAX ? t.substring(0, TITLE_MAX) : t)
                    .put("requested", requested).put("at", wallMs);
        } catch (JSONException impossible) {
            throw new IllegalStateException(impossible);
        }
        downgrades.addFirst(d);
        while (downgrades.size() > DOWNGRADES_KEPT) downgrades.removeLast();
    }

    /** One line for the Battery row: "Saving battery since 14:02: wake-ups over budget, 3 notifications shown smaller". */
    String headline(ZoneId zone) {
        if (!economy) return "Within the battery budget";
        String at = DateTimeFormatter.ofLocalizedTime(FormatStyle.SHORT).format(Instant.ofEpochMilli(sinceMs).atZone(zone));
        String what = overMeasure == null ? "over budget" : overMeasure.words + " over budget";
        return "Saving battery since " + at + ": " + what + ", " + shownSmaller
                + (shownSmaller == 1 ? " notification" : " notifications") + " shown smaller";
    }

    /** For GET /push/status and the Battery row. */
    JSONObject describe(Budgets b, ZoneId zone) {
        try {
            JSONArray list = new JSONArray();
            for (JSONObject d : downgrades) list.put(new JSONObject(d.toString()));
            return new JSONObject()
                    .put("economy", economy)
                    .put("since", economy ? sinceMs : JSONObject.NULL)
                    .put("over", economy && overMeasure != null ? overMeasure.key : JSONObject.NULL)
                    .put("shownSmaller", shownSmaller)
                    .put("headline", headline(zone))
                    .put("budgets", new JSONObject().put("wakeupsPerHour", b.wakeupsPerHour)
                            .put("wakeLockMinPerDay", b.wakeLockMinPerDay).put("cpuMinPerDay", b.cpuMinPerDay))
                    .put("rates", lastRates == null ? JSONObject.NULL : lastRates.toJson())
                    .put("downgrades", list);
        } catch (JSONException impossible) {
            throw new IllegalStateException(impossible);
        }
    }

    JSONObject toJson() {
        try {
            JSONArray list = new JSONArray();
            for (JSONObject d : downgrades) list.put(d);
            return new JSONObject()
                    .put("last", last == null ? JSONObject.NULL : last.toJson())
                    .put("rates", lastRates == null ? JSONObject.NULL : lastRates.toJson())
                    .put("overStreak", overStreak)
                    .put("economy", economy)
                    .put("since", sinceMs)
                    .put("over", overMeasure == null ? JSONObject.NULL : overMeasure.key)
                    .put("shownSmaller", shownSmaller)
                    .put("downgrades", list);
        } catch (JSONException impossible) {
            throw new IllegalStateException(impossible);
        }
    }

    /** The saved state; anything unreadable starts fresh. */
    static BatteryBudget fromJson(JSONObject o) {
        BatteryBudget b = new BatteryBudget();
        if (o == null) return b;
        Object economy = o.opt("economy");
        if (!(economy instanceof Boolean)) return b;
        b.last = Counters.fromJson(o.optJSONObject("last"));
        b.lastRates = Rates.fromJson(o.optJSONObject("rates"));
        b.overStreak = Math.max(0, o.optInt("overStreak"));
        b.economy = (Boolean) economy;
        b.sinceMs = o.optLong("since");
        b.overMeasure = Measure.of(o.optString("over", ""));
        b.shownSmaller = Math.max(0, o.optInt("shownSmaller"));
        JSONArray list = o.optJSONArray("downgrades");
        for (int i = 0; list != null && i < list.length() && b.downgrades.size() < DOWNGRADES_KEPT; i++) {
            JSONObject d = list.optJSONObject(i);
            if (d != null) b.downgrades.addLast(d);
        }
        return b;
    }

    private static boolean wentBack(Counters a, Counters b) {
        if (b.elapsedMs <= a.elapsedMs) return true;
        if (b.wakeups < a.wakeups || b.wakeMs < a.wakeMs) return true;
        return known(a.cpuMs, b.cpuMs) && b.cpuMs < a.cpuMs
                || known(a.wakeLockMs, b.wakeLockMs) && b.wakeLockMs < a.wakeLockMs
                || known(a.networkBytes, b.networkBytes) && b.networkBytes < a.networkBytes;
    }

    private static boolean known(long a, long b) {
        return a >= 0 && b >= 0;
    }

    private static double round(double v) {
        return v < 0 ? -1 : Math.round(v * 100) / 100.0;
    }
}
