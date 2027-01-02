package dev.daysidestation.dayside.cap.nativehome;

import android.content.Context;
import android.content.Intent;

import dev.daysidestation.dayside.api.HomeHost;
import dev.daysidestation.dayside.core.Capability;
import dev.daysidestation.dayside.core.CoreContext;
import dev.daysidestation.dayside.core.MainThread;
import dev.daysidestation.dayside.core.WindowShot;
import dev.daysidestation.dayside.core.Replies;
import dev.daysidestation.dayside.core.Requests;
import dev.daysidestation.dayside.core.Router;
import dev.daysidestation.dayside.core.SettingsRegistry;
import dev.daysidestation.dayside.core.SettingsRegistry.Type;
import dev.daysidestation.dayside.core.backend.Backend;
import dev.daysidestation.dayside.core.backend.BackendHttp;
import dev.daysidestation.dayside.core.backend.Http;
import dev.daysidestation.dayside.core.owner.AndroidDevicePolicy;
import dev.daysidestation.dayside.core.owner.DevicePolicy;
import dev.daysidestation.dayside.core.owner.OwnerPolicy;
import dev.daysidestation.dayside.core.spi.ActionList;
import dev.daysidestation.dayside.core.spi.PageOpener;
import dev.daysidestation.dayside.core.spi.DeviceAdminAccess;
import dev.daysidestation.dayside.core.spi.FrontSurface;
import dev.daysidestation.dayside.core.spi.LinkHandler;
import dev.daysidestation.dayside.core.spi.OwnerPolicyControl;
import dev.daysidestation.dayside.core.spi.OwnerPolicyHolder;
import dev.daysidestation.dayside.core.spi.WindowCapture;

import org.json.JSONObject;

import java.io.File;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.util.Arrays;
import java.util.Collections;
import java.util.List;
import java.util.Set;
import java.util.Timer;
import java.util.TimerTask;
import java.util.TreeSet;

/**
 * The native home's payload half: the locked home the shell's HomeActivity shows, HOME
 * itself, the lock, and the sessions home starts.
 *
 * <b>HOME.</b> As device owner with no owner hold it enables the HOME alias and makes it
 * the persistent preferred HOME. It never hides or disables another launcher or Settings.
 * It is also the lock screen: whenever it claims HOME it disables the keyguard
 * (setKeyguardDisabled), and nothing here enables it again, not a release and not
 * commit-confirm, so a wake lands on the home with no swipe or PIN screen. The screen's
 * Screen off control turns the display off (lockNow).
 *
 * <b>The lock</b> (home.lock): lock task rooted in the home, with this app the only
 * lock-task package; the status bar and the keyguard disabled; the user restrictions
 * no_safe_boot and no_add_user. Nothing else: debugging and installs from unknown sources
 * stay as they are. RetroArch is hidden while no game session runs.
 *
 * <b>Commit-confirm.</b> A lock that home has not confirmed (POST /home/confirm) since it
 * was first applied releases itself after home.confirmWindowSec, through the same release
 * as POST /device-owner/release, so a lock that leaves home unable to reach the tablet
 * undoes itself. The confirmation is stored; a later start of the same lock needs none.
 *
 * <b>Photo panels</b> (home.panels): a row of small panels under the date, one per saved
 * query, from a disk cache refreshed every few hours (PhotoCache, PanelPlan, HomeScreen).
 *
 * <b>Sessions</b> (GET /session, POST /session, POST /session/end; {@link SessionBook}): a
 * game starts through the Games tab's own start (RetroArch, which joins the lock-task list
 * and is shown for the session's life), a video in the native player. At the end the home
 * comes to the front, RetroArch leaves the list and is hidden again.
 *
 * It is an {@link OwnerPolicyHolder}: a release clears the HOME preference, disables the
 * alias, leaves lock task, gives the status bar and restrictions back and shows RetroArch,
 * and leaves the keyguard disabled; a resume applies them again.
 */
public final class NativeHomeCapability implements Capability {
    static final String CLAIM = "home.claim";
    static final String STATUS_LINE = "home.statusLine";
    static final String LOCK = "home.lock";
    static final String CONFIRM_WINDOW = "home.confirmWindowSec";
    static final String PANELS = "home.panels";
    /** The device's edge, held in its natural orientation, that has the USB-C port: the padlock sits there. */
    static final String KEY_EDGE = "home.keyEdge";
    /**
     * The parent code's secret: base32 TOTP (SHA-1, 30 s, 6 digits), the one 1Password holds.
     * Private: the device file names a {placeholder} from the private tokens file
     * ({tablet_totp_secret}); it is never in the repo and never returned.
     */
    static final String PARENT_TOTP = "home.parentTotp";
    static final String PARENT_REASON = "parent on device";

    /** The only user restrictions the tablet's lock sets. Never no_debugging_features. */
    static final List<String> RESTRICTIONS = Collections.unmodifiableList(Arrays.asList("no_safe_boot", "no_add_user"));
    /** The RetroArch builds a game may start in (RetroArchGame.PACKAGES). */
    static final List<String> RETROARCH = Collections.unmodifiableList(Arrays.asList("com.retroarch.ra32", "com.retroarch.aarch64"));
    /** What the lock applies, by version: a lock that changes what it applies needs a new confirmation. */
    static final String LOCK_FINGERPRINT = "lock-v1:locktask,statusbar,keyguard,no_safe_boot,no_add_user,hide-retroarch";
    static final long TICK_MS = 5_000L;
    /**
     * The hard stop's autosave window. When a game session ends the lock screen comes to the
     * front at once, which takes the screen from RetroArch; the game was started to quit when
     * it leaves the screen (QUITFOCUS), and quitting writes its auto-save state. RetroArch
     * stays allowed and visible this long so that quit is not cut short by hiding it (which
     * ends the process), then it is hidden as between sessions. Checked on the tick, so it is
     * over within TICK_MS after this.
     */
    static final long GAME_STOP_MS = 8_000L;
    static final long PERSIST_EVERY_MS = 60_000L;

    /** Android, behind a port for the JVM tests. */
    interface Device {
        long elapsed();
        long now();
        /** Start the home Activity in front of whatever is. */
        void bringHomeToFront();
        /** Pause whatever this app plays (the native player at a video session's end). */
        void pauseMedia();
        /** Whether the network in use is Wi-Fi (or Ethernet). */
        default boolean onWifi() { return true; }
        /** How long ago this process started, in ms (a new install or a boot starts one). */
        default long processAgeMs() { return Long.MAX_VALUE; }
        /** Start this app's page window (webview-host's KioskActivity) in front. */
        default void openPageWindow() { }
        /** Start the phone app's own home (widgets' PhoneHomeActivity). False when this build has none. */
        default boolean openPhoneHome() { return false; }
        /** Be told when the screen turns off (false) and on (true). */
        default void watchScreen(java.util.function.Consumer<Boolean> listener) { }
        default void unwatchScreen(java.util.function.Consumer<Boolean> listener) { }
        /** The Lock control on the app's other screens: what it says and does, or null for none. */
        default void lockControl(String label, String confirm, Runnable tap) { }
        /** Be told the class name of each of this app's Activities as it comes to the front. */
        default void watchFront(java.util.function.Consumer<String> listener) { }
        default void unwatchFront(java.util.function.Consumer<String> listener) { }
        /** The full class name of this app's Activity in front, or "" when none of its screens is. */
        default String frontActivity() { return ""; }
        /** This app's Activity in front, drawn as PNG. Throws when none is in front or it cannot be drawn. */
        default byte[] captureFront() throws Exception { throw new IllegalStateException("no screen of this app is in front"); }
    }

    /**
     * The phone app's screens: only an adult the parent code let in may have them in front of a
     * locked tablet. Any of them coming to the front otherwise sends the tablet home.
     */
    static final java.util.Set<String> ADULT_ONLY = java.util.Collections.unmodifiableSet(new java.util.HashSet<>(java.util.Arrays.asList(
            "dev.daysidestation.dayside.cap.widgets.shell.PhoneHomeActivity",
            "dev.daysidestation.dayside.cap.widgets.shell.FleetMemberActivity",
            "dev.daysidestation.dayside.cap.widgets.shell.FreematicsActivity",
            "dev.daysidestation.dayside.cap.widgets.shell.ButtonWidgetConfigActivity",
            "dev.daysidestation.dayside.cap.notifications.shell.PrivacyActivity",
            "dev.daysidestation.dayside.cap.mediaservice.shell.BrowseActivity",
            "dev.daysidestation.dayside.cap.mediaservice.shell.DownloadsActivity")));
    static final String KIOSK_ACTIVITY = "dev.daysidestation.dayside.cap.webviewhost.shell.KioskActivity";
    /** The port the phone app's This device page asks about the tablet: its session and Wi-Fi. */
    static final String DEVICE_PORT = "home-device";
    /** Asleep longer than this while open for an adult, the tablet locks again. */
    static final String PARENT_SLEEP_GRACE = "home.parentSleepGraceSec";
    /** The system's screen-off timeout the device owner sets, in seconds. */
    static final String SCREEN_OFF = "home.screenOffSec";
    /** A child's space: the time it opens with, and the step a parent adds or takes away (minutes). */
    static final String KID_MINUTES = "home.kidMinutes";
    static final String KID_STEP = "home.kidStepMinutes";
    /** The content ids a child's Music and Stories shelves browse ("" for none). */
    static final String KID_MUSIC = "home.kidMusic";
    static final String KID_STORIES = "home.kidStories";
    /** The household's approvals request type for game time on the tablet (state-gates/approvals.yml). */
    static final String GAMES_APPROVAL_TYPE = "tablet.games";

    /** A person's page on the site: their school work and a chess game. */
    static final String PERSON_PAGE = "/tablet/kid/";

    /** A lock first applied this soon after the process started brings the home forward. */
    static final long FRESH_PROCESS_MS = 120_000;
    /** Once per payload instance: the lock has been put in front after a process start. */
    private boolean broughtAfterStart;
    private volatile boolean lastWifi = true;

