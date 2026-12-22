package dev.daysidestation.dayside.cap.pushreceiver;

import org.json.JSONObject;

import java.io.File;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.StandardCopyOption;
import java.time.ZoneId;
import java.util.function.BooleanSupplier;
import java.util.function.Consumer;
import java.util.function.LongSupplier;
import java.util.function.Supplier;

/**
 * The push link's battery budget at work: counts what the link costs (pushes received with
 * the screen off, reconnects, the screen kept on by wake pushes), samples them with the
 * platform's figures when a sample is due (checked at each hello), and keeps BatteryBudget's
 * verdict, with its state, in a file beside the payload's state so a restart or a payload
 * swap does not start the count again.
 *
 * Economy changes two things: the background hello stretches to 15 min and says
 * economy: true (PushReceiverCapability), and AttentionRenderer shows a wake or full-screen
 * push as heads-up unless it is critical or an approval, acked with reason economy. Each
 * change of state is one PUSH line in the shell log; each push shown smaller is recorded.
 */
final class BatteryWatch {
    static final String STATE_FILE = "push-battery.json";

    interface Clock {
        /** Time since boot, deep sleep included. */
        long elapsedMs();
        long wallMs();
    }

    private final UidHealthSource health;
    private final File file;
    private final Supplier<BatteryBudget.Budgets> budgets;
    private final LongSupplier periodMs;
    private final BooleanSupplier screenOn;
    private final Clock clock;
    private final ZoneId zone;
    private final Consumer<String> log;

    private BatteryBudget budget;
    private long wakeups;
    private long wakeMs;
    private volatile boolean economy;

    BatteryWatch(UidHealthSource health, File file, Supplier<BatteryBudget.Budgets> budgets, LongSupplier periodMs,
                 BooleanSupplier screenOn, Clock clock, ZoneId zone, Consumer<String> log) {
        this.health = health;
        this.file = file;
        this.budgets = budgets;
        this.periodMs = periodMs;
        this.screenOn = screenOn;
        this.clock = clock;
        this.zone = zone;
        this.log = log;
        JSONObject saved = read(file);
        budget = BatteryBudget.fromJson(saved);
        economy = budget.economy();
        long[] counts = savedCounts(saved);
        wakeups = counts[0];
        wakeMs = counts[1];
    }

    boolean economy() { return economy; }

    /** Takes a sample when one is due. True when economy turned on or off. */
    synchronized boolean tick() {
        long now = clock.elapsedMs();
        if (!budget.due(now, periodMs.getAsLong())) return false;
        UidHealthSource.Snapshot s;
        try {
            s = health.take();
        } catch (RuntimeException refused) {
            s = UidHealthSource.Snapshot.UNKNOWN;
        }
        if (s == null) s = UidHealthSource.Snapshot.UNKNOWN;
        BatteryBudget.Budgets b = budgets.get();
        BatteryBudget.Change change = budget.sample(
                new BatteryBudget.Counters(now, s.cpuMs, s.wakeLockMs, s.networkBytes, wakeups, wakeMs), clock.wallMs(), b);
        economy = budget.economy();
        save();
        if (change == BatteryBudget.Change.ON) {
            log.accept("economy on: " + overWords(budget.overMeasure(), budget.lastRates(), b)
                    + "; background hello every " + PushSettings.ECONOMY_HELLO_SEC + " s, wake and full-screen shown as heads-up");
        } else if (change == BatteryBudget.Change.OFF) {
            log.accept("economy off: under every budget again; " + budget.shownSmaller() + " shown smaller meanwhile");
        }
        return change != BatteryBudget.Change.NONE;
    }

    /** The socket opened: a reconnect wakes the radio. */
    synchronized void connected() {
        wakeups++;
    }

    synchronized JSONObject describe() {
        return budget.describe(budgets.get(), zone);
    }

    /** The renderer the link shows pushes with, counting what each costs. */
    PushRenderer meter(PushRenderer inner) {
        return new PushRenderer() {
            @Override public Result post(JSONObject n) {
                arrived();
                Result r = inner.post(n);
                if (r != null && r.shown) shown(n, r);
                return r;
            }

            @Override public void cancel(String id) { inner.cancel(id); }
            @Override public void dismiss(String tag) { inner.dismiss(tag); }
            @Override public void outcome(String tag, String notificationId, String text) { inner.outcome(tag, notificationId, text); }
            @Override public void restore(String tag) { inner.restore(tag); }
        };
    }

    private void arrived() {
        boolean on;
        try {
            on = screenOn.getAsBoolean();
        } catch (RuntimeException unknown) {
            on = false;
        }
        if (!on) {
            synchronized (this) { wakeups++; }
        }
    }

    private synchronized void shown(JSONObject n, PushRenderer.Result r) {
        if (Attention.WAKE.equals(r.rendered)) wakeMs += AndroidPushRenderer.WAKE_MS;
        if (AttentionRenderer.REASON_ECONOMY.equals(r.reason)) {
            budget.downgraded(n.optString("id", ""), n.optString("title", ""), r.requested, clock.wallMs());
            save();
        }
    }

    private static String overWords(BatteryBudget.Measure m, BatteryBudget.Rates r, BatteryBudget.Budgets b) {
        if (m == null || r == null) return "over budget";
        switch (m) {
            case WAKEUPS: return String.format(java.util.Locale.ROOT, "%.1f wake-ups an hour, budget %d", r.wakeupsPerHour, b.wakeupsPerHour);
            case WAKE_LOCK: return String.format(java.util.Locale.ROOT, "%.1f min of wake lock a day, budget %d", r.wakeLockMinPerDay, b.wakeLockMinPerDay);
            default: return String.format(java.util.Locale.ROOT, "%.1f min of CPU a day, budget %d", r.cpuMinPerDay, b.cpuMinPerDay);
        }
    }

    /** The app's counters as of the last save; they only go up, so a restart carries on from them. */
    private static long[] savedCounts(JSONObject saved) {
        JSONObject counts = saved == null ? null : saved.optJSONObject("counts");
        if (counts == null) return new long[] { 0, 0 };
        return new long[] { Math.max(0, counts.optLong("wakeups")), Math.max(0, counts.optLong("wakeMs")) };
    }

    private void save() {
        if (file == null) return;
        try {
            JSONObject out = budget.toJson().put("counts", new JSONObject().put("wakeups", wakeups).put("wakeMs", wakeMs));
            File dir = file.getParentFile();
            if (dir != null) dir.mkdirs();
            File tmp = new File(dir, file.getName() + ".tmp");
            Files.write(tmp.toPath(), out.toString().getBytes(StandardCharsets.UTF_8));
            Files.move(tmp.toPath(), file.toPath(), StandardCopyOption.REPLACE_EXISTING, StandardCopyOption.ATOMIC_MOVE);
        } catch (IOException | org.json.JSONException | RuntimeException unwritable) {
            // Kept in memory; the next save tries again.
        }
    }

    private static JSONObject read(File file) {
        if (file == null || !file.isFile()) return null;
        try {
            return new JSONObject(new String(Files.readAllBytes(file.toPath()), StandardCharsets.UTF_8));
        } catch (IOException | org.json.JSONException unreadable) {
            return null;
        }
    }
}
