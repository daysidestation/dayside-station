package dev.daysidestation.dayside.cap.webviewhost;

import android.content.Context;
import android.net.ConnectivityManager;
import android.net.Network;

import dev.daysidestation.dayside.api.KioskHost;
import dev.daysidestation.dayside.core.Capability;
import dev.daysidestation.dayside.core.CoreContext;
import dev.daysidestation.dayside.core.EventBus;
import dev.daysidestation.dayside.core.Requests;
import dev.daysidestation.dayside.core.MainThread;
import dev.daysidestation.dayside.core.Replies;
import dev.daysidestation.dayside.core.Router;
import dev.daysidestation.dayside.core.SettingsRegistry;
import dev.daysidestation.dayside.core.SettingsRegistry.Type;
import dev.daysidestation.dayside.core.spi.KioskSurface;
import dev.daysidestation.dayside.core.spi.LockdownControl;
import dev.daysidestation.dayside.core.spi.ScreenControl;

import org.json.JSONObject;

import java.util.concurrent.Executors;
import java.util.concurrent.RejectedExecutionException;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.ScheduledFuture;
import java.util.concurrent.TimeUnit;

/**
 * The kiosk: a fullscreen WebView in the shell's KioskActivity, the window.dayside
 * page bridge, page-load recovery, and the /kiosk routes of the control API.
 */
public final class WebViewHostCapability implements Capability {
    private CoreContext core;
    private KioskSession session;
    private volatile Context context;
    private volatile ConnectivityManager connectivity;
    private volatile boolean running;
    /** How long a relaunch waits to see an Activity appear before calling itself unconfirmed. */
    static final long RELAUNCH_CONFIRM_MS = 3_000;
    /** Starts a destroyed kiosk Activity again. Null until a real start. */
    private volatile KioskRelaunchWatchdog relaunch;
    private volatile ScheduledExecutorService relaunchExec;
    /** When a note was last played on the keyboard (0: none since start). For the drill's idle check. */
    private volatile long lastNoteAt;
    /** When this payload began watching for input (start()); 0 before. */
    private volatile long startedAt;
    private final dev.daysidestation.dayside.core.spi.NoteListener noteClock = new dev.daysidestation.dayside.core.spi.NoteListener() {
        @Override public void noteOn(int note, int velocity, long epochMs) { lastNoteAt = System.currentTimeMillis(); session.rehearsed.input(); }
    };

    private final EventBus.Listener toPage = (topic, detail) -> {
        if ("key".equals(topic)) session.rehearsed.input();
        // "key" is for a capability whose accessibility key filter sees keys before the Activity does.
        if ("key".equals(topic) && "portal".equals(core.deviceId())
                && ("VolumeUp".equals(detail.optString("code")) || "VolumeDown".equals(detail.optString("code")))) {
            session.portalVolume(detail);
            return;
        }
        if ("screen".equals(topic) || "network".equals(topic) || "key".equals(topic)) session.emit(topic, detail);
    };

    private final ConnectivityManager.NetworkCallback network = new ConnectivityManager.NetworkCallback() {
        @Override public void onAvailable(Network n) { networkChanged(true); }
        @Override public void onLost(Network n) { networkChanged(false); }
    };

    @Override public String name() { return "webview-host"; }

    /**
     * Whether the page bridge offers pinMedia and canPinMedia: only in a build that
     * lists media-service, which provides the MediaPinner. A kiosk lists no
     * media-service, so its page has neither member (a per-device test holds this).
     */
    public static boolean pinMediaOffered(CoreContext core) {
        return core.services().find(dev.daysidestation.dayside.core.spi.MediaPinner.class) != null;
    }

    /** This device's name in the household's devices.yml: X-Dayside-Device without "fleet:". */
    static String householdId(CoreContext core) {
        String header = dev.daysidestation.dayside.core.backend.Backend.from(core).deviceHeader();
        return header.substring(header.indexOf(':') + 1);
    }

