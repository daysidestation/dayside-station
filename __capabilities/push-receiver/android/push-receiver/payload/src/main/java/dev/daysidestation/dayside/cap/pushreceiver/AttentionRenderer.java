package dev.daysidestation.dayside.cap.pushreceiver;

/**
 * How loud a push is on this device, decided before anything is shown. Pure: the device's
 * state comes in as facts, so the whole clamp table runs in JVM tests.
 *
 *   An approval request (category approval) is raised to full-screen whatever level it asked:
 *   it opens the full-screen view with its answers, like an incoming call. The ack's
 *   `requested` still says what home asked.
 *
 *   rendered = the requested level, lowered in this order, the first reason kept for the ack:
 *     1. above push.attentionMax                       → attentionMax       device_max
 *     2. wake or full-screen while saving battery
 *        (BatteryBudget), unless critical or an
 *        approval                                      → heads-up           economy
 *     3. full-screen without the full-screen grant,
 *        or without the shell's full-screen view      → heads-up           fsi_not_granted
 *     4. wake or full-screen under Do Not Disturb,
 *        unless critical                               → heads-up           dnd
 *
 * The catalog vibration plays at heads-up and above, never under Do Not Disturb or with the
 * ringer off unless the push is critical. The channel tier follows the level and sound:
 * passive is the family's low channel; louder levels use its alert channel, its alert
 * channel without sound (sound none), or its alarm channel (sound alarm).
 */
final class AttentionRenderer {
    static final String REASON_DEVICE_MAX = "device_max";
    static final String REASON_FSI = "fsi_not_granted";
    static final String REASON_DND = "dnd";
    static final String REASON_ECONOMY = "economy";

    /** The device as it is when the push arrives. */
    static final class DeviceState {
        final String attentionMax;
        final boolean fullScreenGranted;
        final boolean fullScreenViewInstalled;
        final boolean doNotDisturb;
        final boolean ringerOff;
        /** Saving battery: BatteryBudget found the app over its budget. */
        final boolean economy;

        DeviceState(String attentionMax, boolean fullScreenGranted, boolean fullScreenViewInstalled,
                    boolean doNotDisturb, boolean ringerOff, boolean economy) {
            this.attentionMax = attentionMax;
            this.fullScreenGranted = fullScreenGranted;
            this.fullScreenViewInstalled = fullScreenViewInstalled;
            this.doNotDisturb = doNotDisturb;
            this.ringerOff = ringerOff;
            this.economy = economy;
        }
    }

    /** What to show. */
    static final class Plan {
        final String requested;
        final String rendered;
        /** Null when nothing was lowered. */
        final String reason;
        /** The catalog pattern to play, or null for none. */
        final String vibration;
        final ChannelPlan.Tier tier;
        final boolean critical;

        Plan(String requested, String rendered, String reason, String vibration, ChannelPlan.Tier tier, boolean critical) {
            this.requested = requested;
            this.rendered = rendered;
            this.reason = reason;
            this.vibration = vibration;
            this.tier = tier;
            this.critical = critical;
        }

        boolean wakesScreen() { return Attention.WAKE.equals(rendered); }

        boolean fullScreen() { return Attention.FULL_SCREEN.equals(rendered); }
    }

    private AttentionRenderer() { }

    static Plan plan(Attention a, DeviceState s) {
        String level = a.approval ? Attention.FULL_SCREEN : a.level;
        String reason = null;
        int max = Attention.rank(s.attentionMax);
        if (max < 0) max = Attention.rank(Attention.FULL_SCREEN);
        if (Attention.rank(level) > max) {
            level = Attention.LEVELS.get(max);
            reason = REASON_DEVICE_MAX;
        }
        if (s.economy && loud(level) && !a.critical && !a.approval) {
            level = Attention.HEADS_UP;
            if (reason == null) reason = REASON_ECONOMY;
        }
        if (Attention.FULL_SCREEN.equals(level) && !(s.fullScreenGranted && s.fullScreenViewInstalled)) {
            level = Attention.HEADS_UP;
            if (reason == null) reason = REASON_FSI;
        }
        if (loud(level) && s.doNotDisturb && !a.critical) {
            level = Attention.HEADS_UP;
            if (reason == null) reason = REASON_DND;
        }
        boolean mayVibrate = a.critical || !(s.doNotDisturb || s.ringerOff);
        String vibration = !Attention.PASSIVE.equals(level) && mayVibrate && VibrationCatalog.waveform(a.vibration) != null
                ? a.vibration : null;
        return new Plan(a.level, level, reason, vibration, ChannelPlan.tier(level, a.sound), a.critical);
    }

    private static boolean loud(String level) {
        return Attention.WAKE.equals(level) || Attention.FULL_SCREEN.equals(level);
    }
}