    private CoreContext core;
    private volatile HomePolicy policy;
    private volatile DevicePolicy devicePolicy;
    private volatile OwnerPolicy owner;
    private volatile Device device;
    /** This app's package. The JVM tests have no context, and so this name. */
    private String ownPackage = "test.package";
    private volatile boolean running;
    /** What claiming HOME last met, or null. */
    private volatile String error;
    private volatile boolean claimed;
    /** The lock's policy is applied (lock task allowed, status bar and keyguard off, restrictions). */
    private volatile boolean lockApplied;
    private volatile String lockError;
    private volatile List<String> panelQueries = Collections.emptyList();
    /** Per panel: whose it is (a user id), or "" for a view-only panel. */
    private volatile List<String> panelPeople = Collections.emptyList();
    private volatile PanelPlan.Order[] orders = new PanelPlan.Order[0];
    private volatile PhotoCache cache;
    private Http http;
    private PhotoCache.Fetch fetch;
    private PhotoCache.Shrink shrink = PhotoCache.COPY;
    private java.util.function.IntSupplier panelPx = () -> 400;
    private Backend backend;
    /** Per query: the last refresh's outcome and when it was tried. */
    private final java.util.Map<String, String> panelErrors = new java.util.concurrent.ConcurrentHashMap<>();
    private final java.util.Map<String, Long> panelTriedAt = new java.util.concurrent.ConcurrentHashMap<>();
    private final java.util.Map<String, Integer> panelFailures = new java.util.concurrent.ConcurrentHashMap<>();
    private java.util.concurrent.ScheduledExecutorService panelJobs;
    private final ParentActions parentActions = new ParentActions();
    private final KidActions kidActions = new KidActions();
    /** The adult the tablet is open for (a user id), or null while it is locked to them. */
    private volatile String openFor;
    /** When the screen went off while open for an adult (elapsed ms, deep sleep included), or 0. */
    private volatile long sleptAt;
    /** The Lock control's last mode ("", "parent", "kid:<rev>"), so it is set once per change. */
    private String lockMode = "";
    private final java.util.function.Consumer<Boolean> onScreen = this::screenChanged;
    /** When a child's page was opened (elapsed ms), until the page window leaves the front; 0 otherwise. */
    private volatile long kidPageSince;
    private volatile String kidPageFor = "";
    private final java.util.function.Consumer<String> onFront = this::frontChanged;
    private final dev.daysidestation.dayside.api.PayloadPort devicePort = dev.daysidestation.dayside.api.PayloadPort.named(DEVICE_PORT);
    private dev.daysidestation.dayside.api.PayloadPort.Handler devicePortHandler;
    private final HomeScreen screen = new HomeScreen(this::statusLine, this::screenOff, new HomeScreen.Panels() {
        @Override public int count() { return panelQueries.size(); }
        @Override public String next(int panel) {
            List<String> q = panelQueries;
            PanelPlan.Order[] o = orders;
            PhotoCache c = cache;
            if (c == null || panel < 0 || panel >= q.size() || panel >= o.length) return null;
            return o[panel].next(c.photos(q.get(panel)));
        }
        @Override public boolean opens(int panel) {
            List<String> p = panelPeople;
            return panel >= 0 && panel < p.size() && !p.get(panel).isEmpty();
        }
        @Override public void open(int panel) {
            List<String> p = panelPeople;
            if (panel >= 0 && panel < p.size() && !p.get(panel).isEmpty()) openPersonPage(p.get(panel));
        }
    }, () -> String.valueOf(core.settings().get(NativeHomeCapability.KEY_EDGE)), parentActions, new HomeScreen.Opened() {
        @Override public String forWhom() { String id = openFor; return id == null ? null : shownName(id); }
        @Override public void lock() { relock("button"); }
        @Override public void openPhone() { if (!device.openPhoneHome()) note("this build has no phone home to open"); }
        @Override public String kid() {
            if (openFor != null) return null;
            SessionBook.Session s;
            synchronized (NativeHomeCapability.this) { s = book.active(); }
            return s == null ? null : shownName(s.forWhom);
        }
        @Override public boolean visitingAndroid() { return androidVisitActive(); }
        @Override public void returnToDayside() { endAndroidVisit(); }
        @Override public void endKid() { endByKid(); }
    }, kidActions);
    private volatile HomeHost host;
    private SessionBook book = new SessionBook();
    private long lastPersistAt;
    private File stateDir;
    private volatile UnlockEvidence unlockEvidence;
    private Timer timer;

    void usePolicyForTest(HomePolicy p) { policy = p; }
    void useDevicePolicyForTest(DevicePolicy d) { devicePolicy = d; }
    void useDeviceForTest(Device d) { device = d; }
    void useHostForTest(HomeHost h) { host = h; }
    ParentMenu.Actions parentForTest() { return parentActions; }
    KidSpace.Kid kidForTest() { return kidActions; }
    void usePanelsForTest(Http h, PhotoCache.Fetch f, PhotoCache.Shrink s) { http = h; fetch = f; shrink = s; }

    @Override public String name() { return "native-home"; }

    @Override public void register(CoreContext core) {
        this.core = core;
        SettingsRegistry s = core.settings();
        s.declare(CLAIM, Type.BOOLEAN, true);
        s.declare(STATUS_LINE, Type.STRING, "");
        s.declare(LOCK, Type.BOOLEAN, false);
        s.declare(CONFIRM_WINDOW, Type.INTEGER, 600, SettingsRegistry.range(60, 3600));
        s.declare(PANELS, Type.STRING, "", PanelPlan::problem);
        s.declare(KEY_EDGE, Type.STRING, "bottom", Padlock::problem);
        s.declarePrivate(PARENT_TOTP, Totp::problem);
        s.declare(PARENT_SLEEP_GRACE, Type.INTEGER, 90, SettingsRegistry.range(0, 3600));
        s.declare(SCREEN_OFF, Type.INTEGER, 120, SettingsRegistry.range(15, 86_400));
        s.declare(KID_MINUTES, Type.INTEGER, 15, SettingsRegistry.range(1, 240));
        s.declare(KID_STEP, Type.INTEGER, 5, SettingsRegistry.range(1, 60));
        s.declare(KID_MUSIC, Type.STRING, "", NativeHomeCapability::contentIdProblem);
        s.declare(KID_STORIES, Type.STRING, "", NativeHomeCapability::contentIdProblem);
        backend = Backend.from(core);
        s.onChange(key -> {
            if (STATUS_LINE.equals(key)) MainThread.post(screen::refresh);
            if (KEY_EDGE.equals(key)) MainThread.post(screen::keyEdgeChanged);
            if (PANELS.equals(key) && running) {
                usePanels();
                MainThread.post(screen::panelsChanged);
                kickPanels();
            }
            if ((CLAIM.equals(key) || LOCK.equals(key) || SCREEN_OFF.equals(key)) && running) apply();
        });
        core.services().provide(OwnerPolicyHolder.class, holder);
        core.services().provide(FrontSurface.class, front);
        core.services().provide(WindowCapture.class, capture);
        Router r = core.router();
        r.route("GET", "/home/key-evidence", req -> {
            UnlockEvidence evidence = unlockEvidence;
            return evidence == null ? Router.Response.error(503, "not_ready", "message", null)
                    : evidence.review(req);
        });
        r.route("GET", "/home", req -> Router.Response.json(200, status()));
        r.route("POST", "/home/lock", req -> Router.Response.json(200, lockByOperator()));
        r.route("POST", "/home/confirm", req -> Router.Response.json(200, confirm()));
        r.route("GET", "/session", req -> Router.Response.json(200, sessionStatus()));
        r.route("POST", "/session", req -> startSession(Requests.body(req)));
        r.route("POST", "/session/end", req -> endSession(Requests.body(req)));
    }

    @Override public void start() {
        Object ctx = core.shell() == null ? null : core.shell().context();
        stateDir = new File(core.shell().payloadDir(), "state");
        if (ctx instanceof Context) {
            final Context c = (Context) ctx;
            ownPackage = c.getPackageName();
            unlockEvidence = new UnlockEvidence(new File(c.getFilesDir(), "usb-unlock-evidence"));
            unlockEvidence.prune();
            if (policy == null) policy = new AndroidHomePolicy(c);
            if (devicePolicy == null) devicePolicy = new AndroidDevicePolicy(c, core.services().find(DeviceAdminAccess.class));
            if (device == null) device = new AndroidDevice(c);
        }
        if (devicePolicy != null) owner = new OwnerPolicy(devicePolicy, ownPackage);
        if (http == null) http = new BackendHttp(backend::deviceHeader);
        if (fetch == null) fetch = new PhotoCache.Over(backend::deviceHeader);
        if (ctx instanceof Context) {
            final Context c = (Context) ctx;
            shrink = SquareJpeg::make;
            panelPx = () -> HomeScreen.panelPx(c);
        }
        cache = new PhotoCache(new File(stateDir, "home-panels"), http, fetch, shrink, panelPx);
        dev.daysidestation.dayside.core.backend.DeviceLost.forget(new File(stateDir, "home-panels"));
        roster = new Roster(new File(stateDir, "parent-roster"), http, fetch, shrink);
        synchronized (gateLock) { gate = ParentGate.fromJson(parse(read(new File(stateDir, "parent-gate.json")))); }
        usePanels();
        if (device == null) device = JVM;
        synchronized (this) { book = SessionBook.fromJson(read(new File(stateDir, "sessions.json")), device.elapsed()); }
        // A payload swap can leave the system launcher in front even in an old process.
        visit.end();
        dismissReturnNotification();
        // The alias can already be enabled if restoration stopped before lock task started.
        // Leave an existing locked cast or a session in front during a payload swap.
        HomeHost current = host;
        restoring = policy != null && devicePolicy != null && bool(CLAIM) && bool(LOCK)
                && hold() == null && isOwner() && !sessionOwnsForeground()
                && LOCK_FINGERPRINT.equals(confirmState().optString("confirmed"))
                && (!"enabled".equals(policy.aliasState()) || !devicePolicy.lockTaskActive()
                    || (current != null && !current.lockTaskActive()));
        running = true;
        core.events().subscribe(onUsbKey);
        device.watchFront(onFront);
        device.watchScreen(onScreen);
        devicePortHandler = this::deviceRequest;
        devicePort.attach(devicePortHandler);
        // Hears the Activity that already exists (a payload swap leaves it up) and any later one.
        core.components().watch(HomeHost.COMPONENT, instance -> {
            if (!running) return;
            if (instance instanceof HomeHost) {
                host = (HomeHost) instance;
                host.attach(screen);
                host.setKeepScreenOn(openFor == null);
                apply();
            } else {
                host = null;
            }
        });
        if (restoring) checkAndroidVisit();
        else apply();
        panelJobs = java.util.concurrent.Executors.newSingleThreadScheduledExecutor(r -> {
            Thread t = new Thread(r, "home-panels");
            t.setDaemon(true);
            return t;
        });
        // Every minute, from 5 s after start (an empty cache is fetched at once). Nothing it
        // throws may end the schedule: a scheduled task that throws is never run again.
        if (core.shell().context() != null) panelJobs.scheduleWithFixedDelay(() -> {
            try { refreshPanels(); } catch (Throwable t) { note("panel refresh failed: " + t.getClass().getSimpleName()); }
        }, 5, 60, java.util.concurrent.TimeUnit.SECONDS);
        if (core.shell().context() != null) {
            timer = new Timer("native-home", true);
            timer.schedule(new TimerTask() {
                @Override public void run() {
                    try { tick(); } catch (Throwable t) { note("tick failed: " + t.getClass().getSimpleName()); }
                }
            }, TICK_MS, TICK_MS);
        }
    }