    /** Whether a page can ask this device's owner to confirm: only a build that lists `biometric`. */
    static boolean confirmOwnerOffered(CoreContext core) {
        return core.services().find(dev.daysidestation.dayside.core.spi.IdentityConfirmation.class) != null;
    }

    @Override public void register(CoreContext core) {
        this.core = core;
        this.session = new KioskSession(core);

        core.settings().declare("webview.startUrl", Type.STRING, "");
        // The start page of a screen that moved to another address (AddressMove). Empty: it did not move.
        core.settings().declare("webview.previousUrl", Type.STRING, "");
        core.settings().declare("webview.bridgeOrigins", Type.STRING, "");
        // Origins the main frame may navigate to beyond the start URL's own. Comma-separated
        // origins or URLs. Empty (every device's default): the start origin only.
        core.settings().declare("webview.allowedOrigins", Type.STRING, "");
        core.settings().declare("webview.backButton", Type.STRING, KioskSession.DEFAULT_BACK_MODE,
                SettingsRegistry.oneOf(KeyRouter.BACK_MODES));
        // A Home press once lockdown has made the kiosk the home app: reload (the start URL),
        // page (dayside:home) or ignore. Read at each press, so a change applies at once.
        // ignore unless a device file says otherwise: a Home press brings the page forward
        // and changes nothing on it, as before the setting existed.
        core.settings().declare("webview.homeButton", Type.STRING, HomePress.DEFAULT_MODE,
                SettingsRegistry.oneOf(HomePress.MODES));
        // Seconds with no touch, key, page load or sound before the kiosk window closes itself
        // (IdleClose). 0, the default, never: a kiosk window is the device's front. The tablet
        // sets it, where the window opens over the native home only for a cast.
        core.settings().declare("webview.closeIdleSec", Type.INTEGER, 0, SettingsRegistry.range(0, 86_400));
        core.settings().declare("webview.interceptKeys", Type.STRING, "");
        // Keys the kiosk acts on itself, as "Name=action" pairs: "MediaRewind=start" loads the
        // start URL on Rewind (the Shield's remote). Empty (every
        // device's default): no key does anything here. Read at each press.
        core.settings().declare("webview.keyActions", Type.STRING, "", KeyRouter::keyActionsProblem);
        core.settings().declare("webview.loadTimeoutSec", Type.INTEGER, 20, SettingsRegistry.range(1, 600));
        // Off unless the device file says otherwise, so a new device gives no page capture.
        core.settings().declare("webview.callPermissions", Type.BOOLEAN, false);
        core.settings().declare("webview.allowMic", Type.BOOLEAN, false);
        // Pages that may use the microphone, and never the camera, where the two settings around this say no.
        core.settings().declare("webview.micPages", Type.STRING, "", MicPages::problem);
        core.settings().declare("webview.allowCamera", Type.BOOLEAN, false);
        // Whether the window shows over the lock screen. A kiosk's device file says true;
        // on a personal device the site stays behind the lock.
        core.settings().declare("webview.showWhenLocked", Type.BOOLEAN, false);
        core.settings().onChange(key -> { if ("webview.showWhenLocked".equals(key) && running) session.applyLockScreen(); });
        // Full screen: the status and navigation bars hidden, a swipe from the edge shows them
        // translucent over the page for a moment. Without it they show only while lockdown
        // holds them hidden (lockdown.immersive). A kiosk's device file says true.
        core.settings().declare("webview.immersive", Type.BOOLEAN, false);
        // The window's orientation: any (the sensor and the user decide), landscape (either
        // landscape side, by the sensor) or portrait (either portrait side).
        core.settings().declare("webview.orientation", Type.STRING, "any",
                SettingsRegistry.oneOf("any", "landscape", "portrait"));
        core.settings().onChange(key -> {
            if (("webview.immersive".equals(key) || "webview.orientation".equals(key)) && running) session.applyWindowSettings();
        });
        core.settings().declare("webview.allowMixedContent", Type.BOOLEAN, false);
        core.settings().declare("webview.debugging", Type.BOOLEAN, false);
        core.settings().declare("webview.launchOnBoot", Type.BOOLEAN, false);
        // 0 turns the retry off.
        core.settings().declare("recovery.reloadOnPageFailureSec", Type.INTEGER, 30, SettingsRegistry.range(0, 3600));
        core.settings().declare("recovery.maxRetrySec", Type.INTEGER, 300, SettingsRegistry.range(0, 86400));
        core.settings().declare("recovery.reloadOnNetworkReturn", Type.BOOLEAN, true);
        core.settings().declare("recovery.rendererUnresponsiveSec", Type.INTEGER, 30, SettingsRegistry.range(0, 3600));

        if ("portal".equals(core.deviceId())) core.services().provide(dev.daysidestation.dayside.core.spi.PortalKeyboard.class,
                session::keyboardTarget);
        core.services().provide(KioskSurface.class, session);
        // In each heartbeat: whether the kiosk window exists, is in front, and has a live renderer.
        core.status().add(dev.daysidestation.dayside.core.StatusBoard.Surface.HEARTBEAT, name(), o -> o
                .put("kioskActivity", session.hasActivity())
                .put("kioskInForeground", session.inForeground())
                .put("rendererAlive", session.rendererAlive()));
        if ("piano".equals(core.deviceId())) core.services().provide(dev.daysidestation.dayside.core.spi.PianoPageWitness.class, session.pianoWitness);
        core.services().provide(dev.daysidestation.dayside.core.spi.PageOpener.class, session);

        Router router = core.router();
        router.route("GET", "/kiosk/status", req -> Router.Response.json(200, session.status()));
        router.route("POST", "/kiosk/load", req -> {
            JSONObject body = Requests.body(req);
            if (!(body.opt("url") instanceof String)) throw new IllegalArgumentException("body needs 'url', a string");
            return load((String) body.opt("url"), wait(body));
        });
        router.route("POST", "/kiosk/load-start", req -> {
            boolean wait = wait(Requests.body(req));
            String start = ((String) core.settings().get("webview.startUrl")).trim();
            if (start.isEmpty()) throw new IllegalArgumentException(KioskSession.NOT_CONFIGURED);
            return load(start, wait);
        });
        router.route("POST", "/kiosk/reload", req -> {
            boolean wait = wait(Requests.body(req));
            return load(session.reloadUrl(), wait);
        });
        router.route("POST", "/kiosk/foreground", req -> foreground());
        // For a game or a test: the page stays up, and the home and lock screens stay away (PageHold).
        router.route("POST", "/kiosk/hold", req -> {
            Object seconds = Requests.body(req).opt("seconds");
            if (!(seconds instanceof Integer)) throw new IllegalArgumentException("body needs 'seconds', a whole number");
            session.hold((Integer) seconds);
            ScreenControl screen = core.services().find(ScreenControl.class);
            if ((Integer) seconds > 0 && screen != null) screen.setOn(true, 3_000);
            return Router.Response.json(200, Replies.ok().put("heldSec", seconds));
        });
        // A page opened only to be looked at: it changes nothing, and is over when somebody uses the device (Rehearsal).
        // Below /debug/, so it takes the recovery key as /debug/eval does: it runs the script it is given.
        router.route("POST", "/debug/rehearse", req -> {
            JSONObject body = Requests.body(req);
            if (!(body.opt("url") instanceof String) || !(body.opt("script") instanceof String)) throw new IllegalArgumentException("body needs 'url' and 'script', two strings");
            if (body.has("answers") && body.optJSONObject("answers") == null) throw new IllegalArgumentException("'answers' must be an object");
            String url = session.moved(body.getString("url"));
            session.requireHttp(url);
            try {
                LoadTracker.Result r = session.rehearsed.open(url, body.getString("script"), body.has("answers") ? body.getJSONObject("answers") : new JSONObject());
                return Router.Response.json(failureStatus(r), withLoad(r.ok ? Replies.ok() : Replies.err(r.error), r));
            } catch (RehearsedWindow.Refused why) { return Router.Response.json(409, Replies.err(why.getMessage())); }
        });
        router.route("GET", "/debug/rehearse", req -> Router.Response.json(200, session.rehearsed.rules.told().put("ok", true)));
        router.route("POST", "/debug/rehearse/end", req -> Router.Response.json(200, Replies.ok().put("was", session.rehearsed.end("asked to"))));
        router.route("POST", "/kiosk/renderer/reset", req -> {
            LoadTracker.Result r;
            try {
                r = session.resetRendererAndWait();
            } catch (java.util.concurrent.TimeoutException slow) {
                // The new renderer did not load the page in time. Same body, a status that says so.
                return Router.Response.json(504, Replies.err("timeout").put("rendererAlive", session.attached()));
            }
            return Router.Response.json(failureStatus(r), r.ok
                    ? withLoad(Replies.ok(), r).put("rendererAlive", true)
                    : withLoad(Replies.err(r.error), r).put("rendererAlive", session.attached()));
        });
        router.route("POST", "/kiosk/restart", req -> {
            // The restart is asked of the shell after this answer has left, so the shell's
            // own refusal cannot be reported here; it is in the shell log.
            session.restartPayloadSoon();
            return Router.Response.json(200, Replies.ok().put("restarting", true));
        });
        // Destroys the kiosk window the way the system does, so the relaunch watchdog can be
        // proven with no USB debugging. Refused while anyone could be using the device.
        router.route("POST", "/kiosk/drill/loss", req -> drillLoss());
        router.route("POST", "/kiosk/overlay", req ->
                Router.Response.json(200, session.overlay(OverlayRequest.parse(Requests.body(req)))));
    }

