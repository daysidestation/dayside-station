package dev.daysidestation.dayside.cap.nativehome;

import static org.junit.Assert.*;

import dev.daysidestation.dayside.core.CoreRuntime;
import dev.daysidestation.dayside.core.spi.DeviceAdminAccess;
import dev.daysidestation.dayside.core.spi.OwnerPolicyControl;
import dev.daysidestation.dayside.core.spi.OwnerPolicyHolder;
import dev.daysidestation.dayside.core.testing.TestCore;

import org.json.JSONObject;
import org.junit.After;
import org.junit.Before;
import org.junit.Rule;
import org.junit.Test;
import org.junit.rules.TemporaryFolder;

import java.util.ArrayList;
import java.util.List;

public class NativeHomeCapabilityTest {
    @Rule public TemporaryFolder tmp = new TemporaryFolder();
    private CoreRuntime core;
    private NativeHomeCapability cap;
    private final FakePolicy policy = new FakePolicy();
    private boolean owner = true;
    private String hold;
    private int screenOffs;

    private static final class FakePolicy implements HomePolicy {
        String alias = "disabled";
        boolean preferred;
        boolean launch = true;
        @Override public boolean launchSystemHome() {
            assertFalse(preferred);
            assertEquals("disabled", alias);
            return launch;
        }
        String failPrefer;
        final List<String> calls = new ArrayList<>();
        @Override public String aliasState() { return alias; }
        @Override public String setAlias(boolean enabled) { calls.add("alias " + enabled); alias = enabled ? "enabled" : "disabled"; return null; }
        @Override public String preferHome() { calls.add("prefer"); if (failPrefer != null) return failPrefer; preferred = true; return null; }
        @Override public String clearPreferred() { calls.add("clear"); preferred = false; return null; }
    }

    @Before public void setUp() throws Exception {
        core = TestCore.create(tmp.newFolder());
        core.services().provide(DeviceAdminAccess.class, new DeviceAdminAccess() {
            @Override public boolean adminActive() { return owner; }
            @Override public boolean isOwner() { return owner; }
            @Override public boolean adminFeature() { return true; }
            @Override public void lockNow() { screenOffs++; }
            @Override public void reboot() { }
        });
        core.services().provide(OwnerPolicyControl.class, new OwnerPolicyControl() {
            @Override public String releaseAll(String why) { hold = why; return holder().releaseOwnerPolicy(); }
            @Override public String hold() { return hold; }
        });
        cap = new NativeHomeCapability();
        assertEquals("native-home", cap.name());
        core.add(cap);
        core.prepare(new JSONObject());
        cap.usePolicyForTest(policy);
    }

    @After public void tearDown() {
        cap.stop();
        TestCore.releaseMainThread();
    }

    private OwnerPolicyHolder holder() {
        for (OwnerPolicyHolder h : core.services().all(OwnerPolicyHolder.class)) if ("native-home".equals(h.name())) return h;
        return null;
    }

    @Test public void asOwnerItEnablesTheAliasAndMakesItThePreferredHome() throws Exception {
        cap.start();
        assertEquals("enabled", policy.alias);
        assertTrue(policy.preferred);
        JSONObject s = TestCore.get(core, "/home");
        assertTrue(s.getBoolean("claimed"));
        assertEquals("enabled", s.getString("alias"));
        assertTrue(s.isNull("ownerHold"));
    }

    @Test public void withoutOwnershipOrUnderAHoldItClaimsNothing() throws Exception {
        owner = false;
        cap.start();
        assertTrue(policy.calls.isEmpty());
        assertFalse(TestCore.get(core, "/home").getBoolean("claimed"));
        owner = true;
        hold = "crash loop: 5 starts in a row";
        cap.apply();
        assertTrue("a hold set by the shell's crash guard holds across payloads", policy.calls.isEmpty());
        assertEquals("crash loop: 5 starts in a row", TestCore.get(core, "/home").getString("ownerHold"));
    }

    @Test public void releaseHandsHomeBackAndResumeClaimsItAgain() throws Exception {
        cap.start();
        assertNull(core.services().find(OwnerPolicyControl.class).releaseAll("released by request"));
        assertEquals("disabled", policy.alias);
        assertFalse(policy.preferred);
        assertFalse(TestCore.get(core, "/home").getBoolean("claimed"));
        hold = null;
        assertNull(holder().resumeOwnerPolicy());
        assertEquals("enabled", policy.alias);
        assertTrue(policy.preferred);
    }

    @Test public void aRefusedPreferenceIsReportedOnceAndOnResume() throws Exception {
        policy.failPrefer = "SecurityException: not owner";
        cap.start();
        cap.apply();
        JSONObject s = TestCore.get(core, "/home");
        assertFalse(s.getBoolean("claimed"));
        assertEquals("SecurityException: not owner", s.getString("error"));
        assertEquals("SecurityException: not owner", holder().resumeOwnerPolicy());
        long notes = ((dev.daysidestation.dayside.core.testing.FakeShell) core.shell()).notes.stream()
                .filter(n -> n.contains("HOME not claimed")).count();
        assertEquals("the same failure is noted once", 1, notes);
    }

    @Test public void theClaimCanBeSwitchedOff() throws Exception {
        core.settings().set(NativeHomeCapability.CLAIM, false);
        cap.start();
        assertTrue(policy.calls.isEmpty());
    }

    // ── the lock, commit-confirm and sessions ────────────────────────────────

    private static final class FakeDevice implements NativeHomeCapability.Device {
        long elapsed = 1_000, now = 1_800_000_000_000L;
        int homeBrought, paused, pageWindows;
        @Override public void openPageWindow() { pageWindows++; }
        long processAge = Long.MAX_VALUE;
        @Override public long processAgeMs() { return processAge; }
        @Override public long elapsed() { return elapsed; }
        @Override public long now() { return now; }
        @Override public void bringHomeToFront() { homeBrought++; }
        @Override public void pauseMedia() { paused++; }
        int phoneHomes;
        java.util.function.Consumer<String> front;
        java.util.function.Consumer<Boolean> screen;
        String lockLabel;
        Runnable lockTap;
        @Override public boolean openPhoneHome() { phoneHomes++; return true; }
        @Override public void watchFront(java.util.function.Consumer<String> l) { front = l; }
        @Override public void watchScreen(java.util.function.Consumer<Boolean> l) { screen = l; }
        @Override public void lockControl(String label, String confirm, Runnable tap) { lockLabel = label; lockTap = tap; }
        void advance(long ms) { elapsed += ms; now += ms; }
        String frontActivity = "";
        byte[] shot = { 1, 2, 3 };
        @Override public String frontActivity() { return frontActivity; }
        @Override public byte[] captureFront() { return shot; }
    }

