package dev.daysidestation.dayside.cap.pushreceiver;

import static org.junit.Assert.*;

import org.json.JSONObject;
import org.junit.Test;

public class AttentionRendererTest {
    /** max, full-screen granted, DND, ringer off (the view is installed) */
    private static AttentionRenderer.DeviceState device(String max, boolean fsi, boolean dnd, boolean ringerOff) {
        return new AttentionRenderer.DeviceState(max, fsi, true, dnd, ringerOff, false);
    }

    private static final AttentionRenderer.DeviceState SAVING = new AttentionRenderer.DeviceState("full-screen", true, true, false, false, true);

    private static final AttentionRenderer.DeviceState OPEN = device("full-screen", true, false, false);

    private static Attention ask(String level, String vibration, boolean critical) {
        return new Attention(level, vibration, "default", 0, critical, false);
    }

    @Test public void eachLevelIsRenderedAsAskedOnAnOpenDevice() {
        for (String level : Attention.LEVELS) {
            AttentionRenderer.Plan p = AttentionRenderer.plan(ask(level, "none", false), OPEN);
            assertEquals(level, p.rendered);
            assertEquals(level, p.requested);
            assertNull(p.reason);
        }
    }

    @Test public void theDeviceMaximumLowersAndSaysDeviceMax() {
        AttentionRenderer.Plan p = AttentionRenderer.plan(ask("full-screen", "none", false), device("heads-up", true, false, false));
        assertEquals("heads-up", p.rendered);
        assertEquals("full-screen", p.requested);
        assertEquals("device_max", p.reason);
        assertEquals("wake", AttentionRenderer.plan(ask("full-screen", "none", false), device("wake", true, false, false)).rendered);
        assertEquals("passive", AttentionRenderer.plan(ask("wake", "none", false), device("passive", true, false, false)).rendered);
    }

    @Test public void aMaximumAboveTheAskChangesNothing() {
        AttentionRenderer.Plan p = AttentionRenderer.plan(ask("heads-up", "none", false), device("wake", true, false, false));
        assertEquals("heads-up", p.rendered);
        assertNull(p.reason);
    }

    @Test public void anUnknownMaximumIsFullScreen() {
        assertEquals("full-screen", AttentionRenderer.plan(ask("full-screen", "none", false), device("loud", true, false, false)).rendered);
    }

    @Test public void fullScreenWithoutTheGrantIsHeadsUpAndSaysSo() {
        AttentionRenderer.Plan p = AttentionRenderer.plan(ask("full-screen", "none", false), device("full-screen", false, false, false));
        assertEquals("heads-up", p.rendered);
        assertEquals("fsi_not_granted", p.reason);
        assertFalse(p.fullScreen());
    }

    @Test public void fullScreenWithoutTheShellViewIsHeadsUp() {
        AttentionRenderer.DeviceState olderShell = new AttentionRenderer.DeviceState("full-screen", true, false, false, false, false);
        AttentionRenderer.Plan p = AttentionRenderer.plan(ask("full-screen", "none", false), olderShell);
        assertEquals("heads-up", p.rendered);
        assertEquals("fsi_not_granted", p.reason);
    }

    @Test public void wakeDoesNotNeedTheFullScreenGrant() {
        AttentionRenderer.Plan p = AttentionRenderer.plan(ask("wake", "none", false), device("full-screen", false, false, false));
        assertEquals("wake", p.rendered);
        assertTrue(p.wakesScreen());
    }

    @Test public void doNotDisturbLowersWakeAndFullScreenUnlessCritical() {
        AttentionRenderer.DeviceState dnd = device("full-screen", true, true, false);
        AttentionRenderer.Plan wake = AttentionRenderer.plan(ask("wake", "none", false), dnd);
        assertEquals("heads-up", wake.rendered);
        assertEquals("dnd", wake.reason);
        assertEquals("heads-up", AttentionRenderer.plan(ask("full-screen", "none", false), dnd).rendered);
        AttentionRenderer.Plan critical = AttentionRenderer.plan(ask("full-screen", "none", true), dnd);
        assertEquals("full-screen", critical.rendered);
        assertNull(critical.reason);
        assertTrue(critical.critical);
    }

    @Test public void doNotDisturbLeavesHeadsUpAndPassiveAlone() {
        AttentionRenderer.DeviceState dnd = device("full-screen", true, true, false);
        AttentionRenderer.Plan p = AttentionRenderer.plan(ask("heads-up", "none", false), dnd);
        assertEquals("heads-up", p.rendered);
        assertNull(p.reason);
    }

