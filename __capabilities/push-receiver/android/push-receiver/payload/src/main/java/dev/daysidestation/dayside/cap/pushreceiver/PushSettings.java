package dev.daysidestation.dayside.cap.pushreceiver;

import dev.daysidestation.dayside.core.SettingsRegistry;

/**
 * The push link's settings.
 *
 *   push.enabled               the link at all. Off: pushes come through Home Assistant only.
 *   push.background            keep the link with the app closed and the screen off (the
 *                              "high-priority push" setting): a foreground service with a
 *                              "Connected to home" notice. Off: pushes reach the app only
 *                              while it is open, and Home Assistant covers the rest.
 *   push.attentionMax          the loudest a push may be on this device (passive, heads-up,
 *                              wake, full-screen). Told to home in the hello; AttentionRenderer
 *                              lowers anything louder and the ack says device_max.
 *   push.helloSec              the hello interval while the app is on screen.
 *   push.helloBackgroundSec    the hello interval otherwise. Home counts a device gone after
 *                              2.5 intervals (at most 900 s), so 360 is the longest allowed.
 *                              Saving battery (BatteryBudget) it is 900, told to home with
 *                              economy: true, which then allows 2.5 of those.
 *   push.budget.wakeupsPerHour pushes with the screen off plus reconnects, per hour.
 *   push.budget.wakeLockMinPerDay  partial wake locks plus the screen kept on by wake
 *                              pushes, minutes a day.
 *   push.budget.cpuMinPerDay   the app's CPU time, minutes a day.
 *   push.budget.sampleMin      how often the counters are sampled. Two samples over any
 *                              budget turn economy on, one under every budget turns it off.
 */
final class PushSettings {
    static final String ENABLED = "push.enabled";
    static final String BACKGROUND = "push.background";
    static final String ATTENTION_MAX = "push.attentionMax";
    static final String HELLO_SEC = "push.helloSec";
    static final String HELLO_BACKGROUND_SEC = "push.helloBackgroundSec";
    static final String BUDGET_WAKEUPS = "push.budget.wakeupsPerHour";
    static final String BUDGET_WAKE_LOCK = "push.budget.wakeLockMinPerDay";
    static final String BUDGET_CPU = "push.budget.cpuMinPerDay";
    static final String BUDGET_SAMPLE_MIN = "push.budget.sampleMin";
    /** The background hello while saving battery: 15 min. */
    static final int ECONOMY_HELLO_SEC = 900;

    static final String[] ATTENTION_LEVELS = { "passive", "heads-up", "wake", "full-screen" };

    private PushSettings() { }

    static void declare(SettingsRegistry s) {
        s.declare(ENABLED, SettingsRegistry.Type.BOOLEAN, true);
        s.declare(BACKGROUND, SettingsRegistry.Type.BOOLEAN, true);
        s.declare(ATTENTION_MAX, SettingsRegistry.Type.STRING, "full-screen", SettingsRegistry.oneOf(ATTENTION_LEVELS));
        s.declare(HELLO_SEC, SettingsRegistry.Type.INTEGER, 30, SettingsRegistry.range(15, 120));
        s.declare(HELLO_BACKGROUND_SEC, SettingsRegistry.Type.INTEGER, 240, SettingsRegistry.range(60, 360));
        s.declare(BUDGET_WAKEUPS, SettingsRegistry.Type.INTEGER, 30, SettingsRegistry.range(1, 3600));
        s.declare(BUDGET_WAKE_LOCK, SettingsRegistry.Type.INTEGER, 10, SettingsRegistry.range(1, 1440));
        s.declare(BUDGET_CPU, SettingsRegistry.Type.INTEGER, 20, SettingsRegistry.range(1, 1440));
        s.declare(BUDGET_SAMPLE_MIN, SettingsRegistry.Type.INTEGER, 60, SettingsRegistry.range(5, 240));
    }

    static int helloSec(SettingsRegistry s, boolean visible, boolean economy) {
        if (visible) return (Integer) s.get(HELLO_SEC);
        return economy ? ECONOMY_HELLO_SEC : (Integer) s.get(HELLO_BACKGROUND_SEC);
    }

    static BatteryBudget.Budgets budgets(SettingsRegistry s) {
        return new BatteryBudget.Budgets((Integer) s.get(BUDGET_WAKEUPS), (Integer) s.get(BUDGET_WAKE_LOCK), (Integer) s.get(BUDGET_CPU));
    }

    static long sampleMs(SettingsRegistry s) {
        return (Integer) s.get(BUDGET_SAMPLE_MIN) * 60_000L;
    }
}