    /**
     * The kiosk-loss drill. Refused (409, the device's word in `error`) unless this is a
     * watched kiosk, idle, with its own window up and nothing else in front. Then it marks
     * the next loss as the drill's, logs kiosk.drill.started, and removes the kiosk's task
     * from this (control API) thread, as the system removes a task: the session's
     * "closed on purpose" flag is never set, so the watchdog takes it as a loss and its
     * lost, relaunched and recovered lines follow, each carrying the drill id.
     */
    private Router.Response drillLoss() throws Exception {
        long now = System.currentTimeMillis();
        KioskRelaunchWatchdog dog = relaunch;
        Context c = context;
        LockdownControl lockdown = core.services().find(LockdownControl.class);
        boolean watched = dog != null && couldBeKiosk((Boolean) core.settings().get("webview.launchOnBoot"), lockdown != null);
        long note = lastNoteAt;
        String refusal = KioskDrill.refusal(watched, isKiosk(), dog != null && dog.lossOpen(), session.attached(),
                lockdown == null ? null : lockdown.front(), c == null ? null : c.getPackageName(),
                session.sinceInputMs(now), note == 0 ? -1 : Math.max(0, now - note),
                startedAt == 0 ? 0 : now - startedAt, session.lastLaunchAt(), session.lastResumedAt());
        if (refusal != null) {
            emitDrill("kiosk.drill.refused", "info", new JSONObject().put("reason", refusal));
            return Router.Response.json(409, Replies.err(refusal));
        }
        int task = session.kioskTaskId();
        String drillId = KioskDrill.newId(now);
        session.drill.set(drillId, now);
        emitDrill("kiosk.drill.started", "info", new JSONObject().put("drillId", drillId).put("task", task)
                .put("screenOn", orNull(session.displayOn())).put("keyguardLocked", orNull(session.keyguardShowing())));
        String failed = removeTask(c, task);
        if (failed != null) {
            session.drill.clear(drillId);
            emitDrill("kiosk.drill.failed", "warn", new JSONObject().put("drillId", drillId).put("reason", failed));
            return Router.Response.json(409, Replies.err(failed).put("drillId", drillId));
        }
        return Router.Response.json(200, Replies.ok().put("drillId", drillId).put("how", "finish-and-remove-task"));
    }