    private static final class FakeHost implements dev.daysidestation.dayside.api.HomeHost {
        boolean resumed = true, lockTask;
        @Override public Object activity() { return null; }
        @Override public void attach(dev.daysidestation.dayside.api.HomeController c) { }
        @Override public void detach(dev.daysidestation.dayside.api.HomeController c) { }
        @Override public boolean resumed() { return resumed; }
        @Override public void setLockTask(boolean on) { lockTask = on; }
        @Override public boolean lockTaskActive() { return lockTask; }
        boolean keepOn = true;
        @Override public void setKeepScreenOn(boolean on) { keepOn = on; }
    }

    private dev.daysidestation.dayside.core.testing.FakeDevicePolicy dpm;
    private FakeDevice clock;
    private FakeHost host;
    private final List<String> launched = new ArrayList<>();

    /** Owner, lock on, RetroArch installed, a downloaded game and a player. */
    private boolean failLaunch;

    private void locked() throws Exception {
        dpm = new dev.daysidestation.dayside.core.testing.FakeDevicePolicy();
        dpm.installed.add("com.retroarch.ra32");
        if (clock == null) clock = new FakeDevice();
        if (host == null) host = new FakeHost();
        core.services().provide(dev.daysidestation.dayside.core.spi.ActionList.class, new dev.daysidestation.dayside.core.spi.ActionList() {
            @Override public org.json.JSONArray actions() { return new org.json.JSONArray(); }
            @Override public String gameActionId(String gameId) { return "pokemon-red".equals(gameId) ? "g-gb-pokemon-red" : null; }
            @Override public JSONObject run(String id) { launched.add("game " + id); return new JSONObject(); }
            @Override public JSONObject runSessionGame(String id) throws Exception {
                if (failLaunch) throw new IllegalStateException("RetroArch did not open");
                launched.add("session-game " + id);
                return new JSONObject();
            }
        });
        core.services().provide(dev.daysidestation.dayside.core.spi.LinkHandler.class, new dev.daysidestation.dayside.core.spi.LinkHandler() {
            @Override public String kind() { return "media"; }
            @Override public JSONObject handle(String arg, java.util.Map<String, String> q) { launched.add("media " + arg + " " + q.get("id")); return new JSONObject(); }
        });
        // device-owner's control, as it does it: the hold, then every holder.
        core.services().provide(OwnerPolicyControl.class, new OwnerPolicyControl() {
            @Override public String releaseAll(String why) { hold = why; return holder().releaseOwnerPolicy(); }
            @Override public String hold() { return hold; }
        });
        cap.useDevicePolicyForTest(dpm);
        cap.useDeviceForTest(clock);
        cap.useHostForTest(host);
        core.settings().set(NativeHomeCapability.LOCK, true);
        cap.start();
        cap.useHostForTest(host);
        cap.apply();
    }

    private JSONObject post(String path, String body) throws Exception { return TestCore.call(core, "POST", path, null, body); }

    private void confirmedLock() throws Exception {
        locked();
        assertFalse(cap.beginAndroidVisit());
        post("/home/confirm", null);
        dpm.lockTask = true;
    }

    @Test public void screenPinningIsNotAnOwnerLock() throws Exception {
        confirmedLock();
        dpm.lockTask = false;
        assertFalse(cap.beginAndroidVisit());
        assertTrue(policy.preferred);
    }

    @Test public void operatorLockEndsVisit() throws Exception {
        confirmedLock();
        assertTrue(cap.beginAndroidVisit());
        post("/home/lock", null);
        assertTrue(policy.preferred);
        assertTrue(host.lockTask);
    }

    @Test public void localParentAndUsbCannotReleaseOwner() throws Exception {
        confirmedLock();
        policy.calls.clear();
        core.settings().set(NativeHomeCapability.PARENT_TOTP, TEST_SECRET);
        assertEquals("open", cap.parentForTest().tryCode(Totp.code(TEST_KEY, Totp.step(clock.now))));
        core.events().publish("usb-key", new JSONObject().put("event", "verified")
                .put("keyId", "test").put("label", "Test"));
        assertFalse(policy.calls.contains("clear"));
        assertTrue(host.lockTask);
        assertNull(cap.parentForTest().escapeClient());
    }

    @Test public void visitLeavesSettingsAloneAndCanEndEarly() throws Exception {
        confirmedLock();
        assertTrue(cap.beginAndroidVisit());
        cap.apply();
        assertFalse(cap.beginAndroidVisit());
        assertFalse(host.lockTask);
        assertFalse(policy.preferred);
        assertNull(hold);
        assertEquals(true, core.settings().get("home.claim"));
        assertEquals(true, core.settings().get("home.lock"));
        cap.endAndroidVisit();
        assertTrue(policy.preferred);
        assertTrue(host.lockTask);
    }

    @Test public void failedLauncherRestoresLockImmediately() throws Exception {
        confirmedLock();
        policy.launch = false;
        assertFalse(cap.beginAndroidVisit());
        assertTrue(policy.preferred);
        assertTrue(host.lockTask);
    }

    @Test public void wakeChecksElapsedDeadlineAndTickRetriesFailedRestore() throws Exception {
        confirmedLock();
        assertTrue(cap.beginAndroidVisit());
        host.resumed = false;
        clock.advance(300000L);
        policy.failPrefer = "busy";
        clock.screen.accept(true);
        assertTrue(clock.homeBrought > 0);
        assertFalse(policy.preferred);
        policy.failPrefer = null;
        host.resumed = true;
        clock.advance(5000L);
        cap.tick();
        assertTrue(policy.preferred);
        assertTrue(host.lockTask);
    }