    @Test public void economyLowersWakeAndFullScreenToHeadsUpAndSaysEconomy() {
        for (String level : new String[] { "wake", "full-screen" }) {
            AttentionRenderer.Plan p = AttentionRenderer.plan(ask(level, "double", false), SAVING);
            assertEquals(level, "heads-up", p.rendered);
            assertEquals(level, "economy", p.reason);
            assertEquals("double", p.vibration);
        }
    }

    @Test public void economyLeavesHeadsUpAndPassiveAlone() {
        assertNull(AttentionRenderer.plan(ask("heads-up", "none", false), SAVING).reason);
        assertEquals("passive", AttentionRenderer.plan(ask("passive", "none", false), SAVING).rendered);
    }

    @Test public void economyNeverLowersACriticalPushOrAnApproval() {
        AttentionRenderer.Plan critical = AttentionRenderer.plan(ask("full-screen", "alarm", true), SAVING);
        assertEquals("full-screen", critical.rendered);
        assertNull(critical.reason);
        AttentionRenderer.Plan approval = AttentionRenderer.plan(new Attention("full-screen", "none", "default", 0, false, true), SAVING);
        assertEquals("full-screen", approval.rendered);
        assertNull(approval.reason);
        assertEquals("full-screen", AttentionRenderer.plan(new Attention("wake", "none", "default", 0, false, true), SAVING).rendered);
    }

    /** An approval request always asks to open full screen; other pushes keep what they asked. */
    @Test public void anApprovalRequestOpensFullScreenWhateverLevelItAsked() {
        for (String level : Attention.LEVELS) {
            AttentionRenderer.Plan p = AttentionRenderer.plan(new Attention(level, "none", "default", 0, false, true), OPEN);
            assertTrue(level, p.fullScreen());
            assertEquals("the ack still says what home asked", level, p.requested);
            assertEquals(level, AttentionRenderer.plan(ask(level, "none", false), OPEN).rendered);
        }
    }

    /** Without the grant (off by default for new installs on Android 14+) it is a heads-up, and says why. */
    @Test public void anApprovalWithoutTheFullScreenGrantIsHeadsUp() {
        AttentionRenderer.Plan p = AttentionRenderer.plan(new Attention("full-screen", "double", "default", 0, false, true),
                device("full-screen", false, false, false));
        assertFalse(p.fullScreen());
        assertEquals("heads-up", p.rendered);
        assertEquals("fsi_not_granted", p.reason);
    }

    /** The person's own limits still hold: the device maximum and Do Not Disturb. */
    @Test public void anApprovalStillKeepsTheDeviceMaximumAndDoNotDisturb() {
        Attention approval = new Attention("passive", "none", "default", 0, false, true);
        assertEquals("wake", AttentionRenderer.plan(approval, device("wake", true, false, false)).rendered);
        AttentionRenderer.Plan dnd = AttentionRenderer.plan(approval, device("full-screen", true, true, false));
        assertEquals("heads-up", dnd.rendered);
        assertEquals("dnd", dnd.reason);
    }

    @Test public void theDeviceMaximumIsReportedBeforeEconomy() {
        AttentionRenderer.DeviceState savingAtWake = new AttentionRenderer.DeviceState("wake", true, true, false, false, true);
        AttentionRenderer.Plan p = AttentionRenderer.plan(ask("full-screen", "none", false), savingAtWake);
        assertEquals("heads-up", p.rendered);
        assertEquals("device_max", p.reason);
    }

    @Test public void anApprovalPushIsReadAsOne() throws Exception {
        assertTrue(Attention.of(new JSONObject().put("category", "approval")).approval);
        assertFalse(Attention.of(new JSONObject().put("category", "household_alert")
                .put("attention", new JSONObject().put("level", "wake"))).approval);
        assertTrue(Attention.of(new JSONObject().put("category", "approval")
                .put("attention", new JSONObject().put("level", "full-screen"))).approval);
    }

    @Test public void theFirstReasonIsKept() {
        // Lowered by the maximum to wake, then by DND to heads-up: the ack says device_max.
        AttentionRenderer.Plan p = AttentionRenderer.plan(ask("full-screen", "none", false), device("wake", false, true, false));
        assertEquals("heads-up", p.rendered);
        assertEquals("device_max", p.reason);
    }

    @Test public void theCatalogPatternPlaysAtHeadsUpAndAbove() {
        assertEquals("car-here", AttentionRenderer.plan(ask("heads-up", "car-here", false), OPEN).vibration);
        assertEquals("double", AttentionRenderer.plan(ask("full-screen", "double", false), OPEN).vibration);
        assertNull(AttentionRenderer.plan(ask("passive", "double", false), OPEN).vibration);
        assertNull(AttentionRenderer.plan(ask("heads-up", "none", false), OPEN).vibration);
    }