    /** Removes the app task with this id, as the system removes one. Null when done, else the device's word. */
    private static String removeTask(Context c, int taskId) {
        if (c == null || taskId < 0) return "no_kiosk_task";
        try {
            android.app.ActivityManager am = (android.app.ActivityManager) c.getSystemService(Context.ACTIVITY_SERVICE);
            if (am == null) return "no_kiosk_task";
            for (android.app.ActivityManager.AppTask t : am.getAppTasks()) {
                @SuppressWarnings("deprecation") int id = t.getTaskInfo().persistentId;
                if (id != taskId) continue;
                t.finishAndRemoveTask();
                return null;
            }
            return "no_kiosk_task";
        } catch (RuntimeException e) {
            return "remove_failed";
        }
    }

    private void emitDrill(String msg, String level, JSONObject data) {
        try { core.shell().note("KIOSK", msg + " " + data); } catch (Throwable ignored) { }
        dev.daysidestation.dayside.core.LogEvents.emit(msg, level, data);
    }

    private static Object orNull(Object v) { return v == null ? JSONObject.NULL : v; }

    /** Body field `wait`: absent or true waits for the main frame; false answers at once. */
    private static boolean wait(JSONObject body) {
        if (!body.has("wait")) return true;
        if (!(body.opt("wait") instanceof Boolean)) throw new IllegalArgumentException("'wait' must be true or false");
        return (Boolean) body.opt("wait");
    }