    @Test public void operatorReleaseOutlastsVisit() throws Exception {
        confirmedLock();
        assertTrue(cap.beginAndroidVisit());
        core.services().find(OwnerPolicyControl.class).releaseAll("maintenance");
        cap.endAndroidVisit();
        clock.advance(301000L);
        cap.tick();
        assertEquals("maintenance", hold);
        assertFalse(policy.preferred);
        assertFalse(host.lockTask);
        assertEquals(0, clock.homeBrought);
    }

    @Test public void freshPayloadReclaimsHomeDuringVisit() throws Exception {
        confirmedLock();
        assertTrue(cap.beginAndroidVisit());
        assertRestartRestoresHome();
    }

    @Test public void restartAfterAliasEnabledStillRestoresLockTask() throws Exception {
        confirmedLock();
        assertTrue(cap.beginAndroidVisit());
        host.resumed = false;
        dpm.lockTask = false;
        cap.endAndroidVisit();
        assertEquals("enabled", policy.alias);
        assertFalse(host.lockTask);
        clock.homeBrought = 0;
        assertRestartRestoresHome();
    }

    @Test public void bothPadsConsumeSharedStepsButPersonalCodesStillGoOnline() throws Exception {
        locked();
        core.settings().set(NativeHomeCapability.PARENT_TOTP, TEST_SECRET);
        String first = Totp.code(TEST_KEY, Totp.step(clock.now));
        assertEquals("open", cap.parentForTest().tryCode(first));
        assertFalse(cap.parentForTest().reserveEscapeCode(first));
        clock.advance(30000);
        String second = Totp.code(TEST_KEY, Totp.step(clock.now));
        assertTrue(cap.parentForTest().reserveEscapeCode(second));
        assertEquals("wrong", cap.parentForTest().tryCode(second));
        assertTrue(cap.parentForTest().reserveEscapeCode("000000"));
    }

    @Test public void restartDuringUnlockedSpaceRestoresHome() throws Exception {
        confirmedLock();
        household();
        assertNull(cap.parentForTest().openSpace("kid-a"));
        clock.processAge = 1000;
        clock.homeBrought = 0;
        dpm.lockTask = false;
        assertRestartRestoresHome();
    }

    @Test public void restartDuringUnlockedVideoRestoresHome() throws Exception {
        confirmedLock();
        post("/session", "{\"rev\":1,\"for\":\"kid\",\"experience\":{\"kind\":\"video\",\"ref\":\"plex:12345\"},\"durationMs\":60000}");
        clock.processAge = 1000;
        clock.homeBrought = 0;
        dpm.lockTask = false;
        assertRestartRestoresHome();
    }

    @Test public void restartDuringLockedVideoDoesNotStealForeground() throws Exception {
        confirmedLock();
        post("/session", "{\"rev\":1,\"for\":\"kid\",\"experience\":{\"kind\":\"video\",\"ref\":\"plex:12345\"},\"durationMs\":60000}");
        clock.processAge = 1000;
        clock.homeBrought = 0;
        dpm.lockTask = true;
        NativeHomeCapability next = restartBackgrounded();
        next.tick();
        assertEquals(0, clock.homeBrought);
        next.stop();
    }

    private void assertRestartRestoresHome() throws Exception {
        NativeHomeCapability next = restartBackgrounded();
        assertTrue(policy.preferred);
        assertTrue(clock.homeBrought > 0);
        host.resumed = true;
        next.tick();
        assertTrue(host.lockTask);
        next.stop();
    }

    private NativeHomeCapability restartBackgrounded() throws Exception {
        cap.stop();
        NativeHomeCapability next = new NativeHomeCapability();
        CoreRuntime again = TestCore.create(tmp.getRoot().listFiles()[0]);
        again.services().provide(DeviceAdminAccess.class, core.services().find(DeviceAdminAccess.class));
        again.add(next);
        again.prepare(new JSONObject());
        again.settings().set("home.lock", true);
        next.useDeviceForTest(clock);
        next.useDevicePolicyForTest(dpm);
        next.usePolicyForTest(policy);
        host.resumed = false;
        next.useHostForTest(host);
        next.start();
        return next;
    }

    @Test public void theLockIsLockTaskOnTheHomeTheStatusBarTheKeyguardAndTwoRestrictionsOnly() throws Exception {
        locked();
        assertTrue(host.lockTask);
        assertEquals(new java.util.TreeSet<>(java.util.Collections.singleton("test.package")), dpm.lockTaskPackages);
        assertTrue(dpm.statusBarDisabled);
        assertTrue(dpm.keyguardDisabled);
        assertEquals(new java.util.TreeSet<>(java.util.Arrays.asList("no_add_user", "no_safe_boot")), dpm.restrictions);
        assertFalse("never no_debugging_features", dpm.restrictions.contains("no_debugging_features"));
        assertTrue("RetroArch is hidden between sessions", dpm.hidden.contains("com.retroarch.ra32"));
        assertTrue(TestCore.get(core, "/home").getJSONObject("lock").getBoolean("applied"));
    }

    @Test public void releaseLeavesTheDeviceAsItWasAndResumeLocksAgain() throws Exception {
        String untouched = new dev.daysidestation.dayside.core.testing.FakeDevicePolicy().state();
        locked();
        assertNull(core.services().find(OwnerPolicyControl.class).releaseAll("released by request"));
        assertFalse(host.lockTask);
        // As it was, but for the keyguard: the native home is the lock screen, and a release
        // never brings back Android's.
        assertTrue(dpm.keyguardDisabled);
        dpm.keyguardDisabled = false;
        assertEquals("the device is otherwise as it was", untouched, dpm.state());
        dpm.keyguardDisabled = true;
        assertTrue(dpm.restrictions.isEmpty());
        assertFalse(dpm.hidden.contains("com.retroarch.ra32"));
        hold = null;
        holder().resumeOwnerPolicy();
        assertTrue(host.lockTask);
        assertTrue(dpm.statusBarDisabled);
    }