    @Override public void stop() {
        synchronized (this) { running = false; }
        try { core.events().unsubscribe(onUsbKey); } catch (Throwable ignored) { }
        try { device.unwatchFront(onFront); } catch (Throwable ignored) { }
        try { device.unwatchScreen(onScreen); } catch (Throwable ignored) { }
        dev.daysidestation.dayside.api.PayloadPort.Handler ph = devicePortHandler;
        devicePortHandler = null;
        if (ph != null) devicePort.detach(ph);
        Timer t = timer;
        timer = null;
        if (t != null) t.cancel();
        java.util.concurrent.ScheduledExecutorService jobs = panelJobs;
        panelJobs = null;
        if (jobs != null) jobs.shutdownNow();
        screen.close();
        try { persistSessions(); } catch (Throwable ignored) { }
        HomeHost h = host;
        host = null;
        try { if (h != null) h.detach(screen); } catch (Throwable ignored) { }
    }

    // ── HOME and the lock ─────────────────────────────────────────────────────

    private boolean isOwner() {
        DeviceAdminAccess a = core.services().find(DeviceAdminAccess.class);
        return a != null && a.isOwner();
    }

    private String hold() {
        OwnerPolicyControl c = core.services().find(OwnerPolicyControl.class);
        return c == null ? null : c.hold();
    }

    private boolean bool(String key) { return Boolean.TRUE.equals(core.settings().get(key)); }

    private final AndroidVisit visit = new AndroidVisit();
    private boolean restoring;

    private synchronized boolean androidVisitActive() {
        return visit.started() && visit.active(device.elapsed());
    }

    /** Called on the UI thread so HomeHost stops lock task synchronously before launch. */
    synchronized boolean beginAndroidVisit() {
        HomeHost h = host;
        if (!running || !claimed || !lockApplied || lockError != null || !isOwner() || hold() != null
                || !bool(CLAIM) || !bool(LOCK) || openFor != null || book.active() != null
                || h == null || !h.resumed() || !h.lockTaskActive() || !devicePolicy.lockTaskActive()) return false;
        JSONObject state = confirmState();
        if (!LOCK_FINGERPRINT.equals(state.optString("confirmed")) || state.has("pendingSinceMs")
                || !visit.begin(device.elapsed())) return false;
        restoring = false;
        boolean launched = false;
        try {
            if (timer != null) timer.schedule(new TimerTask() {
                @Override public void run() {
                    try { checkAndroidVisit(); }
                    catch (RuntimeException e) { note("Android return failed, retrying"); }
                }
            }, AndroidVisit.DURATION_MS);
            if (holder.releaseOwnerPolicy() != null || h.lockTaskActive() || hold() != null
                    || !h.resumed() || !isOwner()) return false;
            MainThread.post(screen::refresh);
            launched = policy.launchSystemHome();
            return launched;
        } catch (RuntimeException e) {
            note("Android visit failed: " + e.getClass().getSimpleName());
            return false;
        } finally {
            if (!launched) endAndroidVisit();
        }
    }

    private void dismissReturnNotification() {
        try { if (policy != null) policy.dismissReturnNotification(); }
        catch (RuntimeException e) { note("return notification could not be dismissed"); }
    }

    synchronized void endAndroidVisit() {
        if (!visit.started()) return;
        visit.end();
        restoring = true;
        dismissReturnNotification();
        MainThread.post(screen::refresh);
        restoreHome();
    }

    /** The timer, wake and five-second tick all consult the same elapsed deadline. */
    private synchronized void checkAndroidVisit() {
        if (!running) return;
        if (visit.started() && !androidVisitActive()) endAndroidVisit();
        else if (restoring) restoreHome();
    }

    // A persisted video or space alone cannot tell us whether the kiosk is still locked.
    private boolean sessionOwnsForeground() {
        return book.active() != null && (gameRunning() || devicePolicy.lockTaskActive());
    }

    private void restoreHome() {
        if (!running) return;
        if (hold() != null || !isOwner() || !bool(CLAIM) || !bool(LOCK) || sessionOwnsForeground()) {
            restoring = false;
            return;
        }
        try {
            String failed = holder.resumeOwnerPolicy();
            HomeHost h = host;
            restoring = failed != null || !claimed || !lockApplied || h == null || !h.resumed()
                    || !h.lockTaskActive() || !devicePolicy.lockTaskActive();
        } catch (RuntimeException e) {
            note("Android return failed, retrying: " + e.getClass().getSimpleName());
        }
    }

    /** Claim HOME and apply the lock where this device is to have them: owner, no hold, the settings on. */
    synchronized void apply() {
        if (androidVisitActive()) return;
        if (visit.started()) {
            endAndroidVisit();
            return;
        }
        boolean mayAct = hold() == null && isOwner();
        HomePolicy p = policy;
        if (p != null) {
            if (!bool(CLAIM) || !mayAct) {
                claimed = false;
            } else {
                String failed = p.setAlias(true);
                if (failed == null) failed = p.preferHome();
                if (failed == null) failed = keyguardOff();
                boolean was = claimed;
                claimed = failed == null;
                if (!java.util.Objects.equals(failed, error) || was != claimed) {
                    note(failed == null ? "HOME claimed: the native home is the persistent preferred HOME" : "HOME not claimed: " + failed);
                }
                error = failed;
            }
        }
        if (mayAct) screenTimeout();
        if (bool(LOCK) && mayAct) applyLock();
        else if (lockApplied && mayAct) unlock("home.lock is off");
    }

    /** The last screen-off timeout set (ms), so it is set once per change. */
    private int screenOffSet = -1;

    /** The device owner sets the system's screen-off timeout from home.screenOffSec. */
    private void screenTimeout() {
        DevicePolicy d = devicePolicy;
        int ms = ((Integer) core.settings().get(SCREEN_OFF)) * 1000;
        if (d == null || ms == screenOffSet) return;
        try {
            d.setScreenOffTimeout(ms);
            screenOffSet = ms;
            note("screen-off timeout set to " + (ms / 1000) + " s");
            telemetry("home.screen_timeout.set", "sec", ms / 1000);
        } catch (RuntimeException e) {
            note("screen-off timeout not set: " + e.getClass().getSimpleName());
        }
    }

    static String contentIdProblem(Object v) {
        String id = String.valueOf(v);
        return id.isEmpty() || id.matches("[a-z][a-z0-9_-]{0,31}:[^\\s]{1,160}") ? null : "a content id, <source>:<id>, or empty";
    }

    /** The home is the lock screen: Android's keyguard stays disabled. Null when done. */
    private String keyguardOff() {
        DevicePolicy d = devicePolicy;
        if (d == null) return null;
        try {
            d.setKeyguardDisabled(true);
            return null;
        } catch (RuntimeException e) {
            return "keyguard not disabled: " + e.getClass().getSimpleName();
        }
    }

    /** The screen's Screen off control: the display off, as device owner. A wake comes back to the home. */
    void screenOff() {
        DeviceAdminAccess a = core.services().find(DeviceAdminAccess.class);
        if (a == null || !a.isOwner()) {
            note("screen off refused: this app is not device owner");
            return;
        }
        try {
            a.lockNow();
            note("screen off (the home's control)");
            telemetry("home.screen_off");
        } catch (RuntimeException e) {
            note("screen off failed: " + e.getClass().getSimpleName());
        }
    }

    /** The lock-task list and RetroArch's visibility follow the running session. */
    private void applyLock() {
        OwnerPolicy o = owner;
        if (o == null) return;
        boolean game = gameRunning() || winding();
        Set<String> packages = new TreeSet<>(Collections.singleton(ownPackage));
        if (game) packages.addAll(RETROARCH);
        String failed = o.apply(packages, null, RESTRICTIONS, Collections.<String>emptyList());
        for (String ra : RETROARCH) {
            if (devicePolicy.isInstalled(ra) || devicePolicy.isApplicationHidden(ra)) o.setHidden(ra, !game);
        }
        if (!lockApplied || !java.util.Objects.equals(failed, lockError)) {
            note(failed == null ? "lock applied" + (game ? " (game session: RetroArch allowed)" : "") : "lock not fully applied: " + failed);
            telemetry("home.lock.applied", "game", game, "error", failed);
        }
        lockApplied = true;
        // Open for an adult, the padlock stays open over the applied lock.
        MainThread.post(() -> screen.setUnlocked(openFor != null));
        lockError = failed;
        HomeHost h = host;
        if (h != null && h.resumed() && !h.lockTaskActive()) h.setLockTask(true);
        frontAfterStart(h, game);
        pendConfirmation();
    }

    /**
     * A new process (an update replaced the app, or the device booted) finds the lock on and
     * whatever was in front still there, often Samsung's launcher with the bars showing: lock
     * task only starts when the home Activity resumes. So the first lock of a fresh process
     * starts the home itself, unless a session or a pending restoration owns the foreground or home
     * is already resumed. A payload swap inside a running process is not fresh, so a cast in
     * front is left alone.
     */
    private void frontAfterStart(HomeHost h, boolean game) {
        if (broughtAfterStart) return;
        broughtAfterStart = true;
        long age = device.processAgeMs();
        if (restoring || age > FRESH_PROCESS_MS || sessionOwnsForeground()) return;
        if (bringForward(h, game, "lock applied " + (age / 1000) + " s after the process started")) {
            telemetry("home.front_after_start", "processAgeMs", age);
        }
    }

    /**
     * Starts the home when the lock is on and something else is in front, so lock task
     * resumes without a press of Home. Not while a game session's RetroArch may be in front,
     * and not when the home is already resumed. True when it started the home.
     */
    private boolean bringForward(HomeHost h, boolean game, String why) {
        if (game || !lockApplied) return false;
        if (h != null && h.resumed()) return false;
        note(why + ": home brought to the front");
        device.bringHomeToFront();
        return true;
    }