    private Router.Response load(String url, boolean wait) throws Exception {
        if (wait) {
            LoadTracker.Result r = session.loadAndWait(url);
            return Router.Response.json(200, r.ok
                    ? withLoad(Replies.ok(), r).put("loaded", true).put("loadTimeMs", r.loadTimeMs)
                    : withLoad(Replies.err(r.error), r).put("loaded", false));
        }
        boolean queued = !session.attached();
        String loadId = session.loadAccepted(url);
        // With no kiosk Activity the load is queued for the one being started (the latest
        // request wins), and the answer says so; lastLoad carries the outcome by loadId.
        return Router.Response.json(200, Replies.ok().put("accepted", true).put("url", url).put("loadId", loadId).put("queued", queued));
    }

    /**
     * The HTTP status of a load-shaped answer: 200 when it loaded, 409 when there is no
     * kiosk Activity to do it in, 504 when the page did not finish in time, 502 when the
     * page could not be loaded.
     */
    static int failureStatus(LoadTracker.Result r) {
        if (r.ok) return 200;
        if ("no_kiosk_activity".equals(r.error)) return 409;
        if ("timeout".equals(r.error)) return 504;
        return 502;
    }

    private static JSONObject withLoad(JSONObject o, LoadTracker.Result r) throws Exception {
        return o.put("url", r.url == null ? JSONObject.NULL : r.url)
                .put("loadId", r.loadId == null ? JSONObject.NULL : r.loadId);
    }

    /**
     * Wakes the display, starts a kiosk Activity when none is attached (at the page it was
     * on), then brings it to the front. ok once it is in front, or attached behind a display
     * that could not be woken (screenOn false says which). See {@link KioskForeground}.
     */
    private Router.Response foreground() throws Exception {
        final LockdownControl lockdown = core.services().find(LockdownControl.class);
        final ScreenControl screen = core.services().find(ScreenControl.class);
        KioskForeground.Outcome r = KioskForeground.run(new KioskForeground.Ops() {
            @Override public Boolean screenOn() {
                if (screen != null) return screen.isOn();
                Context c = context;
                return c == null ? null : DeviceFacts.screenOn(c);
            }
            @Override public boolean wake(long waitMs) {
                if (screen != null) return screen.setOn(true, waitMs);
                return Boolean.TRUE.equals(screenOn());
            }
            @Override public boolean attached() { return session.attached(); }
            @Override public boolean relaunch() { return relaunchKiosk(session.restoreUrl(), 0) != null; }
            @Override public boolean waitAttached(long waitMs) { return MainThread.waitFor(session::attached, waitMs); }
            @Override public boolean inForeground() { return session.inForeground(); }
            @Override public boolean recall(long waitMs) {
                // lockdown uses the accessibility-context start, which works from the background
                if (lockdown != null) return lockdown.recall(waitMs);
                return session.bringToFront() && MainThread.waitFor(session::inForeground, waitMs);
            }
        });
        String front = session.frontPackage(), frontActivity = session.frontActivity();
        JSONObject o = r.ok ? Replies.ok() : Replies.err(r.error);
        // 409: the kiosk could not be brought up in the state the device is in.
        return Router.Response.json(r.ok ? 200 : 409, o.put("kioskInForeground", r.inFront)
                .put("attached", r.attached)
                .put("screenOn", r.screenOn == null ? JSONObject.NULL : r.screenOn)
                .put("relaunched", r.relaunched)
                .put("foreground", front == null ? JSONObject.NULL : front)
                .put("foregroundActivity", frontActivity == null ? JSONObject.NULL : frontActivity));
    }