    @Test public void anUnconfirmedLockReleasesItselfAndAConfirmedOneStays() throws Exception {
        locked();
        JSONObject lock = TestCore.get(core, "/home").getJSONObject("lock");
        assertFalse(lock.getBoolean("confirmed"));
        assertEquals(clock.now + 600_000L, lock.getLong("releasesAtMs"));
        clock.advance(599_000);
        cap.tick();
        assertNull("not yet", hold);
        clock.advance(2_000);
        cap.tick();
        assertTrue(hold, hold.startsWith("commit-confirm"));
        assertFalse(host.lockTask);
        assertFalse(dpm.statusBarDisabled);

        // Resume starts a new window; home confirms; the window never runs out again.
        hold = null;
        holder().resumeOwnerPolicy();
        assertTrue(dpm.statusBarDisabled);
        assertTrue(post("/home/confirm", null).getBoolean("ok"));
        clock.advance(3_600_000);
        cap.tick();
        assertNull(hold);
        assertTrue(dpm.statusBarDisabled);
        assertTrue(TestCore.get(core, "/home").getJSONObject("lock").isNull("releasesAtMs"));
    }

    private static String game(long rev, long ms) {
        return "{\"rev\":" + rev + ",\"for\":\"kid\",\"experience\":{\"kind\":\"game\",\"ref\":\"pokemon-red\",\"title\":\"Pokemon Red\"},\"durationMs\":" + ms + ",\"reason\":\"chores done\"}";
    }

    @Test public void aGameSessionAllowsRetroArchForItsLifeAndEndsOnTime() throws Exception {
        locked();
        assertFalse(TestCore.get(core, "/session").getBoolean("active"));
        JSONObject r = post("/session", game(5, 120_000));
        assertEquals(200, r.getInt("_status"));
        assertEquals(5, r.getJSONObject("session").getLong("rev"));
        assertEquals(java.util.Collections.singletonList("session-game g-gb-pokemon-red"), launched);
        assertTrue(dpm.lockTaskPackages.contains("com.retroarch.ra32"));
        assertFalse(dpm.hidden.contains("com.retroarch.ra32"));

        clock.advance(60_000);
        JSONObject s = TestCore.get(core, "/session");
        assertTrue(s.getBoolean("active"));
        assertEquals(60_000, s.getJSONObject("session").getLong("remainingMs"));
        assertEquals("Pokemon Red", s.getJSONObject("session").getJSONObject("experience").getString("title"));

        clock.advance(61_000);
        cap.tick();
        assertFalse(TestCore.get(core, "/session").getBoolean("active"));
        assertEquals("the lock screen is in front at once", 1, clock.homeBrought);
        // The hard stop: RetroArch has left the screen and quits, saving its state. It stays
        // allowed and visible until it has had time to, and only then is it hidden.
        assertTrue(dpm.lockTaskPackages.contains("com.retroarch.ra32"));
        assertFalse(dpm.hidden.contains("com.retroarch.ra32"));
        clock.advance(NativeHomeCapability.GAME_STOP_MS - 1_000);
        cap.tick();
        assertFalse("not hidden before its autosave window is over", dpm.hidden.contains("com.retroarch.ra32"));
        clock.advance(6_000);
        cap.tick();
        assertFalse(dpm.lockTaskPackages.contains("com.retroarch.ra32"));
        assertTrue(dpm.hidden.contains("com.retroarch.ra32"));
        assertEquals(1, clock.homeBrought);
    }

    @Test public void homeEndingAGameSessionAlsoWaitsForTheAutosaveAndANewStartCancelsTheWait() throws Exception {
        locked();
        assertEquals(200, post("/session", game(5, 600_000)).getInt("_status"));
        assertTrue(post("/session/end", "{\"rev\":5}").getBoolean("ended"));
        assertEquals(1, clock.homeBrought);
        assertFalse(dpm.hidden.contains("com.retroarch.ra32"));
        // A newer session starts inside the window: RetroArch is wanted, and stays.
        assertEquals(200, post("/session", game(6, 600_000)).getInt("_status"));
        clock.advance(NativeHomeCapability.GAME_STOP_MS + 6_000);
        cap.tick();
        assertFalse(dpm.hidden.contains("com.retroarch.ra32"));
        assertTrue(dpm.lockTaskPackages.contains("com.retroarch.ra32"));
    }

    @Test public void aSessionThatNeverStartedItsGameHasNothingToWaitFor() throws Exception {
        locked();
        failLaunch = true;
        assertEquals(502, post("/session", game(5, 600_000)).getInt("_status"));
        assertTrue(dpm.hidden.contains("com.retroarch.ra32"));
    }

    @Test public void aVideoSessionsEndDoesNotWaitForARetroArch() throws Exception {
        locked();
        post("/session", "{\"rev\":5,\"for\":\"kid\",\"experience\":{\"kind\":\"video\",\"ref\":\"plex:42\"},\"durationMs\":60000}");
        post("/session/end", "{\"rev\":5}");
        assertTrue(dpm.hidden.contains("com.retroarch.ra32"));
    }

    @Test public void revisionsAreNewerWinsAndAStartAfterItsEndIsIgnored() throws Exception {
        locked();
        assertTrue(post("/session/end", "{\"rev\":7}").getBoolean("ok"));
        JSONObject late = post("/session", game(7, 60_000));
        assertEquals(409, late.getInt("_status"));
        assertEquals("stale_revision", late.getString("error"));
        assertTrue(launched.isEmpty());
        assertEquals(200, post("/session", game(8, 60_000)).getInt("_status"));
        assertEquals("a retry of the same start answers the same session", 200, post("/session", game(8, 60_000)).getInt("_status"));
        assertEquals(1, launched.size());
        assertFalse("an older end ends nothing", post("/session/end", "{\"rev\":6}").getBoolean("ended"));
        assertTrue(post("/session/end", "{\"rev\":8}").getBoolean("ended"));
        assertEquals(400, post("/session/end", "{}").getInt("_status"));
    }

    @Test public void aSessionSurvivesARestartWithItsTimeUsedSoFar() throws Exception {
        locked();
        post("/session", game(3, 600_000));
        clock.advance(120_000);
        cap.tick();   // persisted: two minutes used
        cap.stop();

        NativeHomeCapability next = new NativeHomeCapability();
        CoreRuntime again = TestCore.create(tmp.getRoot().listFiles()[0]);
        again.services().provide(DeviceAdminAccess.class, core.services().find(DeviceAdminAccess.class));
        again.add(next);
        again.prepare(new JSONObject());
        FakeDevice after = new FakeDevice();   // a reboot: the elapsed clock starts again
        next.useDeviceForTest(after);
        next.start();
        JSONObject s = TestCore.get(again, "/session");
        assertTrue(s.getBoolean("active"));
        assertEquals("the reboot neither extends nor loses it", 480_000, s.getJSONObject("session").getLong("remainingMs"));
        next.stop();
    }