    /** Undo the lock (not HOME). Null when all of it was done. */
    private String unlock(String why) {
        OwnerPolicy o = owner;
        HomeHost h = host;
        if (h != null) h.setLockTask(false);
        if (o == null) return null;
        String failed = o.isOwner() ? o.release(RESTRICTIONS, RETROARCH) : null;
        lockApplied = false;
        MainThread.post(() -> screen.setUnlocked(true));
        lockError = null;
        note("lock released (" + why + ")" + (failed == null ? "" : ": " + failed));
        telemetry("home.lock.released", "why", why, "error", failed);
        return failed;
    }

    private final OwnerPolicyHolder holder = new OwnerPolicyHolder() {
        @Override public String name() { return "native-home"; }

        @Override public String releaseOwnerPolicy() {
            synchronized (NativeHomeCapability.this) {
                if (hold() != null) {
                    visit.end();
                    restoring = false;
                    dismissReturnNotification();
                    MainThread.post(screen::refresh);
                }
                StringBuilder all = new StringBuilder();
                String lock = unlock("owner policy released");
                if (lock != null) all.append(lock);
                HomePolicy p = policy;
                if (p != null) {
                    String failed = p.clearPreferred();
                    String alias = p.setAlias(false);
                    claimed = false;
                    for (String f : new String[] { failed, alias }) if (f != null) all.append(all.length() == 0 ? "" : "; ").append(f);
                }
                clearPending();
                note("HOME released" + (all.length() == 0 ? "" : ": " + all));
                return all.length() == 0 ? null : all.toString();
            }
        }

        @Override public String resumeOwnerPolicy() {
            apply();
            // Resumed with another app in front: lock task begins only when the home resumes.
            if (bringForward(host, gameRunning(), "owner policy resumed")) telemetry("home.front_after_resume");
            return error != null ? error : lockError;
        }
    };

    // ── photo panels ──────────────────────────────────────────────────────────

    /** Read home.panels: the queries and a fresh order for each panel. */
    private synchronized void usePanels() {
        List<String> q;
        List<String> people;
        try {
            q = PanelPlan.parse((String) core.settings().get(PANELS));
            people = PanelPlan.people((String) core.settings().get(PANELS));
        } catch (IllegalArgumentException e) {
            q = Collections.emptyList();
            people = Collections.emptyList();
        }
        panelPeople = Collections.unmodifiableList(new java.util.ArrayList<>(people));
        PanelPlan.Order[] o = new PanelPlan.Order[q.size()];
        for (int i = 0; i < o.length; i++) o[i] = new PanelPlan.Order(new java.util.Random());
        orders = o;
        panelQueries = Collections.unmodifiableList(new java.util.ArrayList<>(q));
    }

    private void kickPanels() {
        java.util.concurrent.ScheduledExecutorService jobs = panelJobs;
        if (jobs != null && core.shell().context() != null) jobs.execute(this::refreshPanels);
    }

    /** Fetch the batches that are due; a failed one is tried again after 1, 2, 4... up to 10 minutes. Off the main thread. */
    void refreshPanels() {
        refreshRoster();
        PhotoCache c = cache;
        if (c == null) return;
        List<String> q = panelQueries;
        try { c.keepOnly(q); } catch (RuntimeException ignored) { }
        if (q.isEmpty() || !backend.configured()) return;
        // Previews are about 740 KB each: fetched on Wi-Fi only (a wait, not a failure).
        boolean wifi = device.onWifi();
        if (wifi != lastWifi) {
            lastWifi = wifi;
            if (!wifi) note("panels wait for Wi-Fi");
        }
        if (!wifi) return;
        long now = device.now();
        for (String query : q) {
            if (!c.due(query, now)) continue;
            Long tried = panelTriedAt.get(query);
            int failures = panelFailures.getOrDefault(query, 0);
            if (tried != null && failures > 0 && now - tried < PhotoCache.retryAfterMs(failures)) continue;
            panelTriedAt.put(query, now);
            try {
                int n = c.refresh(backend, query, now, failures);
                panelErrors.remove(query);
                panelFailures.remove(query);
                note("panel " + query + ": " + n + " photos cached" + (failures > 0 ? " after " + failures + " failed tries" : ""));
                telemetry("home.panel.refreshed", "query", query, "photos", n, "afterFailures", failures);
                MainThread.post(screen::fillEmpty);
            } catch (Throwable e) {
                int inARow = panelFailures.merge(query, 1, Integer::sum);
                String why = e.getMessage() == null ? e.getClass().getSimpleName() : e.getMessage();
                panelErrors.put(query, why);
                long next = PhotoCache.retryAfterMs(inARow) / 1000;
                note("panel " + query + " not refreshed (" + inARow + " in a row, next try in " + next + " s): " + why);
                telemetry("home.panel.failed", "query", query, "error", why, "failures", inARow,
                        "cached", c.photos(query).size(), "retryInSec", next);
            }
        }
    }

    /**
     * A tap on a person's panel: their page (GET {@link #PERSON_PAGE}<id> on the site) in this
     * app's page window over the home. Back or two idle minutes (webview.closeIdleSec) close it.
     */
    void openPersonPage(String person) {
        PageOpener opener = core.services().find(PageOpener.class);
        if (opener == null || !backend.configured()) {
            note("no page for " + person + ": " + (opener == null ? "this build has no page window" : "the site's address is not set"));
            return;
        }
        String url = backend.baseUrl() + PERSON_PAGE + person;
        // "loading": the page window was up and loads it now; "pending": none was, so the
        // URL waits for the window this starts, which loads it in place of its start page.
        String window = "loading".equals(opener.open(url)) ? "already-open" : "started";
        device.openPageWindow();
        kidPageSince = device.elapsed();
        kidPageFor = person;
        note("page for " + person + " opened (window " + window + ")");
        telemetry("home.person.page_opened", "for", person, "window", window);
        telemetry("ui.screen.shown", "screen", "kid.page", "for", person);
    }

    private org.json.JSONArray panelStatus() throws Exception {
        org.json.JSONArray out = new org.json.JSONArray();
        PhotoCache c = cache;
        for (String query : panelQueries) {
            String err = panelErrors.get(query);
            int i = panelQueries.indexOf(query);
            String person = i >= 0 && i < panelPeople.size() ? panelPeople.get(i) : "";
            out.put(new JSONObject().put("query", query)
                    .put("person", person.isEmpty() ? JSONObject.NULL : person)
                    .put("photos", c == null ? 0 : c.photos(query).size())
                    .put("fetchedAtMs", c == null ? 0 : c.fetchedAt(query))
                    .put("error", err == null ? JSONObject.NULL : err)
                    .put("failures", panelFailures.getOrDefault(query, 0)));
        }
        return out;
    }

    // ── commit-confirm ────────────────────────────────────────────────────────

    private File confirmFile() { return new File(stateDir, "home-lock.json"); }

    private JSONObject confirmState() {
        try {
            String t = read(confirmFile());
            return t == null || t.isEmpty() ? new JSONObject() : new JSONObject(t);
        } catch (Exception e) {
            return new JSONObject();
        }
    }

    /** The lock is applied and home has not confirmed this lock: start the window once. */
    private void pendConfirmation() {
        JSONObject s = confirmState();
        if (LOCK_FINGERPRINT.equals(s.optString("confirmed"))) return;
        if (s.optLong("pendingSinceMs", 0) > 0) return;
        try {
            s.put("pendingSinceMs", device.now()).put("fingerprint", LOCK_FINGERPRINT);
            write(confirmFile(), s.toString());
        } catch (Exception ignored) { }
        note("lock awaiting confirmation: it releases itself in " + core.settings().get(CONFIRM_WINDOW) + " s unless home confirms it");
    }

    private void clearPending() {
        JSONObject s = confirmState();
        if (!s.has("pendingSinceMs")) return;
        s.remove("pendingSinceMs");
        try { write(confirmFile(), s.toString()); } catch (Exception ignored) { }
    }

    private synchronized JSONObject confirm() throws Exception {
        JSONObject s = confirmState();
        s.remove("pendingSinceMs");
        s.put("confirmed", LOCK_FINGERPRINT).put("confirmedAtMs", device.now());
        write(confirmFile(), s.toString());
        note("lock confirmed by home");
        telemetry("home.lock.confirmed");
        return Replies.ok().put("confirmed", LOCK_FINGERPRINT);
    }

    /** Null, or when the unconfirmed lock releases itself (wall clock, ms). */
    private Long confirmDeadline() {
        JSONObject s = confirmState();
        long since = s.optLong("pendingSinceMs", 0);
        if (since <= 0) return null;
        return since + ((Integer) core.settings().get(CONFIRM_WINDOW)) * 1000L;
    }

    // ── sessions ──────────────────────────────────────────────────────────────

    private boolean gameRunning() {
        SessionBook.Session s = book.active();
        return s != null && ("game".equals(s.kind) || (SessionBook.SPACE.equals(s.kind) && spaceGame));
    }

    /** A child's space: the parent still with them (before the hand-over, or after a right code there). */
    private volatile boolean parentHere;
    /** A game started inside the child's space: RetroArch joins the lock-task list until the space ends. */
    private volatile boolean spaceGame;
    /** Elapsed-clock time the autosave window of an ended game session closes at; -1 when none is open. */
    private volatile long stopUntil = -1;

    /** A game session just ended and RetroArch is still being given time to save and quit. */
    private boolean winding() {
        long until = stopUntil;
        return until >= 0 && device.elapsed() < until;
    }