    @Test public void aPushLoweredToPassiveDoesNotVibrate() {
        assertNull(AttentionRenderer.plan(ask("wake", "long", false), device("passive", true, false, false)).vibration);
    }

    @Test public void ringerOffOrDndStopsTheVibrationUnlessCritical() {
        assertNull(AttentionRenderer.plan(ask("heads-up", "long", false), device("full-screen", true, false, true)).vibration);
        assertNull(AttentionRenderer.plan(ask("heads-up", "long", false), device("full-screen", true, true, false)).vibration);
        assertEquals("long", AttentionRenderer.plan(ask("heads-up", "long", true), device("full-screen", true, false, true)).vibration);
        assertEquals("long", AttentionRenderer.plan(ask("full-screen", "long", true), device("full-screen", true, true, true)).vibration);
    }

    @Test public void ringerOffDoesNotLowerTheLevel() {
        assertEquals("full-screen", AttentionRenderer.plan(ask("full-screen", "none", false), device("full-screen", true, false, true)).rendered);
    }

    @Test public void theTierFollowsTheRenderedLevelAndSound() {
        assertEquals(ChannelPlan.Tier.LOW, AttentionRenderer.plan(ask("passive", "none", false), OPEN).tier);
        assertEquals(ChannelPlan.Tier.ALERT, AttentionRenderer.plan(ask("full-screen", "none", false), OPEN).tier);
        assertEquals(ChannelPlan.Tier.LOW, AttentionRenderer.plan(ask("heads-up", "none", false), device("passive", true, false, false)).tier);
        Attention mute = new Attention("wake", "none", "none", 0, false, false);
        assertEquals(ChannelPlan.Tier.ALERT_MUTE, AttentionRenderer.plan(mute, OPEN).tier);
        Attention alarm = new Attention("full-screen", "alarm", "alarm", 0, true, false);
        assertEquals(ChannelPlan.Tier.ALARM, AttentionRenderer.plan(alarm, OPEN).tier);
    }

    // ── what a push asks for ───────────────────────────────────────────────────

    @Test public void theAttentionBlockIsRead() throws Exception {
        JSONObject n = new JSONObject().put("attention", new JSONObject()
                .put("level", "full-screen").put("vibration", "car-here").put("sound", "alarm").put("timeoutSec", 120).put("critical", true));
        Attention a = Attention.of(n);
        assertEquals("full-screen", a.level);
        assertEquals("car-here", a.vibration);
        assertEquals("alarm", a.sound);
        assertEquals(120, a.timeoutSec);
        assertTrue(a.critical);
    }

    @Test public void noAttentionBlockAsksForWhatImportanceImplies() throws Exception {
        assertEquals("heads-up", Attention.of(new JSONObject().put("presentation", new JSONObject().put("importance", "high"))).level);
        assertEquals("heads-up", Attention.of(new JSONObject().put("urgency", "critical")).level);
        assertEquals("passive", Attention.of(new JSONObject().put("urgency", "normal")).level);
        assertEquals("passive", Attention.of(null).level);
    }

    @Test public void unknownValuesReadAsTheirDefaults() throws Exception {
        JSONObject n = new JSONObject().put("urgency", "high").put("attention", new JSONObject()
                .put("level", "loud").put("vibration", "buzz").put("sound", "siren").put("timeoutSec", 99999));
        Attention a = Attention.of(n);
        assertEquals("heads-up", a.level);
        assertEquals("none", a.vibration);
        assertEquals("default", a.sound);
        assertEquals(3600, a.timeoutSec);
    }

    // ── the catalog ────────────────────────────────────────────────────────────

    @Test public void theCatalogIsTheBackendsList() {
        StringBuilder names = new StringBuilder();
        for (String n : VibrationCatalog.names()) names.append(n).append(' ');
        assertEquals("tick double long car-here alarm ", names.toString());
        assertTrue(VibrationCatalog.has("none"));
        assertFalse(VibrationCatalog.has("buzz"));
        assertNull(VibrationCatalog.waveform("none"));
    }

    @Test public void everyWaveformStartsWithAWaitAndHasOnAndOffPairs() {
        for (String n : VibrationCatalog.names()) {
            long[] w = VibrationCatalog.waveform(n);
            assertEquals(n, 0L, w[0]);
            assertEquals(n, 0, w.length % 2);
        }
    }

    @Test public void aWaveformIsACopy() {
        VibrationCatalog.waveform("tick")[1] = 9999;
        assertEquals(40L, VibrationCatalog.waveform("tick")[1]);
    }
}