    @Test public void aVideoSessionPlaysInTheNativePlayerAndPausesAtItsEnd() throws Exception {
        locked();
        String body = "{\"rev\":1,\"for\":\"kid\",\"experience\":{\"kind\":\"video\",\"ref\":\"plex:12345\"},\"durationMs\":60000}";
        JSONObject r = post("/session", body);
        assertEquals(200, r.getInt("_status"));
        assertEquals("plex:12345", r.getJSONObject("session").getJSONObject("experience").getString("title"));
        assertEquals(java.util.Collections.singletonList("media play plex:12345"), launched);
        assertFalse("RetroArch stays hidden", dpm.lockTaskPackages.contains("com.retroarch.ra32"));
        post("/session/end", "{\"rev\":1}");
        assertEquals(1, clock.paused);
    }

    @Test public void aGameThatIsNotOnTheTabletIsRefusedBeforeASessionStarts() throws Exception {
        locked();
        JSONObject r = post("/session", game(1, 60_000).replace("pokemon-red", "zelda"));
        assertEquals(409, r.getInt("_status"));
        assertEquals("game_not_on_device", r.getString("error"));
        assertFalse(TestCore.get(core, "/session").getBoolean("active"));
        assertEquals(400, post("/session", "{\"rev\":1}").getInt("_status"));
    }

    @Test public void theHomeIsTheLockScreenWithoutTheLockAndAfterCommitConfirm() throws Exception {
        locked();
        core.settings().set(NativeHomeCapability.LOCK, false);
        cap.apply();
        assertFalse("the lock is off", dpm.statusBarDisabled);
        assertTrue("the keyguard stays disabled while the home is HOME", dpm.keyguardDisabled);
        core.settings().set(NativeHomeCapability.LOCK, true);
        cap.apply();
        clock.advance(601_000);
        cap.tick();
        assertTrue(hold, hold.startsWith("commit-confirm"));
        assertTrue("commit-confirm brings back no swipe or PIN screen", dpm.keyguardDisabled);
    }

    @Test public void screenOffTurnsTheDisplayOffAsOwnerOnly() throws Exception {
        cap.start();
        cap.screenOff();
        assertEquals(1, screenOffs);
        owner = false;
        cap.screenOff();
        assertEquals(1, screenOffs);
    }

    @Test public void thePanelsComeFromTheListedQueriesAndShowInTheStatus() throws Exception {
        PhotoCacheTest.FakeHttp http = new PhotoCacheTest.FakeHttp();
        http.answers.put("https://home.example/api/v1/queue/query:a-photos?limit=40",
                new dev.daysidestation.dayside.core.backend.Http.Reply(200, PhotoCacheTest.answer("/api/v1/proxy/immich/assets/1/thumbnail")));
        cap.usePanelsForTest(http, new PhotoCacheTest.FakeFetch(), PhotoCache.COPY);
        core.settings().set(dev.daysidestation.dayside.core.backend.Backend.BASE_URL, "https://home.example");
        core.settings().set(NativeHomeCapability.PANELS, "a-photos,b-photos");
        cap.start();
        cap.refreshPanels();
        org.json.JSONArray panels = TestCore.get(core, "/home").getJSONArray("panels");
        assertEquals(2, panels.length());
        assertEquals("a-photos", panels.getJSONObject(0).getString("query"));
        assertEquals(1, panels.getJSONObject(0).getInt("photos"));
        assertEquals("b-photos", panels.getJSONObject(1).getString("query"));
        assertEquals(0, panels.getJSONObject(1).getInt("photos"));
        assertFalse(panels.getJSONObject(1).isNull("error"));
        try {
            core.settings().set(NativeHomeCapability.PANELS, "a-photos,../b");
            fail("a name that is not a saved query's is refused");
        } catch (RuntimeException expected) { }
    }

    @Test public void aFailedPanelRefreshIsTriedAgainWithinAMinuteAndPastAProxysCachedError() throws Exception {
        PhotoCacheTest.FakeHttp http = new PhotoCacheTest.FakeHttp();
        http.down = true;   // home restarting: every request fails
        FakeDevice clock = new FakeDevice();
        cap.usePanelsForTest(http, new PhotoCacheTest.FakeFetch(), PhotoCache.COPY);
        cap.useDeviceForTest(clock);
        core.settings().set(dev.daysidestation.dayside.core.backend.Backend.BASE_URL, "https://home.example");
        core.settings().set(NativeHomeCapability.PANELS, "a-photos");
        cap.start();
        cap.refreshPanels();
        JSONObject p = TestCore.get(core, "/home").getJSONArray("panels").getJSONObject(0);
        assertEquals(1, p.getInt("failures"));
        assertEquals(0, p.getInt("photos"));
        int asked = http.asked.size();
        cap.refreshPanels();
        assertEquals("not again at once", asked, http.asked.size());

        // Home is back; a retry asks with its own parameter, which no proxy has an answer for.
        http.down = false;
        http.answers.put("https://home.example/api/v1/queue/query:a-photos?limit=40&retry=1",
                new dev.daysidestation.dayside.core.backend.Http.Reply(200, PhotoCacheTest.answer("/api/v1/proxy/immich/assets/1/thumbnail")));
        clock.advance(61_000);
        cap.refreshPanels();
        p = TestCore.get(core, "/home").getJSONArray("panels").getJSONObject(0);
        assertEquals(1, p.getInt("photos"));
        assertEquals(0, p.getInt("failures"));
        assertTrue(p.isNull("error"));
    }

    @Test public void aFreshProcessWithTheLockOnBringsTheHomeForwardOnce() throws Exception {
        clock = new FakeDevice();
        host = new FakeHost();
        clock.processAge = 3_000;      // an update just replaced the app
        host.resumed = false;          // the launcher is in front
        locked();
        assertEquals(1, clock.homeBrought);
        cap.apply();
        assertEquals("once per process start", 1, clock.homeBrought);
    }

    @Test public void anOldProcessOrAResumedHomeIsLeftAlone() throws Exception {
        clock = new FakeDevice();
        host = new FakeHost();
        host.resumed = false;          // a cast in front during a payload swap
        locked();
        assertEquals(0, clock.homeBrought);
    }