    /**
     * Start the kiosk Activity to open url (null: the start page). Through lockdown's
     * recall when lockdown is in the build (the accessibility-context start works from the
     * background), else from the service context. Returns how it was asked, or null when
     * it could not be. Never clears web storage or the cache.
     */
    private String relaunchKiosk(String url, long confirmMs) {
        session.restoreOnNextAttach(url);
        LockdownControl lockdown = core.services().find(LockdownControl.class);
        String how = null;
        if (lockdown != null) {
            try {
                // recall answers whether the kiosk is RESUMED, which a dark display never
                // allows; what is confirmed below is that an Activity appeared.
                lockdown.recall(0);
                how = "lockdown-recall";
            } catch (RuntimeException e) { how = null; }
        }
        if (how == null) how = session.bringToFront() ? "service-start" : null;
        if (how == null || confirmMs <= 0) return how;
        boolean appeared = MainThread.waitFor(() -> core.components().get(KioskHost.COMPONENT) instanceof KioskHost, confirmMs);
        return appeared ? how : how + "-unconfirmed";
    }

    /**
     * The kiosk is this device's front: it starts the window itself (webview.launchOnBoot),
     * or lockdown holds the device to it. Not the phone, and not a device whose window
     * opens only for a cast. Lockdown released (a person using Settings) is not held.
     */
    /** Whether a lost kiosk window is watched at all: launchOnBoot, or lockdown in the build. */
    static boolean couldBeKiosk(boolean launchOnBoot, boolean lockdownInBuild) {
        return launchOnBoot || lockdownInBuild;
    }

    private boolean isKiosk() {
        if ((Boolean) core.settings().get("webview.launchOnBoot")) return true;
        LockdownControl lockdown = core.services().find(LockdownControl.class);
        return lockdown != null && lockdown.locked();
    }