    private Router.Response startSession(JSONObject body) throws Exception {
        // What the experience needs is checked before the session is taken.
        JSONObject x = body.optJSONObject("experience");
        String kind = x == null ? "" : x.optString("kind");
        String ref = x == null ? "" : x.optString("ref");
        String gameAction = null;
        LinkHandler media = null;
        if ("game".equals(kind)) {
            ActionList actions = core.services().find(ActionList.class);
            if (actions == null) return Router.Response.error(501, "unsupported", "message", "this build has no games");
            gameAction = actions.gameActionId(ref);
            if (gameAction == null && ref.matches("[A-Za-z0-9_-]{1,96}")) {
                return Router.Response.error(409, "game_not_on_device", "message", "the game '" + ref + "' is not downloaded on this tablet");
            }
        } else if ("video".equals(kind)) {
            for (LinkHandler h : core.services().all(LinkHandler.class)) if ("media".equals(h.kind())) media = h;
            if (media == null) return Router.Response.error(501, "unsupported", "message", "this build has no native player");
        }
        SessionBook.Session s;
        SessionBook.Session before;
        synchronized (this) {
            if (visit.started()) return Router.Response.error(409, "android_visit", "message", "Return to Dayside first");
            before = book.active();
            try {
                s = book.start(body, device.elapsed(), java.time.Instant.ofEpochMilli(device.now()).toString());
            } catch (SessionBook.Refused r) {
                return Router.Response.error("stale_revision".equals(r.code) ? 409 : 400, r.code, "message", r.getMessage());
            }
            if (s == before) return Router.Response.json(200, Replies.ok().put("session", s.toJson()));
            persistSessions();
        }
        note("session " + s.rev + " started: " + s.kind + " " + s.ref + " for " + s.forWhom + ", " + (s.durationMs / 60_000) + " min");
        telemetry("home.session.started", "rev", s.rev, "kind", s.kind, "ref", s.ref, "for", s.forWhom, "durationMs", s.durationMs);
        if (SessionBook.SPACE.equals(s.kind)) {
            parentHere = true;
            spaceGame = false;
        }
        stopUntil = -1;
        apply();
        lockModeChanged();
        if (SessionBook.SPACE.equals(s.kind)) {
            MainThread.post(screen::refresh);
            return Router.Response.json(200, Replies.ok().put("session", s.toJson()));
        }
        try {
            if (gameAction != null) core.services().find(ActionList.class).runSessionGame(gameAction);
            else media.handle("play", Collections.singletonMap("id", s.ref));
        } catch (Exception e) {
            finish(endBook(s.rev), "it did not start: " + e.getMessage(), "launch");
            return Router.Response.error(502, "launch_failed", "message", String.valueOf(e.getMessage()));
        }
        return Router.Response.json(200, Replies.ok().put("session", s.toJson()));
    }

    private synchronized SessionBook.Session endBook(long rev) {
        SessionBook.Session s = book.end(rev);
        persistSessions();
        return s;
    }

    private Router.Response endSession(JSONObject body) throws Exception {
        if (!(body.opt("rev") instanceof Number)) return Router.Response.error(400, "bad_request", "message", "'rev' must be a number");
        long rev = ((Number) body.opt("rev")).longValue();
        SessionBook.Session ended = endBook(rev);
        if (ended != null) finish(ended, "ended by home (rev " + rev + ")", "home");
        return Router.Response.json(200, Replies.ok().put("ended", ended != null));
    }

    /** After a session: RetroArch off the list and hidden, the player paused, the home in front. */
    /** {@code by}: who ended it (home, time, parent, kid, or launch when it never started). */
    private void finish(SessionBook.Session s, String why, String by) {
        if (s == null) return;
        note("session " + s.rev + " ended: " + why);
        telemetry("home.session.ended", "rev", s.rev, "kind", s.kind, "ref", s.ref, "why", why, "by", by, "usedMs", s.consumedMs);
        boolean hadGame = spaceGame;
        // A game that was running is stopped hard but not blindly: the lock screen comes first,
        // which takes the screen from RetroArch (it was started to quit then, and saves its
        // state as it quits), and RetroArch is only hidden after GAME_STOP_MS. A game that
        // never started (by launch) has nothing to save.
        boolean autosave = ("game".equals(s.kind) || hadGame) && !"launch".equals(by);
        stopUntil = autosave ? device.elapsed() + GAME_STOP_MS : -1;
        parentHere = false;
        spaceGame = false;
        if (autosave) {
            telemetry("home.session.autosave_wait", "rev", s.rev, "ref", s.ref, "windowMs", GAME_STOP_MS);
            device.bringHomeToFront();
        }
        lockModeChanged();
        apply();
        if ("video".equals(s.kind) || SessionBook.SPACE.equals(s.kind)) device.pauseMedia();
        if (hadGame) telemetry("home.space.game_closed", "rev", s.rev);
        if (!autosave) device.bringHomeToFront();
        MainThread.post(screen::refresh);
    }

    /** Every TICK_MS: session time, persistence, the confirmation window, the lock on the home. */
    void tick() {
        checkAndroidVisit();
        UnlockEvidence evidence = unlockEvidence;
        if (evidence != null) evidence.prune();
        SessionBook.Session expired = null;
        synchronized (this) {
            if (book.tick(device.elapsed())) expired = book.expire();
            long now = device.elapsed();
            if (expired != null || now - lastPersistAt >= PERSIST_EVERY_MS) persistSessions();
        }
        if (expired != null) finish(expired, "its time is used up", "time");
        long until = stopUntil;
        if (until >= 0 && device.elapsed() >= until) {
            stopUntil = -1;
            note("autosave window over: RetroArch hidden");
            apply();
        }
        Long deadline = confirmDeadline();
        if (deadline != null && device.now() >= deadline && lockApplied) {
            OwnerPolicyControl c = core.services().find(OwnerPolicyControl.class);
            String why = "commit-confirm: the lock was not confirmed within " + core.settings().get(CONFIRM_WINDOW) + " s";
            note(why);
            telemetry("home.lock.unconfirmed", "windowSec", core.settings().get(CONFIRM_WINDOW));
            if (c != null) c.releaseAll(why);
        }
        if (lockApplied) {
            HomeHost h = host;
            if (h != null && h.resumed() && !h.lockTaskActive()) h.setLockTask(true);
        }
        sleptTooLong();
        lockModeChanged();
    }

    // ── open for an adult ─────────────────────────────────────────────────────

    /** The tablet opens for an adult the parent code let in: no session, no timer, until locked or idle. */
    synchronized String openForAdult(String id) {
        if (visit.started()) return "Return to Dayside first";
        Roster.Person p = person(id);
        if (p == null) return "not in the household";
        if (!p.adult(yearNow())) return p.shown() + " is not an adult";
        openFor = id;
        sleptAt = 0;
        note("open for " + id);
        telemetry("home.parent.unlocked", "for", id);
        MainThread.post(() -> { screen.setUnlocked(true); screen.refresh(); });
        lockModeChanged();
        if (!device.openPhoneHome()) note("this build has no phone home: the tablet stays on its home, open");
        return null;
    }

    /** Locked again: by the Lock control ("button"), or asleep past the grace ("sleep"). */
    void relock(String reason) {
        String was = openFor;
        if (was == null) return;
        openFor = null;
        sleptAt = 0;
        note("locked again (" + reason + ") after " + was);
        telemetry("home.parent.relocked", "reason", reason, "for", was);
        MainThread.post(() -> { screen.setUnlocked(!lockApplied); screen.refresh(); });
        lockModeChanged();
        device.bringHomeToFront();
    }

    /** The screen went off or on. Off while open for an adult starts the grace; on checks it. */
    void screenChanged(Boolean on) {
        // Android delivers the screen receiver on the main thread.
        if (!Boolean.TRUE.equals(on)) screen.cancelEscape();
        if (Boolean.TRUE.equals(on)) {
            checkAndroidVisit();
            sleptTooLong();
            sleptAt = 0;
        } else if (openFor != null && sleptAt == 0) {
            sleptAt = Math.max(1, device.elapsed());
        }
    }

    /** On wake and on every tick: asleep past home.parentSleepGraceSec (the elapsed clock counts deep sleep) locks. */
    private void sleptTooLong() {
        long at = sleptAt;
        if (openFor == null || at == 0) return;
        if (device.elapsed() - at >= ((Integer) core.settings().get(PARENT_SLEEP_GRACE)) * 1000L) relock("sleep");
    }

    /**
     * A parent switches to a child: Who's there, then what and how long, with no code again. The
     * parent's open state ends as the child's session starts. Only while open for an adult.
     */
    boolean maySwitch() { return openFor != null; }

    /** A child ends their own time from the Lock control: back to the locked home. They cannot add to it. */
    void endByKid() {
        if (openFor != null) return;
        SessionBook.Session s;
        synchronized (this) { s = book.active(); }
        if (s == null) return;
        SessionBook.Session ended = endBook(nextRev());
        if (ended != null) finish(ended, "ended by the child", "kid");
    }

    /**
     * The Lock control on the app's other screens and the home's keep-screen-on, set once per
     * change: "Lock" while open for an adult (the screen may sleep), "End and lock" during a
     * child's session, none otherwise.
     */
    void lockModeChanged() {
        String who = openFor;
        SessionBook.Session s;
        synchronized (this) { s = book.active(); }
        String next = who != null ? "parent" : s != null ? "kid:" + s.rev : "";
        synchronized (this) {
            if (next.equals(lockMode)) return;
            lockMode = next;
        }
        HomeHost h = host;
        if (h != null) h.setKeepScreenOn(who == null);
        MainThread.post(screen::refresh);
        if (who != null) device.lockControl("Lock", null, () -> relock("button"));
        else if (s != null) device.lockControl("End and lock", "End " + shownName(s.forWhom) + "'s time and lock the tablet?", this::endByKid);
        else device.lockControl(null, null, null);
    }

    String openForId() { return openFor; }

    int yearNow() { return java.time.Instant.ofEpochMilli(device.now()).atZone(java.time.ZoneId.systemDefault()).getYear(); }

    private Roster.Person person(String id) {
        for (Roster.Person p : parentActions.people()) if (p.id.equals(id)) return p;
        return null;
    }

    private String shownName(String id) {
        Roster.Person p = person(id);
        return p == null ? id : p.shown();
    }

    /** An Activity came to the front: the phone app's screens only while open for an adult; a child's page ends. */
    void frontChanged(String activity) {
        if (activity == null) return;
        long since = kidPageSince;
        if (since > 0 && !KIOSK_ACTIVITY.equals(activity)) {
            kidPageSince = 0;
            telemetry("ui.screen.hidden", "screen", "kid.page", "for", kidPageFor, "visibleMs", device.elapsed() - since);
        }
        if (lockApplied && openFor == null && ADULT_ONLY.contains(activity)) {
            String name = activity.substring(activity.lastIndexOf('.') + 1);
            note(name + " came to the front of the locked tablet: home again");
            telemetry("home.parent.guarded", "screen", name);
            device.bringHomeToFront();
        }
    }

    /** The running session ({for, experience{title}, remainingMs}), or null. */
    private JSONObject activeSession() {
        try {
            JSONObject s = sessionStatus();
            return s.optBoolean("active") ? s.optJSONObject("session") : null;
        } catch (Exception e) {
            return null;
        }
    }