    @Test public void aFreshProcessWhoseHomeIsAlreadyInFrontStartsNothing() throws Exception {
        clock = new FakeDevice();
        host = new FakeHost();
        clock.processAge = 3_000;
        locked();
        assertEquals(0, clock.homeBrought);
    }

    // ── the parent code ──────────────────────────────────────────────────────

    /** RFC 6238's SHA-1 test key, in base32: a test secret, never a household's. */
    private static final String TEST_SECRET = "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ";
    private static final byte[] TEST_KEY = "12345678901234567890".getBytes(java.nio.charset.StandardCharsets.US_ASCII);

    @Test public void theParentCodeOpensWithTheRightCodeAndTheSecretIsNeverShown() throws Exception {
        locked();
        JSONObject p = TestCore.get(core, "/home").getJSONObject("parentUnlock");
        assertFalse(p.getBoolean("configured"));
        assertEquals("not_set_up", cap.parentForTest().tryCode("123456"));
        core.settings().set(NativeHomeCapability.PARENT_TOTP, TEST_SECRET);
        assertTrue(TestCore.get(core, "/home").getJSONObject("parentUnlock").getBoolean("configured"));
        assertFalse("never the secret", TestCore.get(core, "/home").toString().contains(TEST_SECRET));
        assertFalse(TestCore.get(core, "/settings").toString().contains(TEST_SECRET));
        String right = Totp.code(TEST_KEY, Totp.step(clock.now));
        String wrong = right.equals("000000") ? "000001" : "000000";
        assertEquals("wrong", cap.parentForTest().tryCode(wrong));
        assertEquals("open", cap.parentForTest().tryCode(right));
        assertEquals("used once", "wrong", cap.parentForTest().tryCode(right));
        cap.parentForTest().tryCode(wrong);
        cap.parentForTest().tryCode(wrong);
        assertTrue(TestCore.get(core, "/home").getJSONObject("parentUnlock").getLong("lockedOutUntil") > clock.now);
        assertEquals("locked", cap.parentForTest().tryCode(Totp.code(TEST_KEY, Totp.step(clock.now) + 1)));
    }

    @Test public void aParentOpensAChildsSpaceThatHomeSeesAsAnyOtherSession() throws Exception {
        locked();
        household();
        assertNull(cap.parentForTest().openSpace("kid-a"));
        JSONObject s = TestCore.get(core, "/session");
        assertTrue(s.getBoolean("active"));
        JSONObject session = s.getJSONObject("session");
        assertEquals("kid-a", session.getString("for"));
        assertEquals("space", session.getJSONObject("experience").getString("kind"));
        assertEquals("parent on device", session.getString("reason"));
        assertEquals("home.kidMinutes, 15 by default", 15 * 60_000L, session.getLong("durationMs"));
        assertTrue("a device rev is from the wall clock", session.getLong("rev") >= clock.now);
        assertTrue("nothing is launched: the space is the home", launched.isEmpty());
        assertEquals("Kid A", cap.kidForTest().name());
        assertTrue("the parent is present until the hand-over", cap.kidForTest().parentHere());
        // Home's next start, newer, still wins.
        JSONObject r = post("/session", game(session.getLong("rev") + 1, 60_000));
        assertEquals(200, r.getInt("_status"));
        assertNull("not a space any more", cap.kidForTest().id());
        assertNotNull("never a space for an adult", cap.parentForTest().openSpace("parent-a"));
        core.settings().set(NativeHomeCapability.KID_MINUTES, 25);
        assertNull(cap.parentForTest().openSpace("kid-a"));
        assertEquals(25 * 60_000L, TestCore.get(core, "/session").getJSONObject("session").getLong("durationMs"));
    }

    @Test public void theParentSetsTheTimeThenHandsOverAndOnlyTheCodeBringsThemBack() throws Exception {
        locked();
        household();
        assertNull(cap.parentForTest().openSpace("kid-a"));
        KidSpace.Kid kid = cap.kidForTest();
        assertEquals(5, kid.stepMinutes());
        assertNull(kid.adjust(5));
        assertEquals(20 * 60_000L, TestCore.get(core, "/session").getJSONObject("session").getLong("durationMs"));
        assertNull(kid.adjust(-60));
        assertEquals("never under what is used plus a minute", 60_000L, TestCore.get(core, "/session").getJSONObject("session").getLong("durationMs"));
        assertNull(kid.adjust(14));
        kid.handOver();
        assertFalse(kid.parentHere());
        assertNotNull("the child cannot change the time", kid.adjust(5));
        assertNotNull("nor play a game as if the parent were here", kid.playGame("pokemon-red", "Pokemon Red", "parent"));
        assertTrue(events.toString(), events.stream().anyMatch(e -> e.startsWith("home.space.handed_over")));
        kid.parentBack();
        assertNull(kid.adjust(5));
        assertEquals(20 * 60_000L, TestCore.get(core, "/session").getJSONObject("session").getLong("durationMs"));
        // A game with the parent present: RetroArch joins the lock for the space's life.
        assertNull(kid.playGame("pokemon-red", "Pokemon Red", "parent"));
        assertEquals(java.util.Collections.singletonList("session-game g-gb-pokemon-red"), launched);
        assertTrue(dpm.lockTaskPackages.contains("com.retroarch.ra32"));
        assertNotNull("a game not on the tablet", kid.playGame("not-here", "Not here", "code"));
        kid.endAndLock();
        assertFalse(TestCore.get(core, "/session").getBoolean("active"));
        assertTrue("RetroArch gets its autosave window", dpm.lockTaskPackages.contains("com.retroarch.ra32"));
        clock.advance(NativeHomeCapability.GAME_STOP_MS + 1_000);
        cap.tick();
        assertFalse("RetroArch leaves with the space", dpm.lockTaskPackages.contains("com.retroarch.ra32"));
        assertNull(kid.id());
    }