    /**
     * Runs on the payload loader's worker thread, which has no Looper. Nothing here
     * waits on the main thread: attaching to the Activity is posted there by the host.
     */
    @Override public void start() {
        Context shellContext = (Context) core.shell().context();
        // JVM tests boot every capability with no Android context: there is no kiosk to host.
        if (shellContext == null) return;
        context = shellContext;
        session.start(shellContext);
        running = true;
        lost = new LostApp(shellContext, session);
        lost.start();
        core.events().subscribe(toPage);
        core.notes().subscribe(noteClock);
        startedAt = System.currentTimeMillis();
        ConnectivityManager cm = (ConnectivityManager) shellContext.getSystemService(Context.CONNECTIVITY_SERVICE);
        if (cm != null) {
            cm.registerDefaultNetworkCallback(network);
            connectivity = cm;
        }
        final ScheduledExecutorService exec = Executors.newSingleThreadScheduledExecutor(r -> {
            Thread t = new Thread(r, "kiosk-relaunch");
            t.setDaemon(true);
            return t;
        });
        relaunchExec = exec;
        final KioskRelaunchWatchdog dog = new KioskRelaunchWatchdog(new KioskRelaunchWatchdog.Ops() {
            @Override public boolean isKiosk() { return WebViewHostCapability.this.isKiosk(); }
            @Override public boolean couldBeKiosk() {
                return WebViewHostCapability.couldBeKiosk((Boolean) core.settings().get("webview.launchOnBoot"),
                        core.services().find(LockdownControl.class) != null);
            }
            @Override public boolean closedOnPurpose() { return session.closedOnPurpose(); }
            @Override public KioskRelaunchPolicy.Hold hold(long absentSinceMs) {
                LockdownControl lockdown = core.services().find(LockdownControl.class);
                ScreenControl screen = core.services().find(ScreenControl.class);
                Context c = context;
                Boolean on = screen != null ? Boolean.valueOf(screen.isOn()) : session.displayOn();
                return KioskRelaunchPolicy.hold(lockdown == null ? null : lockdown.front(),
                        lockdown != null && lockdown.frontNotAllowed(),
                        c == null ? null : c.getPackageName(), session.lastLaunched(), session.lastLaunchAt(),
                        session.lastResumedAt(), on, session.keyguardShowing(), absentSinceMs, System.currentTimeMillis());
            }
            @Override public void clearRestore() { session.clearRestore(); }
            @Override public String restoreUrl() { return session.restoreUrl(); }
            @Override public String relaunch(String url) { return relaunchKiosk(url, RELAUNCH_CONFIRM_MS); }
            @Override public void log(String msg, String level, JSONObject data) {
                try { core.shell().note("KIOSK", msg + " " + data); } catch (Throwable ignored) { }
                dev.daysidestation.dayside.core.LogEvents.emit(msg, level, data);
            }
            @Override public String takeDrill() { return session.drill.take(System.currentTimeMillis()); }
        }, (r, delayMs) -> {
            try {
                ScheduledFuture<?> f = exec.schedule(r, delayMs, TimeUnit.MILLISECONDS);
                return () -> f.cancel(false);
            } catch (RejectedExecutionException stopped) {
                return () -> { };
            }
        }, System::currentTimeMillis);
        relaunch = dog;
        dog.start();
        // Hears the Activity that already exists (a payload swap leaves it up) and any later one.
        core.components().watch(KioskHost.COMPONENT, instance -> {
            if (!running) return;
            if (instance instanceof KioskHost) {
                // Each window its own binding: a window replaced before it was destroyed
                // cannot tear down the session its successor now holds.
                KioskHost h = (KioskHost) instance;
                h.attach(session.controllerFor(h));
                dog.onWindow(h);
            } else {
                // The Activity was destroyed; it already detached the session (or is about to).
                dog.onWindow(null);
            }
        });
        if (!(core.components().get(KioskHost.COMPONENT) instanceof KioskHost)) {
            if ((Boolean) core.settings().get("webview.launchOnBoot")) session.bringToFront();
            // No window at start either: the watchdog starts one if none appears in its grace.
            dog.onWindow(null);
        }
    }

    /** May be called twice, and while start() is still running. Does not wait on the main thread. */
    /** What the app does while the household has this device marked lost. */
    private LostApp lost;

    @Override public void stop() {
        running = false;
        if (lost != null) lost.stop();
        KioskRelaunchWatchdog dog = relaunch;
        if (dog != null) dog.stop();
        ScheduledExecutorService exec = relaunchExec;
        relaunchExec = null;
        if (exec != null) exec.shutdownNow();
        try { if (core != null) core.events().unsubscribe(toPage); } catch (Throwable ignored) { }
        try { if (core != null) core.notes().unsubscribe(noteClock); } catch (Throwable ignored) { }
        ConnectivityManager cm = connectivity;
        connectivity = null;
        try { if (cm != null) cm.unregisterNetworkCallback(network); } catch (Throwable ignored) { }
        try { if (session != null && context != null) session.shutdown(); } catch (Throwable ignored) { }
    }

    private void networkChanged(boolean connected) {
        try { core.events().publish("network", new JSONObject().put("connected", connected)); } catch (Exception ignored) { }
        if (connected) session.networkReturned();
    }
}