    /** A parent ends the running session from This device. Null when it ended, else why not. */
    private String endByParent() {
        SessionBook.Session s;
        synchronized (this) { s = book.active(); }
        if (s == null) return "no session is running";
        SessionBook.Session ended = endBook(nextRev());
        if (ended != null) finish(ended, "ended by a parent on the tablet", "parent");
        telemetry("home.parent.session_ended", "rev", s.rev, "for", s.forWhom);
        return null;
    }

    /** A parent adds minutes to the running session from This device. Null when done, else why not. */
    private String moreTime(int minutes) {
        SessionBook.Session s;
        synchronized (this) {
            s = book.adjust(minutes * 60_000L);
            if (s != null) persistSessions();
        }
        if (s == null) return "no session is running";
        note("session " + s.rev + ": " + minutes + " more minutes");
        telemetry("home.parent.more_time", "rev", s.rev, "for", s.forWhom, "minutes", minutes);
        MainThread.post(screen::refresh);
        return null;
    }

    /**
     * The This device page's port (the phone app's settings, open for an adult): the running
     * session ({"op":"get"}), more time and end, and Wi-Fi (scan and join). Anything but get
     * is refused unless the tablet is open for an adult. The password is never logged.
     */
    String deviceRequest(String request) throws Exception {
        JSONObject in = request == null || request.isEmpty() ? new JSONObject() : new JSONObject(request);
        String op = in.optString("op", "get");
        String adult = openFor;
        if ("get".equals(op)) {
            JSONObject s = activeSession();
            JSONObject out = Replies.ok().put("open", adult != null).put("wifi", core.services().find(dev.daysidestation.dayside.core.spi.OwnerWifi.class) != null);
            if (s != null) {
                JSONObject x = s.optJSONObject("experience");
                out.put("session", new JSONObject().put("for", s.optString("for")).put("name", shownName(s.optString("for")))
                        .put("title", x == null ? "" : x.optString("title", x.optString("ref"))).put("remainingMs", s.optLong("remainingMs")));
            }
            return out.toString();
        }
        if (adult == null) return new JSONObject().put("ok", false).put("message", "Locked: a parent opens this with the parent code").toString();
        String failed;
        switch (op) {
            case "end": failed = endByParent(); break;
            case "more": failed = moreTime(Math.max(1, Math.min(120, in.optInt("minutes", (Integer) core.settings().get(KID_STEP))))); break;
            case "scan": {
                dev.daysidestation.dayside.core.spi.OwnerWifi w = core.services().find(dev.daysidestation.dayside.core.spi.OwnerWifi.class);
                org.json.JSONArray nets = new org.json.JSONArray();
                if (w != null) for (String n : w.scan()) nets.put(n);
                telemetry("home.parent.wifi_scan", "for", adult, "found", nets.length());
                return Replies.ok().put("networks", nets).toString();
            }
            case "join": {
                dev.daysidestation.dayside.core.spi.OwnerWifi w = core.services().find(dev.daysidestation.dayside.core.spi.OwnerWifi.class);
                failed = w == null ? "this build cannot join Wi-Fi" : w.join(in.optString("ssid"), in.optString("password"));
                telemetry("home.parent.wifi", "for", adult, "ok", failed == null);
                break;
            }
            default: return new JSONObject().put("ok", false).put("message", "unknown op").toString();
        }
        return failed == null ? Replies.ok().toString() : new JSONObject().put("ok", false).put("message", failed).toString();
    }

    private void persistSessions() {
        if (stateDir == null) return;
        try {
            write(new File(stateDir, "sessions.json"), book.toJson().toString());
            lastPersistAt = device.elapsed();
        } catch (Exception e) {
            note("sessions not saved: " + e.getClass().getSimpleName());
        }
    }

    private String statusLine() {
        String line = (String) core.settings().get(STATUS_LINE);
        return line == null ? "" : line;
    }

    // ── the home as the front surface ─────────────────────────────────────────

    private final FrontSurface front = new FrontSurface() {
        @Override public boolean inForeground() { HomeHost h = host; return h != null && h.resumed(); }
        @Override public boolean bringToFront() { device.bringHomeToFront(); return true; }
        @Override public void setLockTask(boolean on) { HomeHost h = host; if (h != null) h.setLockTask(on); }
    };

    // ── answers ───────────────────────────────────────────────────────────────

    private JSONObject sessionStatus() throws Exception {
        SessionBook.Session s;
        synchronized (this) {
            book.tick(device.elapsed());
            s = book.active();
        }
        JSONObject o = Replies.ok().put("active", s != null);
        if (s != null) o.put("session", s.toJson());
        return o;
    }

    /** The screenshot of this app's screen in front (GET /debug/screenshot on a native-home device). */
    private final WindowCapture capture = new WindowCapture() {
        @Override public String notCapturable() {
            Device d = device;
            if (d != null && !d.frontActivity().isEmpty()) return null;
            return gameRunning() ? GAME_IN_FRONT : NOT_IN_FRONT;
        }

        @Override public byte[] capturePng() throws Exception {
            Device d = device;
            if (d == null) throw new IllegalStateException("the home has not started");
            return d.captureFront();
        }
    };

    /**
     * POST /home/lock: an operator closes the tablet's open state, as the padlock does on the
     * tablet. A child's session runs on (the console ends it with End now); a locked tablet stays
     * locked. Unlocking is never offered: only the parent code opens the tablet.
     */
    private JSONObject lockByOperator() throws Exception {
        endAndroidVisit();
        String was = openFor;
        if (was != null) relock("remote");
        return Replies.ok().put("locked", true).put("was", was == null ? "locked" : "open");
    }

    JSONObject status() throws Exception {
        HomePolicy p = policy;
        String h = hold();
        HomeHost hh = host;
        Long deadline = confirmDeadline();
        JSONObject s = confirmState();
        String adult = openFor;
        SessionBook.Session run;
        synchronized (this) {
            book.tick(device.elapsed());
            run = book.active();
        }
        String notFront = capture.notCapturable();
        String frontClass = device.frontActivity();
        return Replies.ok()
                // What the tablet is doing as a person in the room would say it: locked, open for an
                // adult, or a child's session (a session wins over locked; open wins over both).
                .put("state", adult != null ? "open" : run != null ? "session" : "locked")
                .put("open", adult == null ? JSONObject.NULL : new JSONObject().put("for", adult).put("name", shownName(adult)))
                .put("session", run == null ? JSONObject.NULL : new JSONObject().put("for", run.forWhom).put("name", shownName(run.forWhom))
                        .put("kind", run.kind).put("title", run.title == null ? JSONObject.NULL : run.title)
                        .put("remainingMs", run.remainingMs())
                        .put("parentHere", SessionBook.SPACE.equals(run.kind) && parentHere))
                // This app's screen in front (its class), or why none is: a game, or nothing of ours.
                .put("front", new JSONObject()
                        .put("activity", frontClass.isEmpty() ? JSONObject.NULL : frontClass)
                        .put("notOurs", notFront == null ? JSONObject.NULL : notFront))
                .put("attached", hh != null)
                .put("claimed", claimed)
                .put("alias", p == null ? "unknown" : p.aliasState())
                .put("deviceOwner", isOwner())
                .put("ownerHold", h == null ? JSONObject.NULL : h)
                .put("error", error == null ? JSONObject.NULL : error)
                .put("panels", panelStatus())
                .put("parentUnlock", parentStatus())
                .put("lock", new JSONObject()
                        .put("wanted", bool(LOCK))
                        .put("applied", lockApplied)
                        .put("lockTaskActive", hh != null && hh.lockTaskActive())
                        .put("error", lockError == null ? JSONObject.NULL : lockError)
                        .put("confirmed", LOCK_FINGERPRINT.equals(s.optString("confirmed")))
                        .put("releasesAtMs", deadline == null ? JSONObject.NULL : deadline));
    }

    // ── the parent code and menu ──────────────────────────────────────────────

    private volatile Roster roster;
    private final Object gateLock = new Object();
    private ParentGate gate = new ParentGate();
    private long rosterTriedAt;
    private int rosterFailures;

    private JSONObject parentStatus() throws Exception {
        synchronized (gateLock) {
            return new JSONObject().put("configured", parentKey() != null)
                    .put("lockedOutUntil", gate.lockedOutUntilMs > device.now() ? gate.lockedOutUntilMs : 0)
                    .put("failures", gate.failures);
        }
    }

    /** The secret as bytes, or null when it is not set up or not base32. */
    private byte[] parentKey() {
        Object v = core.settings().get(PARENT_TOTP);
        if (!(v instanceof String) || ((String) v).isEmpty()) return null;
        try { return Totp.base32((String) v); } catch (IllegalArgumentException e) { return null; }
    }

    /**
     * The roster for "Who's there?", once a day while home answers. A failure is tried again
     * after 1, 2, 4, 8, then every 10 minutes, as the photo panels are.
     */
    private void refreshRoster() {
        Roster r = roster;
        if (r == null || !backend.configured()) return;
        long now = device.now();
        if (!r.due(now)) return;
        if (rosterFailures > 0 && now - rosterTriedAt < PhotoCache.retryAfterMs(rosterFailures)) return;
        rosterTriedAt = now;
        try {
            int n = r.refresh(backend, now);
            note("parent roster: " + n + " people cached" + (rosterFailures > 0 ? " after " + rosterFailures + " failed tries" : ""));
            rosterFailures = 0;
        } catch (Throwable e) {
            rosterFailures++;
            String why = e.getMessage() == null ? e.getClass().getSimpleName() : e.getMessage();
            note("parent roster not refreshed (" + rosterFailures + " in a row, next try in "
                    + PhotoCache.retryAfterMs(rosterFailures) / 1000 + " s): " + why);
            telemetry("home.parent.roster_failed", "error", why, "failures", rosterFailures);
        }
    }

    /** A revision newer than any session this tablet has seen, from the wall clock. */
    private synchronized long nextRev() {
        SessionBook.Session s = book.active();
        long seen = Math.max(s == null ? Long.MIN_VALUE : s.rev, book.lastEndRev());
        return Math.max(device.now(), seen + 1);
    }

    /** What the parent menu asks; called off the main thread. */
    /** The child's space (KidSpace) on the running session of kind space. */
    final class KidActions implements KidSpace.Kid {
        private SessionBook.Session space() {
            synchronized (NativeHomeCapability.this) {
                SessionBook.Session a = book.active();
                return a != null && SessionBook.SPACE.equals(a.kind) && openFor == null ? a : null;
            }
        }