    @Test public void homeSaysWhetherItIsLockedOpenForAnAdultOrAChildsSession() throws Exception {
        locked();
        household();
        JSONObject home = TestCore.get(core, "/home");
        assertEquals("locked", home.getString("state"));
        assertTrue(home.isNull("open"));
        assertTrue(home.isNull("session"));
        assertTrue(home.getJSONObject("lock").getBoolean("applied"));
        cap.parentForTest().openFor("parent-a");
        home = TestCore.get(core, "/home");
        assertEquals("open", home.getString("state"));
        assertEquals("parent-a", home.getJSONObject("open").getString("for"));
        assertEquals("Parent A", home.getJSONObject("open").getString("name"));
        assertNull(cap.parentForTest().openSpace("kid-a"));
        home = TestCore.get(core, "/home");
        assertEquals("switching to a child ends the adult's open state", "session", home.getString("state"));
        JSONObject s = home.getJSONObject("session");
        assertEquals("Kid A", s.getString("name"));
        assertEquals("space", s.getString("kind"));
        assertEquals(15 * 60_000L, s.getLong("remainingMs"));
        assertTrue("the parent is still with them", s.getBoolean("parentHere"));
    }

    @Test public void anOperatorLocksAnOpenTabletAndCannotUnlockIt() throws Exception {
        locked();
        household();
        cap.parentForTest().openFor("parent-a");
        JSONObject r = post("/home/lock", "{}");
        assertEquals(200, r.getInt("_status"));
        assertEquals("open", r.getString("was"));
        assertEquals("locked", TestCore.get(core, "/home").getString("state"));
        assertTrue(events.toString(), events.stream().anyMatch(e -> e.startsWith("home.parent.relocked") && e.contains("remote")));
        assertEquals("already locked", "locked", post("/home/lock", "{}").getString("was"));
        assertFalse("there is no remote unlock", core.router().routes().contains("POST /home/unlock"));
    }

    @Test public void theScreenshotIsTheAppsScreenInFrontOrSaysWhatIsInstead() throws Exception {
        locked();
        dev.daysidestation.dayside.core.spi.WindowCapture w = core.services().find(dev.daysidestation.dayside.core.spi.WindowCapture.class);
        assertNotNull(w);
        clock.frontActivity = "dev.daysidestation.dayside.cap.nativehome.shell.HomeActivity";
        assertNull(w.notCapturable());
        assertArrayEquals(new byte[] { 1, 2, 3 }, w.capturePng());
        assertEquals("dev.daysidestation.dayside.cap.nativehome.shell.HomeActivity",
                TestCore.get(core, "/home").getJSONObject("front").getString("activity"));
        clock.frontActivity = "";
        assertEquals("not_in_front", w.notCapturable());
        assertEquals(200, post("/session", game(clock.now, 60_000)).getInt("_status"));
        assertEquals("a game is in front", "game_in_front", w.notCapturable());
        assertEquals("game_in_front", TestCore.get(core, "/home").getJSONObject("front").getString("notOurs"));
    }

    @Test public void theDeviceOwnerSetsTheScreenTimeoutFromTheSetting() throws Exception {
        locked();
        assertEquals("home.screenOffSec, 120 s by default", 120_000, dpm.screenOffTimeoutMs);
        core.settings().set(NativeHomeCapability.SCREEN_OFF, 300);
        assertEquals(300_000, dpm.screenOffTimeoutMs);
    }

    @Test public void aResumeWithAnotherAppInFrontBringsTheHomeForward() throws Exception {
        host = new FakeHost();
        host.resumed = false;
        locked();
        assertEquals(0, clock.homeBrought);
        holder().resumeOwnerPolicy();
        assertEquals(1, clock.homeBrought);
    }

    @Test public void aTapOnAPersonsPanelOpensTheirPageAndAViewOnlyPanelDoesNothing() throws Exception {
        locked();
        core.settings().set(dev.daysidestation.dayside.core.backend.Backend.BASE_URL, "https://home.example");
        final List<String> opened = new ArrayList<>();
        core.services().provide(dev.daysidestation.dayside.core.spi.PageOpener.class, url -> { opened.add(url); return "pending"; });
        core.settings().set(NativeHomeCapability.PANELS, "kid-a=kid-a-photos,kid-b-photos");
        cap.openPersonPage("kid-a");
        assertEquals(java.util.Collections.singletonList("https://home.example/tablet/kid/kid-a"), opened);
        assertEquals(1, clock.pageWindows);
        org.json.JSONArray panels = TestCore.get(core, "/home").getJSONArray("panels");
        assertEquals("kid-a", panels.getJSONObject(0).getString("person"));
        assertTrue(panels.getJSONObject(1).isNull("person"));
    }

    // ── who's there: an adult opens the tablet, a child gets a session ──────

    private final List<String> events = new ArrayList<>();

    /** A household of a parent (born 1985) and a child (born 2017), as the roster keeps it. */
    private void household() throws Exception {
        java.io.File dir = new java.io.File(core.shell().payloadDir(), "state/parent-roster");
        assertTrue(dir.isDirectory() || dir.mkdirs());
        java.nio.file.Files.write(new java.io.File(dir, "roster.json").toPath(), new JSONObject().put("v", Roster.VERSION).put("atMs", 1L)
                .put("users", new org.json.JSONArray()
                        .put(new JSONObject().put("id", "parent-a").put("name", "Parent A").put("label", "").put("birthyear", 1985))
                        .put(new JSONObject().put("id", "kid-a").put("name", "Kid A").put("label", "").put("birthyear", 2017)))
                .toString().getBytes(java.nio.charset.StandardCharsets.UTF_8));
        cap.useTelemetryForTest((name, kv) -> events.add(name + " " + java.util.Arrays.toString(kv)));
    }

    @Test public void theCodesDigitsNeverReachTelemetry() throws Exception {
        locked();
        household();
        core.settings().set(NativeHomeCapability.PARENT_TOTP, TEST_SECRET);
        String right = Totp.code(TEST_KEY, Totp.step(clock.now));
        String wrong = right.equals("000000") ? "999999" : "000000";
        CodePad pad = new CodePad(Totp.DIGITS);
        String typed = null;
        for (char c : wrong.toCharArray()) typed = pad.press(String.valueOf(c));
        assertEquals("wrong", cap.parentForTest().tryCode(typed));
        for (char c : right.toCharArray()) typed = pad.press(String.valueOf(c));
        assertEquals("open", cap.parentForTest().tryCode(typed));
        for (String e : events) {
            assertFalse(e, e.contains(right));
            assertFalse(e, e.contains(wrong));
            assertFalse("an event name is a name, not a log line: " + e, e.substring(0, e.indexOf(' ')).isEmpty() || e.startsWith("home.parent.parent"));
        }
        assertTrue(events.toString(), events.contains("home.parent.unlock_failed [failures, 1]"));
        assertTrue(events.toString(), events.contains("home.parent.unlock_ok []"));
    }