        @Override public String id() { SessionBook.Session a = space(); return a == null ? null : a.forWhom; }
        @Override public String name() { SessionBook.Session a = space(); return a == null ? "" : shownName(a.forWhom); }
        @Override public long remainingMs() { synchronized (NativeHomeCapability.this) { return book.remainingAt(device.elapsed()); } }
        @Override public boolean parentHere() { return parentHere; }
        @Override public int stepMinutes() { return (Integer) core.settings().get(KID_STEP); }

        @Override public String adjust(int minutes) {
            if (!parentHere) return "a parent changes the time";
            SessionBook.Session s;
            synchronized (NativeHomeCapability.this) {
                if (space() == null) return "no space is open";
                book.tick(device.elapsed());
                s = book.adjust(minutes * 60_000L);
                if (s != null) persistSessions();
            }
            if (s == null) return "no space is open";
            telemetry("home.space.time_changed", "rev", s.rev, "for", s.forWhom, "minutes", minutes, "durationMs", s.durationMs);
            return null;
        }

        @Override public void handOver() {
            SessionBook.Session s = space();
            if (s == null || !parentHere) return;
            parentHere = false;
            note("space " + s.rev + " handed over to " + s.forWhom);
            telemetry("home.space.handed_over", "rev", s.rev, "for", s.forWhom, "remainingMs", remainingMs());
        }

        @Override public void parentBack() {
            SessionBook.Session s = space();
            if (s == null) return;
            parentHere = true;
            telemetry("home.space.parent_back", "rev", s.rev, "for", s.forWhom);
        }

        @Override public void endAndLock() { endByKid(); }

        @Override public String shelf(String which) {
            return String.valueOf(core.settings().get(KidSpace.MUSIC.equals(which) ? KID_MUSIC : KID_STORIES));
        }

        @Override public Allowance allowance(String capability) {
            String kid = id();
            if (kid == null || !backend.configured()) return new Allowance(Allowance.UNKNOWN, "");
            try {
                Http.Reply r = http.get(backend.url(Allowance.path(capability, kid)));
                if (!r.ok()) return new Allowance(Allowance.UNKNOWN, "");
                return Allowance.read(new JSONObject(r.body), capability, kid, device.now());
            } catch (Exception e) {
                return new Allowance(Allowance.UNKNOWN, "");
            }
        }

        @Override public org.json.JSONArray list(String contentId) throws Exception {
            String path = "/api/v1/list/" + contentId.substring(0, contentId.indexOf(':'));
            String local = contentId.substring(contentId.indexOf(':') + 1);
            for (String seg : local.split("/")) if (!seg.isEmpty()) path += "/" + java.net.URLEncoder.encode(seg, "UTF-8").replace("+", "%20");
            Http.Reply r = http.get(backend.url(path + "?take=200"));
            if (!r.ok()) throw new java.io.IOException("list answered HTTP " + r.status);
            org.json.JSONArray items = new JSONObject(r.body).optJSONArray("items");
            org.json.JSONArray out = new org.json.JSONArray();
            for (int i = 0; items != null && i < items.length(); i++) {
                JSONObject it = items.optJSONObject(i);
                String id = it == null ? "" : it.optString("id");
                if (!id.matches("[a-z][a-z0-9_-]{0,31}:[^\\s]{1,160}")) continue;
                String kind = it.optString("itemType", "");
                out.put(new JSONObject().put("id", id).put("title", it.optString("title", id))
                        .put("thumbnail", it.optString("thumbnail", "")).put("container", !"leaf".equals(kind)));
            }
            return out;
        }

        @Override public android.graphics.Bitmap thumb(String url, int px) {
            PhotoCache.Fetch f = fetch;
            File dir = stateDir == null ? null : new File(stateDir, "kid-thumbs");
            if (f == null || dir == null || !backend.configured()) return null;
            try {
                if (!dir.isDirectory() && !dir.mkdirs()) return null;
                File file = new File(dir, Integer.toHexString(url.hashCode()) + ".img");
                if (!file.isFile()) {
                    File part = new File(dir, file.getName() + ".part");
                    f.to(url.startsWith("http") ? url : backend.url(url), part, 4L * 1024 * 1024);
                    if (!part.renameTo(file)) return null;
                }
                return HomeScreen.decode(file.getPath(), px);
            } catch (Exception e) {
                return null;
            }
        }

        @Override public String play(String contentId, String title, String capability) {
            SessionBook.Session s = space();
            if (s == null) return "no space is open";
            if (!allowance(capability).granted()) return "not allowed now";
            LinkHandler media = null;
            for (LinkHandler h : core.services().all(LinkHandler.class)) if ("media".equals(h.kind())) media = h;
            if (media == null) return "this build has no player";
            try {
                media.handle("play", Collections.singletonMap("id", contentId));
            } catch (Exception e) {
                return e.getMessage() == null ? e.getClass().getSimpleName() : e.getMessage();
            }
            telemetry("home.space.played", "rev", s.rev, "for", s.forWhom, "shelf", capability, "ref", contentId);
            return null;
        }

        @Override public org.json.JSONArray games() {
            ActionList a = core.services().find(ActionList.class);
            return a == null ? new org.json.JSONArray() : a.downloadedGames();
        }

        @Override public String playGame(String gameId, String title, String how) {
            SessionBook.Session s = space();
            if (s == null) return "no space is open";
            // Who let it play: the parent present, the code typed here, or State Gates (the
            // policy, or an approval it now carries). Checked again here, not trusted from the screen.
            if ("parent".equals(how) && !parentHere) return "no parent is here";
            if (("policy".equals(how) || "approved".equals(how)) && !allowance(Allowance.GAMES_PLAY).granted()) return "not allowed now";
            ActionList actions = core.services().find(ActionList.class);
            String action = actions == null ? null : actions.gameActionId(gameId);
            if (action == null) return "the game is not on this tablet";
            spaceGame = true;
            apply();
            try {
                actions.runSessionGame(action);
            } catch (Exception e) {
                spaceGame = false;
                apply();
                return e.getMessage() == null ? e.getClass().getSimpleName() : e.getMessage();
            }
            telemetry("home.space.game_started", "rev", s.rev, "for", s.forWhom, "game", gameId, "by", how);
            return null;
        }

        @Override public String ask() throws Exception {
            SessionBook.Session s = space();
            if (s == null) throw new IllegalStateException("NO_SPACE");
            JSONObject body = new JSONObject().put("type", GAMES_APPROVAL_TYPE).put("subjectId", s.forWhom).put("deviceId", core.deviceId());
            Http.Reply r = http.postJson(backend.url("/api/v1/approvals/requests"), body.toString());
            JSONObject answer = r.body.isEmpty() ? new JSONObject() : new JSONObject(r.body);
            if (!r.ok()) {
                String code = answer.optString("code", answer.optString("error", "HTTP " + r.status));
                telemetry("home.space.ask_refused", "for", s.forWhom, "code", code);
                throw new java.io.IOException(code);
            }
            String id = answer.optString("requestId");
            if (id.isEmpty()) throw new java.io.IOException("no request id");
            telemetry("home.space.asked", "rev", s.rev, "for", s.forWhom, "request", id);
            return id;
        }

        @Override public JSONObject askStatus(String requestId) {
            try {
                Http.Reply r = http.get(backend.url("/api/v1/approvals/requests/" + java.net.URLEncoder.encode(requestId, "UTF-8")));
                if (!r.ok()) return null;
                return new JSONObject(r.body);
            } catch (Exception e) {
                return null;
            }
        }

        @Override public void event(String name, Object... keyValues) { telemetry("home.space." + name, keyValues); }
    }

    final class ParentActions implements ParentMenu.Actions {
        @Override public EscapeClient escapeClient() {
            if (!running || !lockApplied || openFor != null || book.active() != null) return null;
            try {
                String origin = backend.baseUrl();
                String device = core.deviceId();
                if (backend.onEmulator()) device = dev.daysidestation.dayside.core.Emulator.twin(device);
                if (!("fleet:" + device).equals(backend.deviceHeader())) return null;
                EscapeClient client = new EscapeClient(origin, device, core.shell().tabletCredential(origin));
                return client.available() ? client : null;
            } catch (RuntimeException | LinkageError unavailable) {
                return null;
            }
        }

        @Override public boolean visit() { return beginAndroidVisit(); }

        // Reserve a shared step before dispatch so neither pad can race the other.
        // Personal cards are known only to the server, which must authorize every exit.
        @Override public boolean reserveEscapeCode(String code) {
            byte[] key = parentKey();
            synchronized (gateLock) {
                long step = Totp.match(key, code, device.now(), Long.MIN_VALUE);
                if (step < 0) return true;
                if (step <= gate.lastUsedStep) return false;
                gate.lastUsedStep = step;
                try {
                    write(new File(stateDir, "parent-gate.json"), gate.toJson().toString());
                    return true;
                } catch (Exception e) {
                    note("parent gate not saved: " + e.getClass().getSimpleName());
                    return false;
                }
            }
        }

        @Override public String tryCode(String code) {
            byte[] key = parentKey();
            ParentGate.Result r;
            int failures;
            long until;
            synchronized (gateLock) {
                r = gate.attempt(key, code, device.now());
                failures = gate.failures;
                until = gate.lockedOutUntilMs;
                try { write(new File(stateDir, "parent-gate.json"), gate.toJson().toString()); }
                catch (Exception e) { note("parent gate not saved: " + e.getClass().getSimpleName()); }
            }
            switch (r) {
                case OPEN:
                    note("parent code accepted");
                    telemetry("home.parent.unlock_ok");
                    return "open";
                case WRONG:
                    // The count only: never the digits.
                    telemetry("home.parent.unlock_failed", "failures", failures);
                    if (until > device.now()) {
                        note("parent code: " + failures + " wrong in a row, locked for " + ((until - device.now()) / 1000) + " s");
                        telemetry("home.parent.lockout", "failures", failures, "lockedOutUntil", until);
                    }
                    return "wrong";
                case LOCKED:
                    return "locked";
                default:
                    return "not_set_up";
            }
        }

        @Override public long lockedOutUntil() {
            synchronized (gateLock) { return gate.lockedOutUntilMs; }
        }

        @Override public List<Roster.Person> people() {
            Roster r = roster;
            return r == null ? Collections.<Roster.Person>emptyList() : r.people();
        }