    @Test public void anAdultOpensTheTabletUntilTheyLockIt() throws Exception {
        locked();
        household();
        assertNotNull("a child cannot be opened for", cap.parentForTest().openFor("kid-a"));
        assertNotNull(cap.parentForTest().openFor("someone-else"));
        assertNull(cap.parentForTest().openFor("parent-a"));
        assertEquals("parent-a", cap.openForId());
        assertEquals(1, clock.phoneHomes);
        assertTrue(events.contains("home.parent.unlocked [for, parent-a]"));
        assertTrue("the lock stays applied", host.lockTask);
        assertFalse("no session for an adult", TestCore.get(core, "/session").getBoolean("active"));
        assertEquals("the Lock control on every screen", "Lock", clock.lockLabel);
        assertFalse("the screen may sleep", host.keepOn);
        // No idle timer: an hour awake and untouched stays open.
        clock.advance(3_600_000);
        cap.tick();
        assertEquals("parent-a", cap.openForId());
        int before = clock.homeBrought;
        clock.lockTap.run();
        assertNull(cap.openForId());
        assertTrue(events.contains("home.parent.relocked [reason, button, for, parent-a]"));
        assertEquals(before + 1, clock.homeBrought);
        assertNull("no Lock control once locked", clock.lockLabel);
        assertTrue(host.keepOn);
    }

    @Test public void asleepPastTheGraceLocksAndWokenWithinItStaysOpen() throws Exception {
        locked();
        household();
        cap.parentForTest().openFor("parent-a");
        // Asleep 80 s, woken: still open.
        clock.screen.accept(false);
        clock.advance(80_000);
        cap.tick();
        clock.screen.accept(true);
        assertEquals("parent-a", cap.openForId());
        // Asleep again: the grace starts over. Woken after 95 s with no tick in between
        // (deep sleep): the wake itself locks.
        clock.screen.accept(false);
        clock.advance(95_000);
        clock.screen.accept(true);
        assertNull(cap.openForId());
        assertTrue(events.contains("home.parent.relocked [reason, sleep, for, parent-a]"));
        // And by the timer, while still asleep.
        cap.parentForTest().openFor("parent-a");
        clock.screen.accept(false);
        clock.advance(91_000);
        cap.tick();
        assertNull(cap.openForId());
    }

    @Test public void aParentSwitchesToAChildWhoCannotSwitchAndCanEndButNotExtend() throws Exception {
        locked();
        household();
        cap.parentForTest().openFor("parent-a");
        assertTrue(cap.maySwitch());
        assertNotNull("never a space for an adult", cap.parentForTest().openSpace("parent-a"));
        assertEquals("parent-a", cap.openForId());
        assertNull(cap.parentForTest().openSpace("kid-a"));
        assertNull("the parent's state ends", cap.openForId());
        assertTrue(events.contains("home.parent.switched [from, parent-a, to, kid-a]"));
        assertEquals("kid-a", TestCore.get(core, "/session").getJSONObject("session").getString("for"));
        // The child: no switch without the code, no more time, but an end.
        assertFalse(cap.maySwitch());
        assertFalse(new JSONObject(cap.deviceRequest("{\"op\":\"more\",\"minutes\":15}")).getBoolean("ok"));
        assertEquals("End and lock", clock.lockLabel);
        assertTrue("a child's session keeps the screen rule of the locked home", host.keepOn);
        int before = clock.homeBrought;
        clock.lockTap.run();
        assertFalse(TestCore.get(core, "/session").getBoolean("active"));
        assertEquals(before + 1, clock.homeBrought);
        boolean byKid = false;
        for (String e : events) byKid |= e.startsWith("home.session.ended") && e.contains("by, kid");
        assertTrue(events.toString(), byKid);
        assertNull(clock.lockLabel);
    }

    @Test public void thePhoneAppsScreensAreSentHomeUnlessTheTabletIsOpenForAnAdult() throws Exception {
        locked();
        household();
        int before = clock.homeBrought;
        clock.front.accept("dev.daysidestation.dayside.cap.widgets.shell.PhoneHomeActivity");
        assertEquals(before + 1, clock.homeBrought);
        clock.front.accept(NativeHomeCapability.KIOSK_ACTIVITY);
        assertEquals("a child's page is allowed", before + 1, clock.homeBrought);
        cap.parentForTest().openFor("parent-a");
        before = clock.homeBrought;
        clock.front.accept("dev.daysidestation.dayside.cap.notifications.shell.PrivacyActivity");
        assertEquals(before, clock.homeBrought);
    }

    @Test public void thisDevicesPortEndsAndExtendsTheSessionOnlyForAnAdult() throws Exception {
        locked();
        household();
        assertNull(cap.parentForTest().openSpace("kid-a"));
        JSONObject got = new JSONObject(cap.deviceRequest("{\"op\":\"get\"}"));
        assertFalse(got.getBoolean("open"));
        assertEquals("kid-a", got.getJSONObject("session").getString("for"));
        assertEquals("Kid A", got.getJSONObject("session").getString("name"));
        assertFalse("locked: refused", new JSONObject(cap.deviceRequest("{\"op\":\"more\",\"minutes\":15}")).getBoolean("ok"));
        assertFalse(new JSONObject(cap.deviceRequest("{\"op\":\"end\"}")).getBoolean("ok"));
        assertFalse(new JSONObject(cap.deviceRequest("{\"op\":\"join\",\"ssid\":\"x\",\"password\":\"y\"}")).getBoolean("ok"));

        cap.parentForTest().openFor("parent-a");
        assertTrue(new JSONObject(cap.deviceRequest("{\"op\":\"more\",\"minutes\":15}")).getBoolean("ok"));
        assertEquals(30 * 60_000L, TestCore.get(core, "/session").getJSONObject("session").getLong("durationMs"));
        assertTrue(new JSONObject(cap.deviceRequest("{\"op\":\"end\"}")).getBoolean("ok"));
        assertFalse(TestCore.get(core, "/session").getBoolean("active"));
        for (String e : events) assertFalse("never a password", e.contains("\"y\""));
    }
}