        @Override public String openSpace(String childId) {
            try {
                Roster.Person kid = person(childId);
                if (kid == null) return "not in the household";
                if (kid.adult(yearNow())) return kid.shown() + " is an adult: no space";
                int minutes = (Integer) core.settings().get(KID_MINUTES);
                long rev = nextRev();
                JSONObject body = new JSONObject().put("rev", rev).put("for", childId)
                        .put("experience", new JSONObject().put("kind", SessionBook.SPACE).put("ref", childId).put("title", kid.shown() + "'s space"))
                        .put("durationMs", minutes * 60_000L).put("reason", PARENT_REASON);
                // A parent open on the tablet hands it to the child: the parent's state ends
                // before the space starts, so the child's screens never carry it.
                String from = openFor;
                openFor = null;
                Router.Response r = NativeHomeCapability.this.startSession(body);
                if (r.status != 200) {
                    openFor = from;
                    lockModeChanged();
                    JSONObject e = new JSONObject(new String(r.body, StandardCharsets.UTF_8));
                    return e.optString("message", e.optString("error", "HTTP " + r.status));
                }
                if (from != null) {
                    sleptAt = 0;
                    note("switched from " + from + " to " + childId);
                    telemetry("home.parent.switched", "from", from, "to", childId);
                }
                MainThread.post(() -> { screen.setUnlocked(!lockApplied); screen.refresh(); });
                telemetry("home.space.opened", "rev", rev, "for", childId, "minutes", minutes);
                return null;
            } catch (Exception e) {
                return e.getMessage() == null ? e.getClass().getSimpleName() : e.getMessage();
            }
        }

        @Override public int yearNow() { return NativeHomeCapability.this.yearNow(); }

        @Override public String openFor(String adultId) { return openForAdult(adultId); }

        @Override public void event(String name, Object... keyValues) { telemetry("home.parent." + name, keyValues); }
    }

    private static JSONObject parse(String text) {
        try { return text == null || text.isEmpty() ? null : new JSONObject(text); } catch (Exception e) { return null; }
    }

    // ── helpers ───────────────────────────────────────────────────────────────

    /** A verified household key grants entry to the same chooser as a parent code. */
    private final dev.daysidestation.dayside.core.EventBus.Listener onUsbKey = (topic, detail) -> {
        if (!"usb-key".equals(topic) || detail == null || !running) return;
        switch (detail.optString("event")) {
            case "attached":
                JSONObject d = detail.optJSONObject("device");
                String kind = d == null ? "other" : d.optString("kind", "other");
                telemetry("home.key.seen", "kind", kind, "locked", lockApplied);
                MainThread.post(screen::keySeen);
                if (lockApplied && !detail.optBoolean("checking")) MainThread.postDelayed(screen::keyRefused, 1200);
                break;
            case "verified":
                String keyId = detail.optString("keyId");
                String label = detail.optString("label");
                if (keyId.isEmpty() || label.isEmpty()) return;
                MainThread.post(() -> {
                    if (running && lockApplied && screen.keyAccepted(label)) {
                        UnlockEvidence evidence = unlockEvidence;
                        String evidenceId = evidence == null ? "" : evidence.capture(keyId, label);
                        telemetry("home.key.unlocked", "keyId", keyId, "label", label, "evidenceId", evidenceId);
                    }
                });
                break;
            case "refused":
                telemetry("home.key.refused", "reason", detail.optString("reason"));
                MainThread.post(() -> { if (running && lockApplied) screen.keyRefused(); });
                break;
            case "detached":
                MainThread.post(screen::keyGone);
                break;
            default:
                break;
        }
    };

    private void note(String message) { if (core.shell() != null) core.shell().note("HOME", message); }

    /**
     * An event for the household log store, through the app's offline telemetry queue
     * (UiTelemetry, posted to /api/v1/client-log when home can be reached). Only on a
     * device: the JVM tests have no shell-kit, and Telemetry is not loaded there.
     */
    private volatile java.util.function.BiConsumer<String, Object[]> telemetryForTest;

    void useTelemetryForTest(java.util.function.BiConsumer<String, Object[]> t) { telemetryForTest = t; }

    private void telemetry(String name, Object... keyValues) {
        java.util.function.BiConsumer<String, Object[]> t = telemetryForTest;
        if (t != null) t.accept(name, keyValues);
        Object ctx = core.shell() == null ? null : core.shell().context();
        if (!(ctx instanceof Context)) return;
        try { Telemetry.note((Context) ctx, name, keyValues); } catch (Throwable ignored) { }
    }

    private static final class Telemetry {
        static void note(Context c, String name, Object... keyValues) {
            dev.daysidestation.dayside.shellkit.UiTelemetry.note(c, "home", name, keyValues);
        }
    }

    private static String read(File f) {
        try { return f.isFile() ? new String(Files.readAllBytes(f.toPath()), StandardCharsets.UTF_8) : null; }
        catch (Exception e) { return null; }
    }

    /** Through a temporary file, so a death in the middle never leaves half of it. */
    private static void write(File f, String text) throws Exception {
        File dir = f.getParentFile();
        if (dir != null && !dir.isDirectory() && !dir.mkdirs()) throw new java.io.IOException("no folder " + dir);
        File tmp = new File(f.getPath() + ".tmp");
        Files.write(tmp.toPath(), text.getBytes(StandardCharsets.UTF_8));
        Files.move(tmp.toPath(), f.toPath(), java.nio.file.StandardCopyOption.REPLACE_EXISTING);
    }

    private static final Device JVM = new Device() {
        @Override public long elapsed() { return System.nanoTime() / 1_000_000L; }
        @Override public long now() { return System.currentTimeMillis(); }
        @Override public void bringHomeToFront() { }
        @Override public void pauseMedia() { }
    };

    /** The real one. */
    private static final class AndroidDevice implements Device {
        private final Context context;

        AndroidDevice(Context context) { this.context = context; }

        @Override public long elapsed() { return android.os.SystemClock.elapsedRealtime(); }

        @Override public long now() { return System.currentTimeMillis(); }

        @Override public void bringHomeToFront() {
            try {
                context.startActivity(new Intent().setClassName(context, HomeHost.ACTIVITY)
                        .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_REORDER_TO_FRONT));
            } catch (RuntimeException refused) {
                android.util.Log.w("Dayside-Home", "home not brought to the front: " + refused);
            }
        }

        @Override public boolean onWifi() {
            try {
                android.net.ConnectivityManager cm = (android.net.ConnectivityManager) context.getSystemService(Context.CONNECTIVITY_SERVICE);
                android.net.NetworkCapabilities nc = cm == null ? null : cm.getNetworkCapabilities(cm.getActiveNetwork());
                return nc != null && (nc.hasTransport(android.net.NetworkCapabilities.TRANSPORT_WIFI)
                        || nc.hasTransport(android.net.NetworkCapabilities.TRANSPORT_ETHERNET));
            } catch (RuntimeException e) {
                return false;
            }
        }

        @Override public boolean openPhoneHome() {
            Intent phone = new Intent().setClassName(context, "dev.daysidestation.dayside.cap.widgets.shell.PhoneHomeActivity")
                    .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_REORDER_TO_FRONT);
            if (phone.resolveActivity(context.getPackageManager()) == null) return false;
            try {
                context.startActivity(phone);
                return true;
            } catch (RuntimeException refused) {
                android.util.Log.w("Dayside-Home", "phone home not started: " + refused);
                return false;
            }
        }

        private final java.util.Map<java.util.function.Consumer<Boolean>, android.content.BroadcastReceiver> screenReceivers = new java.util.concurrent.ConcurrentHashMap<>();

        @Override public void watchScreen(java.util.function.Consumer<Boolean> listener) {
            android.content.BroadcastReceiver r = new android.content.BroadcastReceiver() {
                @Override public void onReceive(Context c, Intent i) { listener.accept(Intent.ACTION_SCREEN_ON.equals(i.getAction())); }
            };
            android.content.IntentFilter f = new android.content.IntentFilter(Intent.ACTION_SCREEN_OFF);
            f.addAction(Intent.ACTION_SCREEN_ON);
            context.registerReceiver(r, f);
            screenReceivers.put(listener, r);
        }

        @Override public void unwatchScreen(java.util.function.Consumer<Boolean> listener) {
            android.content.BroadcastReceiver r = screenReceivers.remove(listener);
            if (r != null) try { context.unregisterReceiver(r); } catch (RuntimeException gone) { }
        }

        @Override public void lockControl(String label, String confirm, Runnable tap) {
            if (label == null) dev.daysidestation.dayside.shellkit.LockControl.hide();
            else dev.daysidestation.dayside.shellkit.LockControl.show(new dev.daysidestation.dayside.shellkit.LockControl.Mode(label, confirm, tap));
        }

        @Override public void watchFront(java.util.function.Consumer<String> listener) { dev.daysidestation.dayside.shellkit.UiTelemetry.onFront(listener); }

        @Override public void unwatchFront(java.util.function.Consumer<String> listener) { dev.daysidestation.dayside.shellkit.UiTelemetry.offFront(listener); }

        @Override public String frontActivity() { return dev.daysidestation.dayside.shellkit.UiTelemetry.frontActivity(); }

        @Override public byte[] captureFront() throws Exception {
            final android.app.Activity a = dev.daysidestation.dayside.shellkit.UiTelemetry.frontWindow();
            if (a == null) throw new IllegalStateException("no screen of this app is in front");
            return WindowShot.png(a);
        }

        @Override public void openPageWindow() {
            try {
                context.startActivity(new Intent().setClassName(context, "dev.daysidestation.dayside.cap.webviewhost.shell.KioskActivity")
                        .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_REORDER_TO_FRONT));
            } catch (RuntimeException refused) {
                android.util.Log.w("Dayside-Home", "page window not started: " + refused);
            }
        }

        @Override public long processAgeMs() {
            return android.os.SystemClock.elapsedRealtime() - android.os.Process.getStartElapsedRealtime();
        }

        @Override public void pauseMedia() {
            try {
                android.media.AudioManager am = (android.media.AudioManager) context.getSystemService(Context.AUDIO_SERVICE);
                if (am == null) return;
                am.dispatchMediaKeyEvent(new android.view.KeyEvent(android.view.KeyEvent.ACTION_DOWN, android.view.KeyEvent.KEYCODE_MEDIA_PAUSE));
                am.dispatchMediaKeyEvent(new android.view.KeyEvent(android.view.KeyEvent.ACTION_UP, android.view.KeyEvent.KEYCODE_MEDIA_PAUSE));
            } catch (RuntimeException ignored) { }
        }
    }
}
