package dev.daysidestation.dayside.cap.webviewhost;

import android.app.Activity;
import android.app.AlertDialog;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.graphics.Bitmap;
import android.graphics.Canvas;
import android.graphics.Color;
import android.graphics.PixelFormat;
import android.os.Handler;
import android.os.Looper;
import android.view.Gravity;
import android.view.KeyEvent;
import android.view.MotionEvent;
import android.view.View;
import android.view.ViewGroup;
import android.view.WindowManager;
import android.webkit.JavascriptInterface;
import android.webkit.PermissionRequest;
import android.webkit.RenderProcessGoneDetail;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.FrameLayout;
import android.widget.TextView;

import androidx.webkit.WebViewCompat;
import androidx.webkit.WebViewFeature;
import androidx.webkit.WebViewRenderProcess;
import androidx.webkit.WebViewRenderProcessClient;

import dev.daysidestation.dayside.api.KioskController;
import dev.daysidestation.dayside.api.KioskHost;
import dev.daysidestation.dayside.core.CoreContext;
import dev.daysidestation.dayside.core.MainThread;
import dev.daysidestation.dayside.core.Replies;
import dev.daysidestation.dayside.core.spi.AppLaunch;
import dev.daysidestation.dayside.core.spi.DeviceAdminAccess;
import dev.daysidestation.dayside.core.spi.KioskSurface;
import dev.daysidestation.dayside.core.spi.LockdownControl;
import dev.daysidestation.dayside.core.spi.MediaPinner;
import dev.daysidestation.dayside.core.spi.ScreenControl;
import dev.daysidestation.dayside.core.spi.VolumeControl;

import org.json.JSONArray;
import dev.daysidestation.dayside.core.spi.PianoKioskTools;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.security.SecureRandom;
import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;

/**
 * The payload side of the kiosk window: owns the WebView, the page bridge, the two
 * overlay layers and page-load recovery, and is driven by the shell's KioskActivity
 * through KioskController.
 *
 * Threading: a payload starts on a worker thread with no Looper, so nothing here
 * touches a view from start(). Everything that touches a view, a window or the WebView
 * runs on the main thread: the Activity calls the KioskController methods there, and
 * route handlers and the bridge reach in through ui.post / MainThread.call. Fields
 * read from other threads are volatile.
 */
final class KioskSession implements KioskController, KioskSurface, dev.daysidestation.dayside.core.spi.PageOpener {
    static final String KIOSK_ACTIVITY = "dev.daysidestation.dayside.cap.webviewhost.shell.KioskActivity";
    static final String DEFAULT_BACK_MODE = "reload";
    static final String NOT_CONFIGURED = "webview.startUrl is not set";

    @SuppressWarnings("deprecation")
    private static final int IMMERSIVE = View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY | View.SYSTEM_UI_FLAG_FULLSCREEN
            | View.SYSTEM_UI_FLAG_HIDE_NAVIGATION | View.SYSTEM_UI_FLAG_LAYOUT_STABLE
            | View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN | View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION;

    private final CoreContext core;
    private final Handler ui = new Handler(Looper.getMainLooper());
    private final LoadTracker loads = new LoadTracker();
    private final UnresponsiveTracker hung = new UnresponsiveTracker();
    /** Whether the document in the page was opened by a link from outside the app. */
    private final DocumentTrust trust = new DocumentTrust();
    /** What the shim spends on a token for its document. Never passed with a call. */
    private final String sessionKey = newToken();
    private final BridgeTokens tokens = new BridgeTokens(sessionKey);
    private final RendererLossPolicy rendererLosses = new RendererLossPolicy();
    private final NavigationPolicy.BounceGuard bounces = new NavigationPolicy.BounceGuard();
    /** webview.homeButton's debounce and the recall's own HOME, kept across WebView rebuilds. */
    private final HomePress homePress;
    /** Said once per payload: a WebView that cannot inject at document start gets no bridge. */
    private boolean bridgeUnavailableNoted;
    private final ExecutorService bridgeExec = Executors.newSingleThreadExecutor(r -> {
        Thread t = new Thread(r, "dayside-bridge");
        t.setDaemon(true);
        return t;
    });

    private volatile Context app;
    private volatile KioskHost host;
    private volatile BridgeDispatcher dispatcher;
    /** pinMedia's limit and its count of refusals, kept across WebView rebuilds. */
    private final PinGate pinGate = new PinGate(System::currentTimeMillis);
    private volatile OriginPolicy origins = OriginPolicy.fromSettings("", "");
    private volatile NavigationPolicy navigation = NavigationPolicy.of("");
    /** Null until a WebView has been built. */
    private volatile BridgeAvailability bridge;
    /** The renderer was ended on request (POST /kiosk/renderer/reset): not a crash to count. */
    private boolean resetRequested;
    private String shortcutLaunch;
    private volatile boolean resumed, rendererAlive, errorPage, keepScreenOn, immersive;
    private volatile String mainUrl = "", intendedUrl = "", loadedUrl = "", backMode = DEFAULT_BACK_MODE, lastLaunched;
    private volatile long pausedAt, lastLaunchAt;

    // Main thread only
    private volatile Activity activity;
    private FrameLayout root;
    private WebView web;
    private View customView;
    private WebChromeClient.CustomViewCallback customCallback;
    private boolean shimAtDocumentStart;
    private Runnable retry, loadDeadline;

    // The two overlay layers. Main thread only. What is wanted is kept apart from the
    // views, so a layer drawn inside the kiosk window comes back when the Activity does.
    private String overlayText = "";
    private String overlayUrl = "";
    private String overlayGravity;
    private TextView banner;            // text layer inside the kiosk window
    private TextView systemBanner;      // text layer in a window above other apps
    private WebView overlayWeb;         // web layer, in either place
    private boolean overlayWebOverApps;
    private String overlayWebUrl;
    private String overlayWebGravity;

    /** Opens a page, the first one signed in as the device's owner. Main thread only. */
    final OwnerPages ownerPages;
    /** The page's way to the station, set before each load. */
    private final StationProxy stationProxy;
    /** For a screen that moved to another address (webview.previousUrl). */
    private final AddressMove addressMove;

    private final OwnerConfirm ownerConfirm;

    KioskSession(CoreContext core) { this(core, System::currentTimeMillis); }

    /** The clock is for webview.homeButton's debounce; tests pass their own. */
    KioskSession(CoreContext core, java.util.function.LongSupplier clock) {
        this.core = core;
        this.clock = clock;
        this.homePress = new HomePress(clock);
        this.stationProxy = new StationProxy(ui, this::note);
        this.addressMove = new AddressMove(ui, this::note);
        this.ownerPages = new OwnerPages(core, ui, new OwnerPages.Pages() {
            @Override public void open(String url) { if (web != null) web.loadUrl(url); }
            @Override public void openIntended() { if (web != null && !errorPage) web.loadUrl(intendedUrl); }
            @Override public void reload() { if (web != null && !errorPage) web.reload(); }
            @Override public void clear() {
                if (web == null) return;
                web.loadUrl("about:blank");
                web.clearCache(true);
            }
            @Override public void note(String message) { KioskSession.this.note(message); }
        });
        this.ownerConfirm = new OwnerConfirm(() -> WebViewHostCapability.householdId(core), () -> core.services().find(
                dev.daysidestation.dayside.core.spi.IdentityConfirmation.class),
                dev.daysidestation.dayside.core.ProofStatement::signedAtNow, new OwnerConfirm.Page() {
            @Override public boolean ready() {
                return visibleKioskPage() && Boolean.FALSE.equals(lifecycleFacts().keyguardLocked);
            }
            @Override public boolean showing(String token) { return tokens.currentTopFrame(token); }
            @Override public void answer(JSONObject detail) { emit("confirmed", detail); }
        });
    }

    /** For the debounces of webview.homeButton and webview.keyActions. */
    private final java.util.function.LongSupplier clock;
    /** When each key in webview.keyActions last acted. Main thread only. */
    private final java.util.Map<String, Long> keyActedAt = new java.util.HashMap<>();

    void start(Context context) {
        app = context.getApplicationContext();
        try { app.registerComponentCallbacks(trims); } catch (Throwable t) { note("memory trims not watched: " + t); }
    }

    // ── lifecycle telemetry and relaunch support ─────────────────────────────

    /** The session closed its own window (Back, idle): the window going away is not a loss. */
    private volatile boolean closedOnPurpose;
    /** shutdown() has begun: a detach that follows is the payload stopping. */
    private volatile boolean stopping;

    /** Memory trims that say memory is short, as kiosk.lifecycle lines: a reclaim names itself. */
    private final android.content.ComponentCallbacks2 trims = new android.content.ComponentCallbacks2() {
        @Override public void onTrimMemory(int level) {
            if (!KioskLifecycleLog.worthLogging(level)) return;
            KioskLifecycleLog.Facts f = lifecycleFacts();
            f.trimLevel = level;
            lifecycle("trim", f);
        }
        @Override public void onConfigurationChanged(android.content.res.Configuration c) { }
        @Override public void onLowMemory() { }
    };

    /** What is known of the device at a lifecycle event. Each read on its own: one failing leaves the rest. */
    private KioskLifecycleLog.Facts lifecycleFacts() {
        KioskLifecycleLog.Facts f = new KioskLifecycleLog.Facts();
        Context c = app;
        try { f.frontPackage = frontPackage(); } catch (Throwable ignored) { }
        if (c != null) {
            try { f.screenOn = DeviceFacts.screenOn(c); } catch (Throwable ignored) { }
            try {
                android.app.KeyguardManager km = (android.app.KeyguardManager) c.getSystemService(Context.KEYGUARD_SERVICE);
                if (km != null) f.keyguardLocked = km.isKeyguardLocked();
            } catch (Throwable ignored) { }
            try {
                android.app.ActivityManager am = (android.app.ActivityManager) c.getSystemService(Context.ACTIVITY_SERVICE);
                if (am != null) {
                    android.app.ActivityManager.MemoryInfo mem = new android.app.ActivityManager.MemoryInfo();
                    am.getMemoryInfo(mem);
                    f.ramFreeMb = mem.availMem / (1024 * 1024);
                }
            } catch (Throwable ignored) { }
        }
        try { f.uptimeSec = android.os.SystemClock.elapsedRealtime() / 1000; } catch (Throwable ignored) { }
        return f;
    }

    private void lifecycle(String event, KioskLifecycleLog.Facts f) {
        try {
            JSONObject data = KioskLifecycleLog.event(event, f);
            note("lifecycle " + data);
            dev.daysidestation.dayside.core.LogEvents.emit("kiosk.lifecycle", KioskLifecycleLog.level(event), data);
        } catch (Throwable ignored) { }
    }

    /** True when the window last went away because this session closed it. */
    boolean closedOnPurpose() { return closedOnPurpose; }

    /**
     * The drill the next loss of the window belongs to (POST /kiosk/drill/loss). Kept apart
     * from closedOnPurpose on purpose: a drilled window is lost, not closed.
     */
    final KioskDrill.Mark drill = new KioskDrill.Mark();

    /** When a person last touched the window or pressed a key in it (0: not since this payload started). */
    private volatile long lastInputAt;

    /** Since the last touch or key in the window, or -1 when none. */
    long sinceInputMs(long nowMs) { long at = lastInputAt; return at == 0 ? -1 : Math.max(0, nowMs - at); }

    /** The task the kiosk Activity is in, or -1 when there is none. Any thread. */
    int kioskTaskId() {
        Activity a = activity;
        try { return a == null ? -1 : a.getTaskId(); } catch (Throwable t) { return -1; }
    }

    /** The page a relaunched kiosk opens: the one it was on (same origin as the start URL), else the start. */
    String restoreUrl() { return KioskRelaunchPolicy.restoreUrl(currentUrl(), startUrl()); }

    /**
     * The next Activity that attaches opens url in place of the start page, unless a load
     * asked for meanwhile is already waiting. Never clears storage or cache.
     */
    void restoreOnNextAttach(String url) {
        if (url == null || url.isEmpty()) return;
        pendingOpen.setRestore(url, System.currentTimeMillis());
    }

    /**
     * Forget the restore page. Posted to the main thread, so an attach already queued
     * there by the same Activity's arrival reads it first.
     */
    void clearRestore() { ui.post(pendingOpen::clearRestore); }

    /** The keyguard is showing; null when it cannot be read. */
    Boolean keyguardShowing() {
        Context c = app;
        try {
            android.app.KeyguardManager km = c == null ? null : (android.app.KeyguardManager) c.getSystemService(Context.KEYGUARD_SERVICE);
            return km == null ? null : km.isKeyguardLocked();
        } catch (Throwable t) { return null; }
    }

    /** The display is on; null when it cannot be read. */
    Boolean displayOn() {
        Context c = app;
        try { return c == null ? null : DeviceFacts.screenOn(c); } catch (Throwable t) { return null; }
    }

    /** When the kiosk Activity was last resumed (0: never in this payload). */
    private volatile long lastResumedAt;

    String lastLaunched() { return lastLaunched; }
    long lastLaunchAt() { return lastLaunchAt; }
    long lastResumedAt() { return lastResumedAt; }
    boolean rendererAlive() { return rendererAlive; }
    /** A kiosk Activity is attached to this session (its page may still be loading). */
    boolean hasActivity() { return host != null; }

    KioskHost host() { return host; }

    // ── settings ──────────────────────────────────────────────────────────────

    private String str(String key) { return (String) core.settings().get(key); }
    private int integer(String key) { return (Integer) core.settings().get(key); }
    private boolean bool(String key) { return (Boolean) core.settings().get(key); }

    private String startUrl() { return str("webview.startUrl").trim(); }

    /** The page to open for a URL: the same one, at this screen's new address if it moved. */
    private String moved(String url) { return AddressMove.now(url, str("webview.previousUrl"), startUrl()); }

    /** A setting another capability declares, or "" when that capability is not in this build. */
    private String foreign(String key) {
        try { return String.valueOf(core.settings().get(key)); }
        catch (dev.daysidestation.dayside.core.SettingsRegistry.UnknownSettingException notInThisBuild) { return ""; }
    }

    void note(String message) {
        if (core.shell() != null) core.shell().note("KIOSK", message);
    }

    private static String newToken() {
        byte[] b = new byte[16];
        new SecureRandom().nextBytes(b);
        StringBuilder s = new StringBuilder();
        for (byte x : b) s.append(String.format("%02x", x));
        return s.toString();
    }

    // ── one binding per kiosk window ──────────────────────────────────────────

    /** The binding handed to each window, so the same window is handed the same one. Guarded by itself. */
    private final java.util.Map<KioskHost, KioskWindowBinding> bindings = new java.util.WeakHashMap<>();

    private final KioskWindowBinding.Owner bindingOwner = new KioskWindowBinding.Owner() {
        @Override public KioskHost currentHost() { return host; }
        @Override public KioskHost publishedHost() {
            Object p = core.components().get(KioskHost.COMPONENT);
            return p instanceof KioskHost ? (KioskHost) p : null;
        }
        @Override public void stale(String event, KioskHost from) {
            try {
                JSONObject data = new JSONObject().put("event", event).put("hasHost", host != null);
                note("stale window ignored: " + event);
                dev.daysidestation.dayside.core.LogEvents.emit("kiosk.lifecycle.stale-ignored", "info", data);
            } catch (Throwable ignored) { }
        }
    };

    /**
     * What a kiosk window is attached to: this session, heard only while that window is
     * the session's host. Any thread.
     */
    KioskController controllerFor(KioskHost h) {
        synchronized (bindings) {
            KioskWindowBinding b = bindings.get(h);
            if (b == null) { b = new KioskWindowBinding(h, this, bindingOwner); bindings.put(h, b); }
            return b;
        }
    }

    // ── KioskController (main thread) ─────────────────────────────────────────

    @Override public void onHostAttached(KioskHost h) {
        KioskHost was = host;
        // A newer window took over before the old one went away (Android's HOME re-creating
        // the kiosk while the display is on). The old window's page is let go here, and the
        // new one comes back to the page it was on; the old window's own late stop and
        // destroy are not heard (KioskWindowBinding).
        if (was != null && was != h) {
            // A window the session closed itself (Back, idle close) is not come back to:
            // the new one opens as any fresh window does.
            if (!closedOnPurpose) {
                String url = restoreUrl();
                if (url != null && !url.isEmpty()) pendingOpen.setRestore(url, System.currentTimeMillis());
            }
            KioskLifecycleLog.Facts f = lifecycleFacts();
            f.cause = closedOnPurpose ? "closed-by-kiosk" : "replaced-by-new-window";
            lifecycle(closedOnPurpose ? "closed" : "replaced", f);
            releaseWindow();
        }
        host = h;
        closedOnPurpose = false;
        drill.attached();
        activity = (Activity) h.activity();
        root = new TouchRoot(activity);
        root.setBackgroundColor(Color.BLACK);
        banner = bannerView(activity);
        banner.setVisibility(View.GONE);
        root.addView(banner, new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.WRAP_CONTENT, Gravity.TOP));
        activity.setContentView(root);
        String mode = str("webview.backButton");
        backMode = KeyRouter.validBackMode(mode) ? mode : DEFAULT_BACK_MODE;
        buildWebView();
        applyWindowFlags();
        // The device file's decision; the Activity shows nothing over a lock screen until told.
        if (!LockScreenRule.apply(h, bool("webview.showWhenLocked"))) note("this shell cannot be told webview.showWhenLocked");
        // A link, or a load asked for with wait:false, that arrived with no window up is
        // why this Activity was opened: show it, under the id its caller was given.
        shortcutLaunch = null;
        // A relaunched window comes back to the page it was on; a link or load waiting
        // for this window still comes first. Either way this attach consumes the restore.
        String restore = pendingOpen.takeRestore(System.currentTimeMillis());
        if (!openPendingLink(false)) {
            trust.loadedByApp();
            String start = startUrl();
            if (start.isEmpty()) showNotConfigured(); else load(restore != null ? restore : start);
        }
        // A layer that was drawn inside the previous Activity's window is drawn again in this one.
        renderText();
        renderWeb();
        note("attached to the kiosk activity");
    }

    @Override public void onHostDetached() {
        // Why the window went: read before anything is torn down. The shell withdraws the
        // published Activity before it detaches on a destroy, so an Activity still
        // published is a detach without a destroy (a payload fault, or the payload stopping).
        if (!stopping) {
            KioskLifecycleLog.Facts f = lifecycleFacts();
            Activity a = activity;
            if (a != null) {
                try { f.finishing = a.isFinishing(); } catch (Throwable ignored) { }
                try { f.changingConfig = a.isChangingConfigurations(); } catch (Throwable ignored) { }
            }
            boolean destroyed = host == null || core.components().get(KioskHost.COMPONENT) != host;
            // Not destroyed: another payload's session took the window, or this one faulted.
            if (!destroyed) f.cause = "replaced-or-fault";
            if (closedOnPurpose) f.cause = "closed-by-kiosk";
            else if (drill.recent(System.currentTimeMillis()) != null) f.cause = "drill";
            lifecycle(destroyed ? "destroyed" : "detached", f);
        }
        releaseWindow();
    }

    /** Let go of the window's views and page. Main thread. */
    private void releaseWindow() {
        cancelRetry();
        cancelDeadline();
        destroyWebView();
        if (!overlayWebOverApps) removeOverlayWeb();
        root = null;
        banner = null;
        requestedCallPermissions.clear();
        activity = null;
        host = null;
        resumed = false;
    }

    @Override public void onHostVisible(boolean visible) {
        lifecycle(visible ? "visible" : "hidden", lifecycleFacts());
        if (web == null) return;
        // onPause does not stop JavaScript; it lets the WebView drop what it can while another app is in front.
        if (visible) {
            web.onResume();
        } else {
            if ("phone".equals(core.deviceId())) {
                clearCallRequests();
                notifyPhoneHidden();
            }
            web.onPause();
        }
    }

    private final PageHold hold = new PageHold();
    /** The hold's end, for the screen: what it added to the window goes with it. */
    private final Runnable holdOver = this::applyWindowFlags;
    private final Runnable comeBack = () -> {
        Context c = app;
        if (!resumed && hold.comesBack(System.currentTimeMillis(), closedOnPurpose, c != null && DeviceFacts.screenOn(c))) {
            note("held page brought back");
            bringToFront();
        }
    };

    /** Keeps the page up for that long (PageHold). Any thread. */
    void hold(int seconds) {
        hold.set(System.currentTimeMillis(), seconds);
        note("page hold " + seconds + " s");
        ui.post(() -> {
            touched();
            applyWindowFlags();
            ui.removeCallbacks(holdOver);
            if (seconds > 0) ui.postDelayed(holdOver, seconds * 1000L + 50);
        });
    }

    /** When something last happened in the window: a touch, a key, a page load, a page's own activity. Main thread. */
    private long lastActivityAt;
    /** When the page said a move began (-1: none in progress). Main thread. */
    private long moveSinceAt = -1;
    private final Runnable idleCheck = new Runnable() {
        @Override public void run() {
            if (!resumed || activity == null) return;
            int idleSec = 0;
            try { idleSec = (Integer) core.settings().get("webview.closeIdleSec"); } catch (RuntimeException ignored) { }
            if (idleSec <= 0) return;
            final int quietSec = idleSec;
            if (hold.on(System.currentTimeMillis())) { touched(); scheduleIdleCheck(); return; }
            boolean sound = soundPlaying();
            if (!IdleClose.due(System.currentTimeMillis(), lastActivityAt, idleSec, sound, IdleClose.Media.NONE, moveSinceAt)) {
                scheduleIdleCheck();
                return;
            }
            // Quiet by the clock: the page's media is asked before the window closes (never while it is starting).
            if (web == null) { closeWindow("idle " + idleSec + " s"); return; }
            web.evaluateJavascript(IdleClose.PROBE, answer -> {
                if (!resumed || activity == null) return;
                IdleClose.Media media = IdleClose.media(answer);
                if (media != IdleClose.Media.NONE) {
                    touched();
                    note("idle close held: page media " + media.name().toLowerCase(java.util.Locale.ROOT));
                    scheduleIdleCheck();
                    return;
                }
                if (IdleClose.due(System.currentTimeMillis(), lastActivityAt, quietSec, soundPlaying(), media, moveSinceAt)) {
                    closeWindow("idle " + quietSec + " s");
                    return;
                }
                scheduleIdleCheck();
            });
        }
    };

    private void scheduleIdleCheck() {
        ui.removeCallbacks(idleCheck);
        ui.postDelayed(idleCheck, IdleClose.CHECK_MS);
    }

    private boolean soundPlaying() {
        try {
            android.media.AudioManager am = activity == null ? null : (android.media.AudioManager) activity.getSystemService(Context.AUDIO_SERVICE);
            return am != null && am.isMusicActive();
        } catch (RuntimeException ignored) {
            return false;
        }
    }

    private void touched() { lastActivityAt = System.currentTimeMillis(); }

    /** The page said something happened (BridgeDispatcher "activity"); from the bridge thread. */
    private void pageActivity(IdleClose.Page kind, boolean on) {
        ui.post(() -> {
            touched();
            if (kind == IdleClose.Page.MOVE) {
                boolean was = moveSinceAt >= 0;
                moveSinceAt = on ? System.currentTimeMillis() : -1;
                if (was != on) note("page move " + (on ? "began" : "ended"));
            }
        });
    }

    /** Close the kiosk window; what is beneath it (the native home) is in front again. */
    private void closeWindow(String why) {
        Activity a = activity;
        if (a == null) return;
        note("window closed (" + why + ")");
        ui.removeCallbacks(idleCheck);
        closedOnPurpose = true;
        hold.end();
        a.finish();
    }

    @Override public void onHostResumed() {
        resumed = true;
        lastResumedAt = System.currentTimeMillis();
        touched();
        ui.removeCallbacks(idleCheck);
        ui.postDelayed(idleCheck, IdleClose.CHECK_MS);
        openPendingLink(true);
        applyWindowFlags();
        long now = System.currentTimeMillis();
        LockdownControl lc = core.services().find(LockdownControl.class);
        String from = lc == null ? null : lc.lastAway();
        if (from == null) from = lastLaunched;
        try {
            emit("resume", new JSONObject().put("awayMs", pausedAt == 0 ? 0 : now - pausedAt)
                    .put("from", from == null ? JSONObject.NULL : from));
        } catch (Exception ignored) { }
    }

    @Override public void onHostPaused() {
        resumed = false;
        ui.removeCallbacks(idleCheck);
        if (hold.on(System.currentTimeMillis())) { ui.removeCallbacks(comeBack); ui.postDelayed(comeBack, PageHold.RETURN_MS); }
        clearPortalFrames();
        pausedAt = System.currentTimeMillis();
        String to = pausedAt - lastLaunchAt < 3000 ? lastLaunched : null;
        try { emit("pause", new JSONObject().put("to", to == null ? JSONObject.NULL : to)); } catch (Exception ignored) { }
    }

    @Override public void onHostWindowFocus(boolean focused) {
        if (!focused && windowFocused) lifecycle("focus-lost", lifecycleFacts());
        windowFocused = focused;
        if (!focused) clearPortalFrames();
        if (focused) applyWindowFlags();
        try { core.events().publish("kiosk-focus", new JSONObject().put("focused", focused)); } catch (Exception ignored) { }
    }

    @Override public boolean onHostKey(Object keyEvent) {
        KeyEvent ev = (KeyEvent) keyEvent;
        int action = ev.getAction();
        if (action != KeyEvent.ACTION_DOWN && action != KeyEvent.ACTION_UP) return false;
        boolean down = action == KeyEvent.ACTION_DOWN;
        if (ev.getKeyCode() == KeyEvent.KEYCODE_BACK && customView != null) {
            if (!down) hideCustomView();
            return true;
        }
        touched();
        lastInputAt = System.currentTimeMillis();
        KeyRouter.Decision d = KeyRouter.route(ev.getKeyCode(), down, ev.getRepeatCount(), backMode,
                KeyRouter.parseIntercept(str("webview.interceptKeys")),
                KeyRouter.parseKeyActionsOrEmpty(str("webview.keyActions")));
        try {
            switch (d.kind) {
                case PASS: return false;
                case CONSUME: return true;
                case PAGE_KEY:
                    if (ev.getRepeatCount() == 0) emit("key", new JSONObject().put("code", d.code).put("action", d.action));
                    return true;
                case BACK_EVENT: emit("back", new JSONObject()); return true;
                case KEY_ACTION: keyAction(d.code, d.action); return true;
                case HISTORY:
                    // Not a kiosk: Back leaves the app once the page history is used up.
                    if ("phone".equals(core.deviceId()) && (errorPage && shortcutLaunch != null
                            || CallCapturePolicy.backCloses(shortcutLaunch, mainUrl, web != null && web.canGoBack()))) finishPhoneShortcut();
                    else if (web != null && web.canGoBack()) web.goBack();
                    else if (activity != null) { closedOnPurpose = true; activity.finish(); }
                    return true;
                case CLOSE:
                    closeWindow("Back");
                    return true;
                case HISTORY_STAY:
                    // A kiosk: Back steps back through the page history and stops at its start.
                    if (web != null && web.canGoBack()) web.goBack();
                    return true;
                case RELOAD:
                    if (web != null) {
                        String target = reloadTarget();
                        if (!target.isEmpty()) load(target);
                    }
                    return true;
                default: return false;
            }
        } catch (Exception e) {
            return true;
        }
    }

    @Override public void onHostNewIntent(Object intent) {
        boolean linkOpened = openPendingLink(true);
        Intent i = intent instanceof Intent ? (Intent) intent : null;
        homeIntent(i == null ? null : i.getAction(), i == null ? null : i.getCategories(), linkOpened);
    }

    /**
     * webview.homeButton, for one intent delivered to the running kiosk Activity. Only a
     * HOME intent (a Home press once the kiosk is the home app) does anything. Main thread.
     * Returns what was decided, for the tests.
     */
    HomePress.Kind homeIntent(String action, java.util.Collection<String> categories, boolean linkOpened) {
        String mode = str("webview.homeButton");
        HomePress.Kind kind = homePress.decide(action, categories, mode);
        if (kind == HomePress.Kind.NOT_HOME) return kind;
        String did = kind.name().toLowerCase(java.util.Locale.ROOT);
        try {
            if (linkOpened) {
                // A link that was waiting for the window was opened by this same intent; it stands.
                did = "link";
            } else if (kind == HomePress.Kind.RELOAD) {
                if (!homeActions.reloadStart()) did = "no-window";
            } else if (kind == HomePress.Kind.PAGE) {
                homeActions.pageEvent();
            }
        } catch (RuntimeException e) {
            did = "failed";
            note("home press failed: " + e);
        }
        note("home pressed: " + did + " (webview.homeButton=" + mode + ")");
        // What was done, never the page's address: the log store is read by people.
        try {
            JSONObject data = new JSONObject().put("action", did).put("mode", mode);
            dev.daysidestation.dayside.core.LogEvents.emit("kiosk.home-pressed", "failed".equals(did) ? "warn" : "info", data);
        } catch (Exception ignored) { }
        return kind;
    }

    /**
     * webview.keyActions, for the first press of a key it names. "start" loads the start
     * URL through the same path as a Home press in reload mode. Like a Home press, a key
     * acts once within HomePress.DEBOUNCE_MS (2 s) of the time it last acted: the
     * Shield's remote sends two Rewind keydowns about 180 ms apart for one press. Main
     * thread. Returns what was done, for the tests.
     */
    String keyAction(String code, String action) {
        long now = clock.getAsLong();
        Long last = keyActedAt.get(code);
        boolean debounced = last != null && now - last < HomePress.DEBOUNCE_MS;
        if (!debounced) keyActedAt.put(code, now);
        String did;
        try {
            if (debounced) did = "debounced";
            else if ("start".equals(action)) did = homeActions.reloadStart() ? "start" : "no-window";
            else did = "unknown";
        } catch (RuntimeException e) {
            did = "failed";
            note("key action failed: " + e);
        }
        note("key " + code + ": " + did + " (webview.keyActions)");
        // The key and what was done, never the page's address.
        try {
            JSONObject data = new JSONObject().put("key", code).put("action", did);
            dev.daysidestation.dayside.core.LogEvents.emit("kiosk.key-action", "failed".equals(did) ? "warn" : "info", data);
        } catch (Exception ignored) { }
        return did;
    }

    /** What a Home press does to the window. A seam: the JVM tests have no WebView. Main thread. */
    interface HomeActions {
        /** Load the start URL (or say it is not configured). False when there is no WebView. */
        boolean reloadStart();
        /** dayside:home to the page. */
        void pageEvent();
    }

    HomeActions homeActions = new HomeActions() {
        @Override public boolean reloadStart() {
            if (web == null) return false;
            String start = startUrl();
            if (start.isEmpty()) { showNotConfigured(); return true; }
            shortcutLaunch = null;
            trust.loadedByApp();
            load(start);
            return true;
        }
        @Override public void pageEvent() { emit("home", new JSONObject()); }
    };

    /** A Home key lockdown kept from Android: the same path as a HOME intent, never a link. */
    @Override public void homeKeyPressed() {
        homeIntent(HomePress.ACTION_MAIN, java.util.Collections.singleton(HomePress.CATEGORY_HOME), false);
    }

    @Override public void syntheticHomeAhead() { homePress.syntheticAhead(); }

    @Override public void syntheticHomeCancelled() { homePress.syntheticCancelled(); }

    // ── the WebView (main thread) ─────────────────────────────────────────────

    /**
     * RestrictedApi: androidx.webkit 1.6.1 ships addDocumentStartJavaScript and its
     * feature flag marked for library use only (1.7.0 and 1.8.0 mark them the same way).
     * The call is made only when the WebView reports the feature, inside a try, and the
     * evaluateJavascript path in PageClient covers a WebView or a library without it.
     */
    @android.annotation.SuppressLint({ "RestrictedApi", "SetJavaScriptEnabled" })
    private void buildWebView() {
        String station = core.shell() == null ? "" : core.shell().stationOrigin();
        WebView.setWebContentsDebuggingEnabled(station.isEmpty() && bool("webview.debugging"));
        origins = station.isEmpty() ? OriginPolicy.fromSettings(str("webview.bridgeOrigins"), startUrl())
                : OriginPolicy.fromSettings(station, station);
        navigation = station.isEmpty() ? NavigationPolicy.of(startUrl(), str("webview.allowedOrigins"), foreign("links.origins"))
                : NavigationPolicy.of(station);
        web = new WebView(activity);
        installPhoneShortcutListener(web);
        WebSettings s = web.getSettings();
        s.setUserAgentString(s.getUserAgentString() + " DaysideKiosk/1");
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setDatabaseEnabled(true);
        s.setMediaPlaybackRequiresUserGesture(false);
        s.setSupportMultipleWindows(false);
        s.setAllowFileAccess(false);
        s.setAllowContentAccess(false);
        s.setSafeBrowsingEnabled(false);
        s.setMixedContentMode(bool("webview.allowMixedContent")
                ? WebSettings.MIXED_CONTENT_COMPATIBILITY_MODE : WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        web.setRendererPriorityPolicy(WebView.RENDERER_PRIORITY_IMPORTANT, false);
        web.setBackgroundColor(Color.BLACK);
        web.setFocusable(true);
        web.setFocusableInTouchMode(true);
        web.setWebViewClient(new PageClient());
        web.setWebChromeClient(new ChromeClient(web));
        // The bridge exists only where its shim can be injected at document start, into
        // frames of an allowed origin. There is no fallback: evaluating the shim when a
        // load starts runs it in the outgoing document, whatever its origin.
        boolean supported = WebViewFeature.isFeatureSupported(WebViewFeature.DOCUMENT_START_SCRIPT);
        String refused = null;
        shimAtDocumentStart = false;
        if (!origins.rules().isEmpty() && supported) {
            try {
                WebViewCompat.addDocumentStartJavaScript(web, shim(), origins.rules());
                shimAtDocumentStart = true;
            } catch (Throwable t) {
                refused = String.valueOf(t);
            }
        }
        BridgeAvailability availability = BridgeAvailability.decide(!origins.rules().isEmpty(), supported, refused);
        bridge = availability;
        if (availability.available) {
            dispatcher = new BridgeDispatcher(tokens, origins, () -> mainUrl, new PageActions(), pinGate);
            // Visible to every frame of every page. It answers only to a token, and a
            // token is issued only for the key the document-start shim carries.
            web.addJavascriptInterface(new NativeBridge(dispatcher), BridgeScript.NATIVE_NAME);
        } else {
            dispatcher = null;
            if (!bridgeUnavailableNoted) {
                bridgeUnavailableNoted = true;
                note("page bridge unavailable: " + availability.reason);
            }
        }
        if (WebViewFeature.isFeatureSupported(WebViewFeature.WEB_VIEW_RENDERER_CLIENT_BASIC_USAGE)) {
            WebViewCompat.setWebViewRenderProcessClient(web, new WebViewRenderProcessClient() {
                @Override public void onRenderProcessUnresponsive(WebView view, WebViewRenderProcess renderer) {
                    long now = System.currentTimeMillis();
                    hung.unresponsive(now);
                    if (view != web || !hung.shouldTerminate(now, integer("recovery.rendererUnresponsiveSec"))) return;
                    note("renderer unresponsive past the limit; ending it");
                    hung.responsive();
                    if (!terminate(renderer)) rebuild("renderer unresponsive");
                }
                @Override public void onRenderProcessResponsive(WebView view, WebViewRenderProcess renderer) {
                    hung.responsive();
                }
            });
        }
        root.addView(web, 0, new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.MATCH_PARENT));
        web.requestFocus();
        rendererAlive = true;
        note("webview built; bridge=" + availability.state() + " origins=" + origins.rules()
                + " navigation=" + navigation.origins());
    }

    @android.annotation.SuppressLint("RestrictedApi")
    private void installPhoneShortcutListener(WebView view) {
        String origin = OriginPolicy.originOf(startUrl());
        if (!"phone".equals(core.deviceId()) || origin == null || !origin.startsWith("https://")
                || !WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER)
                || !WebViewFeature.isFeatureSupported(WebViewFeature.DOCUMENT_START_SCRIPT)) return;
        java.util.Set<String> site = java.util.Collections.singleton(origin);
        try {
            WebViewCompat.addWebMessageListener(view, "DaysidePhoneShortcut", site, (sender, message, source, mainFrame, reply) -> {
                if (sender != web || !resumed || !documentCommitted || errorPage) return;
                String requester = source.toString();
                if (("barcode-done".equals(message.getData()) || "barcode-beep".equals(message.getData()))
                        && CallCapturePolicy.allowsBarcode(startUrl(), committingUrl, requester, false)
                        && CallCapturePolicy.finishesBarcode(
                        core.deviceId(), startUrl(), shortcutLaunch, mainUrl, requester,
                        mainFrame, trust.openedFromOutside())) {
                    if ("barcode-done".equals(message.getData())) finishPhoneShortcut();
                    else PhoneShortcut.tone(KioskSession.this::note);
                }
                if ("call-exit".equals(message.getData()) && mainFrame
                        && CallCapturePolicy.allows(startUrl(), mainUrl, requester, false))
                    finishPhoneShortcut();
            });
            WebViewCompat.addDocumentStartJavaScript(view, PhoneShortcut.SCRIPT, site);
        } catch (RuntimeException unsupported) {
            note("phone shortcut completion bridge unavailable");
        }
    }

    private void notifyPhoneHidden() {
        if (web != null && !errorPage && origins.allows(mainUrl))
            web.evaluateJavascript(BridgeScript.event("hidden", "{}"), null);
    }

    private void finishPhoneShortcut() {
        if (activity == null || activity.isFinishing()) return;
        shortcutLaunch = null;
        notifyPhoneHidden();
        try {
            activity.startActivity(new Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_HOME)
                    .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
        } catch (RuntimeException unavailable) {
            activity.moveTaskToBack(true);
        }
        closedOnPurpose = true;
        activity.finish();
    }

    private volatile boolean windowFocused, documentCommitted;
    private String committingUrl;
    private final PortalPageInput portalVolume = new PortalPageInput();
    private final PortalPageInput portalKeyboard = new PortalPageInput();

    private boolean trustedKioskPage() {
        String start = OriginPolicy.originOf(startUrl());
        return !midiStopped && documentCommitted && rendererAlive && !errorPage && !trust.openedFromOutside()
                && start != null && start.equals(OriginPolicy.originOf(mainUrl)) && origins.allows(mainUrl);
    }

    private boolean visibleKioskPage() { return resumed && windowFocused && trustedKioskPage(); }

    private void clearPortalFrames() { portalVolume.clear(); portalKeyboard.clear(); }
    private void detachPortal() { portalVolume.detach(); portalKeyboard.detach(); }

    private dev.daysidestation.dayside.core.spi.InputLock inputLock() {
        return core.services().find(dev.daysidestation.dayside.core.spi.InputLock.class);
    }

    private boolean portalEnabled(boolean keyboard) {
        return "portal".equals(core.deviceId()) && core.capabilityNames().contains(keyboard ? "hid-input" : "volume-keys")
                && bool(keyboard ? "hid.enabled" : "volumeKeys.enabled");
    }

    java.util.function.Consumer<JSONObject> keyboardTarget() {
        if (!portalEnabled(true) || !visibleKioskPage()) return null;
        Object destination = portalKeyboard.target(inputLock(), tokens);
        return destination == null ? null : frame -> portalInput(true, frame, destination);
    }

    void portalVolume(JSONObject frame) {
        portalInput(false, frame, portalVolume.target(inputLock(), tokens));
    }

    private void portalInput(boolean keyboard, JSONObject frame, Object destination) {
        PortalPageInput page = keyboard ? portalKeyboard : portalVolume;
        if (!portalEnabled(keyboard) || !visibleKioskPage()) return;
        if (page.offer(destination, frame, inputLock(), tokens)) {
            final String event = keyboard ? "dayside:portalkeyboardready" : "dayside:portalvolumeready";
            ui.post(() -> {
                if (web != null && visibleKioskPage())
                    web.evaluateJavascript("window.dispatchEvent(new Event('" + event + "'))", null);
            });
        }
    }

    private volatile PianoPage pianoPage;
    private volatile boolean midiStopped;
    /** When the piano page last took from the bridge: a status poll or a frame read. 0 when never. */
    private volatile long pianoTakenAt;

    /** Carries the transport's frames into whichever page subscribed last. */
    private volatile dev.daysidestation.dayside.core.spi.PianoTransport.Listener transportFrames;

    private synchronized void detachPiano() { detachPiano(true); }

    /** {@code release}: stop what the page's transport calls started. False only when the same page re-subscribes. */
    private synchronized void detachPiano(boolean release) {
        if (pianoPage != null) {
            core.notes().unsubscribe(pianoPage);
            // The page is gone, so is whatever it was playing or recording: a reload, a
            // navigation or a renderer rebuild must never leave the piano playing.
            dev.daysidestation.dayside.core.spi.PianoTransport t = core.services().find(dev.daysidestation.dayside.core.spi.PianoTransport.class);
            if (t != null) {
                if (release) t.release(pianoPage.token);
                if (transportFrames != null) t.unlisten(transportFrames);
            }
        }
        transportFrames = null;
        pianoPage = null;
    }

    private synchronized String pianoCall(String token, String method, String arg) throws Exception {
        dev.daysidestation.dayside.core.spi.PianoOutput out = core.services().find(dev.daysidestation.dayside.core.spi.PianoOutput.class);
        if (midiStopped || !"piano".equals(core.deviceId()) || out == null || !origins.allows(mainUrl)
                || !BridgeDispatcher.pianoPath(mainUrl) || !tokens.topFrame(token)) return "";
        if ("pianoSubscribe".equals(method)) {
            // The same document subscribing again keeps its playback; a new one ends the old one's.
            detachPiano(pianoPage == null || !token.equals(pianoPage.token));
            pianoPage = new PianoPage(token, () -> ui.post(() -> {
                if (web != null && !errorPage && origins.allows(mainUrl) && BridgeDispatcher.pianoPath(mainUrl))
                    web.evaluateJavascript("window.dispatchEvent(new Event('dayside:midiready'))", null);
            }));
            core.notes().subscribe(pianoPage);
            dev.daysidestation.dayside.core.spi.PianoTransport transport = core.services().find(dev.daysidestation.dayside.core.spi.PianoTransport.class);
            if (transport != null) {
                transportFrames = pianoPage::offerFrame;
                transport.listen(transportFrames);
            }
            return "true";
        }
        if (pianoPage == null || !token.equals(pianoPage.token)) return "";
        switch (method) {
            case "pianoRead": pianoTakenAt = System.currentTimeMillis(); return pianoPage.drain();
            // The page is still here (the shim unsubscribes before every re-subscribe), so what
            // it plays keeps playing; navigation and teardown are what release it.
            case "pianoUnsubscribe": detachPiano(false); return "true";
            case "pianoStatus":
                pianoTakenAt = System.currentTimeMillis();
                JSONObject status = core.status().collect(dev.daysidestation.dayside.core.StatusBoard.Surface.FRAME, new JSONObject());
                JSONObject result = new JSONObject().put("type", "status");
                for (String key : new String[]{"speakerOk", "outVerified", "midiInOpen", "midiWriteOpen"})
                    if (status.opt(key) instanceof Boolean) result.put(key, status.getBoolean(key));
                return result.toString();
            case "pianoDoctor": case "pianoDoctorCheck": case "pianoDoctorFix": case "pianoMaintenance":
                return doctorCall(method, arg);
            case "pianoSend": return String.valueOf(PianoPage.send(out, arg));
            case "pianoSeq":
                return PianoPage.seq(core.services().find(dev.daysidestation.dayside.core.spi.PianoTransport.class), token, arg);
            default: return "";
        }
    }

    /** The page's view of the piano doctor. The doctor runs in midi-bridge, on its own thread. */
    private String doctorCall(String method, String arg) throws Exception {
        dev.daysidestation.dayside.core.spi.PianoDoctorAccess doctor = core.services().find(dev.daysidestation.dayside.core.spi.PianoDoctorAccess.class);
        if (doctor == null) return "";
        switch (method) {
            case "pianoDoctor": { JSONObject summary = doctor.summary(); return summary == null ? "" : summary.toString(); }
            case "pianoDoctorCheck": return String.valueOf(doctor.requestCheck("page"));
            case "pianoDoctorFix": {
                if (arg.length() > 256) return "false";
                JSONObject request = arg.isEmpty() ? new JSONObject() : new JSONObject(arg);
                String from = request.isNull("from") ? null : request.optString("from", null);
                return String.valueOf(doctor.requestFix("page", from, request.optBoolean("confirm", false)));
            }
            default: {
                if (arg.length() > 2048) return "";
                JSONObject request = new JSONObject(arg);
                doctor.maintenance(request.getString("event"), request.optJSONObject("detail"));
                return "true";
            }
        }
    }

    /** The piano doctor's last layer: is the piano page listening? */
    final dev.daysidestation.dayside.core.spi.PianoPageWitness pianoWitness = new dev.daysidestation.dayside.core.spi.PianoPageWitness() {
        @Override public State state() {
            boolean visible = "piano".equals(core.deviceId()) && visibleKioskPage() && BridgeDispatcher.pianoPath(mainUrl);
            long at = pianoTakenAt;
            return new State(visible, pianoPage != null, at == 0 ? -1 : System.currentTimeMillis() - at);
        }
        @Override public boolean resubscribe() {
            // The page's next status poll finds no subscription and makes a new one.
            detachPiano();
            return true;
        }
        @Override public boolean reload() {
            try { loadAccepted(reloadUrl()); return true; }
            catch (Exception e) { return false; }
        }
    };

    private String shim() {
        return BridgeScript.shim(sessionKey, core.payloadVersion(), core.deviceId(), WebViewHostCapability.pinMediaOffered(core),
                WebViewHostCapability.confirmOwnerOffered(core));
    }

    private void destroyWebView() {
        clearCallRequests();
        documentCommitted = false;
        detachPortal();
        detachPiano();
        hideCustomView();
        if (web == null) return;
        WebView old = web;
        web = null;
        dispatcher = null;
        rendererAlive = false;
        if (root != null) root.removeView(old);
        try { old.stopLoading(); old.removeJavascriptInterface(BridgeScript.NATIVE_NAME); old.destroy(); }
        catch (Throwable ignored) { }
    }

    /** Throw the WebView away and build another on the same URL. */
    private void rebuild(String reason) {
        if (activity == null) return;
        String url = reloadTarget();
        note("rebuilding the webview: " + reason);
        destroyWebView();
        buildWebView();
        if (url.isEmpty()) showNotConfigured(); else load(url);
    }

    private static boolean terminate(WebViewRenderProcess renderer) {
        try {
            return renderer != null
                    && WebViewFeature.isFeatureSupported(WebViewFeature.WEB_VIEW_RENDERER_TERMINATE)
                    && renderer.terminate();
        } catch (Throwable t) {
            return false;
        }
    }

    private String reloadTarget() {
        if (!errorPage && OriginPolicy.originOf(mainUrl) != null) return mainUrl;
        return intendedUrl.isEmpty() ? startUrl() : intendedUrl;
    }

    private static boolean isLocalPage(String url) {
        return url == null || url.startsWith("about:") || url.startsWith("data:");
    }

    // ── loading and recovery (main thread) ────────────────────────────────────

    /** Loads the page wanted now again. Main thread. */
    void openAgain() { if (web != null) load(intendedUrl); }

    private CompletableFuture<LoadTracker.Result> load(String url) { return load(url, loads.newLoadId()); }

    private CompletableFuture<LoadTracker.Result> load(String url, String loadId) {
        if (!navigation.allows(url)) return CompletableFuture.completedFuture(
                loads.refused(url, loadId, "origin_not_allowed", System.currentTimeMillis()));
        cancelRetry();
        intendedUrl = url;
        loadedUrl = url;
        errorPage = false;
        begunOffline = offline();
        final long gen = loads.begin(url, System.currentTimeMillis(), loadId);
        CompletableFuture<LoadTracker.Result> waiter = loads.waiter(gen);
        // The way to the station is set before the page asks for it.
        stationProxy.before(() -> addressMove.before(activity, str("webview.previousUrl"), startUrl(),
                () -> { if (web != null && url.equals(intendedUrl)) ownerPages.open(url); }));
        armDeadline(gen);
        return waiter;
    }

    /** A load that has not finished by the deadline is stopped and counted as a failure. */
    private void armDeadline(final long gen) {
        cancelDeadline();
        loadDeadline = () -> {
            LoadTracker.Result r = loads.timeout(gen, System.currentTimeMillis());
            if (r == null) return;
            if (web != null) web.stopLoading();
            afterSettle(r);
        };
        ui.postDelayed(loadDeadline, Math.max(1, integer("webview.loadTimeoutSec")) * 1000L);
    }

    private void cancelDeadline() {
        if (loadDeadline != null) { ui.removeCallbacks(loadDeadline); loadDeadline = null; }
    }

    private void afterSettle(LoadTracker.Result r) {
        if (r.ok) {
            errorPage = false;
            cancelRetry();
            return;
        }
        if ("superseded".equals(r.error)) return;
        // A page-initiated address that keeps failing is not retried for ever: the kiosk
        // goes back to its start page. Origin only in the log; a path can carry a token.
        if (RetryPolicy.abandonForStart(loads.failures(), intendedUrl, startUrl())) {
            note("giving up on a page that failed " + loads.failures() + " times in a row (origin "
                    + NavigationPolicy.originForLog(intendedUrl) + "); loading the start page");
            trust.loadedByApp();
            load(startUrl());
            return;
        }
        long delay = RetryPolicy.delayMs(loads.failures(), integer("recovery.reloadOnPageFailureSec"),
                integer("recovery.maxRetrySec"));
        note("load failed: " + r.error + " url=" + r.url + " retryInMs=" + delay);
        showErrorPage(r.url, r.error, delay);
        if (delay >= 0) {
            retry = () -> { if (web != null && !intendedUrl.isEmpty()) load(intendedUrl); };
            ui.postDelayed(retry, delay);
        }
    }

    private void cancelRetry() {
        if (retry != null) { ui.removeCallbacks(retry); retry = null; }
    }

    private void showErrorPage(String url, String error, long retryInMs) {
        errorPage = true;
        if (web != null) web.loadDataWithBaseURL(null, ErrorPage.html(url, error, retryInMs), "text/html", "utf-8", null);
    }

    /** No start URL: say so on the screen. GET /kiosk/status reports ready:false with the reason. */
    private void showNotConfigured() {
        errorPage = true;
        note(NOT_CONFIGURED);
        if (web != null) web.loadDataWithBaseURL(null, ErrorPage.notConfigured(core.deviceId()), "text/html", "utf-8", null);
    }

    /** The load in hand began with no network. Main thread. */
    private boolean begunOffline;

    /** No network at all. False when it cannot be asked, so nothing is reloaded on a guess. */
    private boolean offline() {
        try {
            Context c = app;
            android.net.ConnectivityManager cm = c == null ? null
                    : (android.net.ConnectivityManager) c.getSystemService(Context.CONNECTIVITY_SERVICE);
            return cm != null && cm.getActiveNetwork() == null;
        } catch (Throwable t) {
            return false;
        }
    }

    /** From the connectivity callback. */
    void networkReturned() {
        ui.post(() -> {
            if (web == null || intendedUrl.isEmpty()) return;
            if (RetryPolicy.reloadOnNetworkReturn(bool("recovery.reloadOnNetworkReturn"), loads.state(), begunOffline, documentCommitted)) {
                note("network returned; loading the page again (it had " + (begunOffline ? "begun with no network" : "failed") + ")");
                load(intendedUrl);
            }
        });
    }

    private final class PageClient extends WebViewClient {
        @Override public void onPageStarted(WebView view, String url, Bitmap favicon) {
            touched();
            if (view != web) return;
            documentCommitted = false;
            clearCallRequests();
            committingUrl = url;
            detachPiano();
            detachPortal();
            mainUrl = url;
            if (isLocalPage(url)) return;
            // The second line of the navigation rule: a main-frame load that got past
            // shouldOverrideUrlLoading (a redirect, a form post) is stopped here.
            if (!navigation.allows(url)) {
                note("stopped a main-frame load outside the allowed origins: " + NavigationPolicy.originForLog(url));
                view.stopLoading();
                String start = startUrl();
                if (bounces.stoppedAndGiveUp(System.currentTimeMillis())) {
                    // The start page itself keeps leading away. Reloading it at once would
                    // loop at the speed of the network. The load is settled as failed, so
                    // the local error page shows and the usual retry, with its doubling
                    // delay, is all that follows.
                    String why = "this page leads to " + NavigationPolicy.originForLog(url)
                            + ", which is not in webview.allowedOrigins";
                    note("the start page keeps leading outside the allowed origins; slowing down. "
                            + "Add the origin to webview.allowedOrigins if it is meant to be reached");
                    cancelDeadline();
                    intendedUrl = start;
                    LoadTracker.Result failed = loads.stopped(why, System.currentTimeMillis());
                    if (failed != null) afterSettle(failed);
                    else showErrorPage(start, why, -1);
                    return;
                }
                if (!start.isEmpty() && navigation.allows(start)) { trust.loadedByApp(); load(start); }
                return;
            }
            mainUrl = url;
            // A new document: the tokens of the ones before it stop working.
            tokens.navigated();
            // A navigation the page started itself is tracked too, so its failure gets the same recovery.
            if (loads.state() != LoadTracker.State.LOADING) {
                intendedUrl = url;
                errorPage = false;
                armDeadline(loads.begin(url, System.currentTimeMillis()));
            }
            loads.started(url);
        }

        @Override public void onPageCommitVisible(WebView view, String url) {
            if (view == web && url != null && url.equals(committingUrl) && origins.allows(url) && origins.allows(mainUrl))
                documentCommitted = true;
        }

        @Override public void onPageFinished(WebView view, String url) {
            if (view != web || isLocalPage(url)) return;
            // Counted only for the load whose start was seen: the finish of a load that
            // was superseded must not settle the one that replaced it.
            LoadTracker.Result r = loads.finished(System.currentTimeMillis(), url);
            if (r == null) return;
            if (r.ok) bounces.settled();
            cancelDeadline();
            afterSettle(r);
        }

        @Override public void doUpdateVisitedHistory(WebView view, String url, boolean isReload) {
            // Also fires for history.pushState, which onPageStarted does not see.
            if (view == web) {
                mainUrl = url;
                if (!origins.allows(url) || !BridgeDispatcher.pianoPath(url)) detachPiano();
            }
        }

        @Override public void onReceivedError(WebView view, WebResourceRequest request, WebResourceError error) {
            if (view == web && request.isForMainFrame()) {
                loads.mainFrameError(error.getErrorCode() + " " + error.getDescription());
            }
        }

        @Override public void onReceivedHttpError(WebView view, WebResourceRequest request, WebResourceResponse response) {
            if (view == web && request.isForMainFrame() && response.getStatusCode() >= 400) {
                loads.mainFrameError("http " + response.getStatusCode());
            }
        }

        @Override public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
            String scheme = request.getUrl().getScheme();
            boolean http = "http".equalsIgnoreCase(scheme) || "https".equalsIgnoreCase(scheme);
            if (!http) {
                note("blocked a non-http navigation: " + scheme);
                return true;   // true = do not load. intent:, market:, tel: never leave the page this way.
            }
            // The main frame goes only to the start origin and the origins this device
            // adds. Frames inside the page are not held to this: it embeds media from elsewhere.
            if (request.isForMainFrame() && !navigation.allows(String.valueOf(request.getUrl()))) {
                note("refused a main-frame navigation outside the allowed origins: "
                        + NavigationPolicy.originForLog(String.valueOf(request.getUrl())));
                return true;
            }
            // A tap on a link inside the page is the user asking; a script's redirect is not.
            if (request.isForMainFrame()) trust.pageNavigated(request.hasGesture());
            return false;
        }

        @Override public boolean onRenderProcessGone(WebView view, RenderProcessGoneDetail detail) {
            if (view != web) return true;   // a WebView already replaced
            long now = System.currentTimeMillis();
            rendererAlive = false;
            loads.rendererGone(now);
            cancelDeadline();
            cancelRetry();
            boolean requested = resetRequested;
            resetRequested = false;
            // A reset that was asked for is not a crash. A crash is counted, and one that
            // follows the last within the window is slowed down: a page that kills its
            // renderer each time it loads must not be reloaded at once for ever.
            RendererLossPolicy.Action action = requested ? new RendererLossPolicy.Action(0, 0, false)
                    : rendererLosses.lost(now, integer("recovery.reloadOnPageFailureSec"), integer("recovery.maxRetrySec"));
            note("renderer gone, crashed=" + detail.didCrash() + (requested ? " (reset requested)"
                    : " lossesInARow=" + action.count + " reloadInMs=" + action.delayMs));
            // Every WebView in the process may share that renderer; the web overlay is rebuilt too.
            if (overlayWeb != null) { removeOverlayWeb(); renderWeb(); }
            if (activity == null) return true;
            final String url = reloadTarget();
            destroyWebView();
            buildWebView();
            if (url.isEmpty()) {
                showNotConfigured();
            } else if (action.delayMs <= 0) {
                load(url);
            } else {
                intendedUrl = url;
                showErrorPage(url, "the page's renderer was lost " + action.count + " times in a row", action.delayMs);
                retry = () -> { if (web != null && !intendedUrl.isEmpty()) load(intendedUrl); };
                ui.postDelayed(retry, action.delayMs);
            }
            return true;                     // handled: do not kill the app
        }
    }

    private static final int CALL_PERMISSIONS = 9342;
    private final List<String> requestedCallPermissions = new ArrayList<>();
    private final List<PermissionRequest> callRequests = new ArrayList<>();

    private boolean callPage(PermissionRequest request) {
        if (activity == null || web == null || errorPage || !origins.allows(mainUrl)) return false;
        return CallCapturePolicy.mayAsk(startUrl(), web.getUrl(), String.valueOf(request.getOrigin()),
                trust.openedFromOutside(), request.getResources());
    }

    /** A request for the microphone alone, from a page that {@code webview.micPages} names. */
    private boolean micPage(PermissionRequest request) {
        if (web == null || errorPage || !resumed || !CallCapturePolicy.microphoneOnly(request.getResources())
                || !MicPages.allows(str("webview.micPages"), startUrl(), loadedUrl, web.getUrl(),
                        String.valueOf(request.getOrigin()), trust.openedFromOutside())) return false;
        boolean held = holds(android.Manifest.permission.RECORD_AUDIO);
        if (!held) note("no microphone for a call: the app lacks RECORD_AUDIO");
        return held;
    }

    private void clearCallRequests() {
        List<PermissionRequest> canceled = new ArrayList<>(callRequests);
        callRequests.clear();
        for (PermissionRequest request : canceled) request.deny();
    }

    private void handleCallRequest(PermissionRequest request) {
        if (!callPage(request)) { request.deny(); return; }
        List<String> missing = new ArrayList<>();
        for (String resource : request.getResources()) {
            String permission = CallCapturePolicy.permission(resource);
            if (permission != null && !holds(permission)) missing.add(permission);
        }
        if (missing.isEmpty()) { finishCallRequest(request); return; }
        callRequests.add(request);
        if (!requestedCallPermissions.isEmpty()) return;
        requestedCallPermissions.addAll(missing);
        activity.requestPermissions(missing.toArray(new String[0]), CALL_PERMISSIONS);
    }

    private void finishCallRequest(PermissionRequest request) {
        List<String> allowed = new ArrayList<>();
        if (callPage(request)) {
            for (String resource : request.getResources()) {
                String permission = CallCapturePolicy.permission(resource);
                if (permission != null && holds(permission)) allowed.add(resource);
            }
        }
        if (allowed.isEmpty()) request.deny(); else request.grant(allowed.toArray(new String[0]));
    }

    @Override public void onHostPermissionsResult(int code) {
        if (code != CALL_PERMISSIONS || requestedCallPermissions.isEmpty()) return;
        List<String> attempted = new ArrayList<>(requestedCallPermissions);
        requestedCallPermissions.clear();
        List<PermissionRequest> requests = new ArrayList<>(callRequests);
        callRequests.clear();
        boolean denied = false;
        for (PermissionRequest request : requests) {
            boolean needsAnotherPrompt = false;
            boolean requestDenied = false;
            if (callPage(request)) {
                for (String resource : request.getResources()) {
                    String permission = CallCapturePolicy.permission(resource);
                    if (permission != null && !holds(permission)) {
                        if (attempted.contains(permission)) requestDenied = true;
                        else needsAnotherPrompt = true;
                    }
                }
            }
            denied |= requestDenied;
            if (needsAnotherPrompt && !requestDenied) handleCallRequest(request); else finishCallRequest(request);
        }
        if (denied && activity != null) {
            new AlertDialog.Builder(activity).setTitle("Allow camera or microphone")
                    .setMessage("Open Permissions in this app’s settings, switch on the camera or microphone, then come back. The barcode scanner starts again by itself.")
                    .setNegativeButton("Close", null)
                    .setPositiveButton("App settings", (dialog, which) -> activity.startActivity(new Intent(
                            android.provider.Settings.ACTION_APPLICATION_DETAILS_SETTINGS,
                            android.net.Uri.fromParts("package", app.getPackageName(), null)))).show();
        }
    }

    private final class ChromeClient extends WebChromeClient {
        private final WebView owner;

        ChromeClient(WebView owner) { this.owner = owner; }

        @Override public void onPermissionRequestCanceled(PermissionRequest request) {
            callRequests.remove(request);
        }

        @Override public void onPermissionRequest(PermissionRequest request) {
            if (owner != web) { request.deny(); return; }
            if (micPage(request)) { request.grant(request.getResources()); return; }
            if (bool("webview.callPermissions")) {
                if (resumed) handleCallRequest(request); else request.deny();
                return;
            }
            if (!origins.allows(String.valueOf(request.getOrigin()))) {
                note("denied a media request from " + request.getOrigin());
                request.deny();
                return;
            }
            // A document a link from outside the app opened (one without the install key)
            // gets neither, whatever the settings say: see DocumentTrust.
            boolean outside = trust.openedFromOutside();
            List<String> grant = new ArrayList<>();
            for (String res : request.getResources()) {
                if (PermissionRequest.RESOURCE_AUDIO_CAPTURE.equals(res) && DocumentTrust.mayCapture(true,
                        bool("webview.allowMic"), holds(android.Manifest.permission.RECORD_AUDIO), outside)) grant.add(res);
                if (PermissionRequest.RESOURCE_VIDEO_CAPTURE.equals(res) && DocumentTrust.mayCapture(true,
                        bool("webview.allowCamera"), holds(android.Manifest.permission.CAMERA), outside)) grant.add(res);
            }
            if (grant.isEmpty()) {
                note("media request not granted: " + java.util.Arrays.toString(request.getResources())
                        + (outside ? " (the page was opened by a link without the install key)" : ""));
                request.deny();
            } else {
                request.grant(grant.toArray(new String[0]));
            }
        }

        @Override public void onShowCustomView(View view, CustomViewCallback callback) {
            if (customView != null || root == null) { callback.onCustomViewHidden(); return; }
            customView = view;
            customCallback = callback;
            root.addView(view, new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT,
                    ViewGroup.LayoutParams.MATCH_PARENT));
            if (web != null) web.setVisibility(View.GONE);
        }

        @Override public void onHideCustomView() { hideCustomView(); }
    }

    private boolean holds(String permission) {
        Context c = app;
        return c != null && c.checkSelfPermission(permission) == PackageManager.PERMISSION_GRANTED;
    }

    private void hideCustomView() {
        if (customView == null) return;
        if (root != null) root.removeView(customView);
        customView = null;
        if (web != null) web.setVisibility(View.VISIBLE);
        WebChromeClient.CustomViewCallback cb = customCallback;
        customCallback = null;
        if (cb != null) try { cb.onCustomViewHidden(); } catch (Throwable ignored) { }
    }

    private final class TouchRoot extends FrameLayout {
        TouchRoot(Context c) { super(c); }

        @Override public boolean dispatchTouchEvent(MotionEvent ev) {
            if (ev.getActionMasked() == MotionEvent.ACTION_DOWN) { touched(); lastInputAt = System.currentTimeMillis(); }
            return super.dispatchTouchEvent(ev);
        }
    }

    @SuppressWarnings("deprecation")
    private void applyWindowFlags() {
        if (activity == null) return;
        if (keepScreenOn || hold.on(System.currentTimeMillis())) activity.getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        else activity.getWindow().clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        boolean full = immersive || Boolean.TRUE.equals(core.settings().get("webview.immersive"));
        activity.getWindow().getDecorView().setSystemUiVisibility(full ? IMMERSIVE : View.SYSTEM_UI_FLAG_VISIBLE);
        activity.setRequestedOrientation(orientation(String.valueOf(core.settings().get("webview.orientation"))));
    }

    /** webview.orientation as the Activity's requested orientation. */
    static int orientation(String setting) {
        if ("landscape".equals(setting)) return android.content.pm.ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE;
        if ("portrait".equals(setting)) return android.content.pm.ActivityInfo.SCREEN_ORIENTATION_SENSOR_PORTRAIT;
        return android.content.pm.ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED;
    }

    /** webview.immersive or webview.orientation changed. */
    void applyWindowSettings() { ui.post(this::applyWindowFlags); }

    // ── the page bridge ───────────────────────────────────────────────────────

    /** The object addJavascriptInterface exposes. Runs on the WebView's bridge thread. */
    private final class NativeBridge {
        private final BridgeDispatcher owner;
        NativeBridge(BridgeDispatcher owner) { this.owner = owner; }

        /**
         * The shim's first call: its key for a token that belongs to the calling document,
         * and whether that document is the top frame ("top") or a frame.
         */
        @JavascriptInterface public String open(String key, String frame) {
            BridgeDispatcher d = dispatcher;
            return d != owner ? "" : owner.open(key, frame);
        }

        @JavascriptInterface public String call(String token, String method, String arg) {
            BridgeDispatcher d = dispatcher;
            return d != owner ? "" : owner.call(token, method, arg);
        }
    }

    /** What an accepted bridge call does. Reads answer inline; actions run on the bridge executor. */
    private final class PageActions implements BridgeDispatcher.Actions {
        @Override public String piano(String token, String method, String arg) throws Exception {
            if (PianoToolCalls.supports(method)) {
                if (!"piano".equals(core.deviceId()) || !visibleKioskPage() || !tokens.currentTopFrame(token)
                        || !BridgeDispatcher.pianoPath(mainUrl)) return "";
                return PianoToolCalls.call(core.services(), method, arg);
            }
            return pianoCall(token, method, arg);
        }
        @Override public String portal(String token, String method) {
            boolean keyboard = method.startsWith("portalKeyboard");
            PortalPageInput page = keyboard ? portalKeyboard : portalVolume;
            if (!"portal".equals(core.deviceId()) || !trustedKioskPage() || !tokens.currentTopFrame(token)) return "";
            if (method.endsWith("Unsubscribe")) { page.detach(token); return "true"; }
            if (!portalEnabled(keyboard)) return "";
            if (method.endsWith("Subscribe")) { page.attach(token); return "true"; }
            return visibleKioskPage() ? page.read(token, inputLock()) : "";
        }

        @Override public String capabilitiesJson() { return new JSONArray(core.capabilityNames()).toString(); }

        @Override public void activity(IdleClose.Page kind, boolean on) { pageActivity(kind, on); }

        @Override public boolean launch(String json) {
            AppLaunch launcher = core.services().find(AppLaunch.class);
            if (launcher == null) return false;
            final JSONObject request;
            try { request = new JSONObject(json); } catch (Exception e) { return false; }
            if (launcher.check(request) != null) return false;
            bridgeExec.execute(() -> launcher.launch(request));
            return true;
        }

        @Override public boolean screen(boolean on) {
            ScreenControl screen = core.services().find(ScreenControl.class);
            if (screen == null || (!on && !screen.canTurnOff())) return false;
            bridgeExec.execute(() -> screen.setOn(on, 3000));
            return true;
        }

        @Override public void restartApp() { restartPayloadSoon(); }

        @Override public boolean reboot() {
            DeviceAdminAccess admin = core.services().find(DeviceAdminAccess.class);
            if (admin == null || !admin.isOwner()) return false;
            bridgeExec.execute(admin::reboot);
            return true;
        }

        @Override public void setBackMode(String mode) { backMode = mode; }

        @Override public String volumeJson(int stream) {
            VolumeControl volume = core.services().find(VolumeControl.class);
            return volume == null ? "{}" : volume.read(stream).toString();
        }

        @Override public boolean confirmOwner(String token, String json) { return ownerConfirm.ask(token, json); }

        @Override public boolean canPinMedia() {
            MediaPinner pinner = core.services().find(MediaPinner.class);
            return pinner != null && pinner.canPin();
        }

        /**
         * On the WebView's bridge thread: the launcher's pin dialog is asked for here and
         * the answer is whether it was. Nothing about the request is logged but the
         * outcome, which media-service notes.
         */
        @Override public JSONObject pinMedia(String contentId, String label) {
            MediaPinner pinner = core.services().find(MediaPinner.class);
            return pinner == null ? null : pinner.pin(contentId, label);
        }
    }

    /**
     * After a short delay, so the HTTP response or the bridge call returns before the
     * payload stops. On its own thread: the bridge executor is shut down by stop().
     */
    void restartPayloadSoon() {
        Thread t = new Thread(() -> {
            try { Thread.sleep(300); } catch (InterruptedException ignored) { }
            String answer = core.shell().requestPayloadRestart();
            note("payload restart requested: " + answer);
        }, "dayside-kiosk-restart");
        t.setDaemon(true);
        t.start();
    }

    /** Dispatch dayside:<name> to the page, when the page is one the bridge serves. */
    void emit(String name, JSONObject detail) {
        final String js = BridgeScript.event(name, detail.toString());
        ui.post(() -> { if (web != null && !errorPage && origins.allows(mainUrl)) web.evaluateJavascript(js, null); });
    }

    /** webview.showWhenLocked changed: tell the Activity, when there is one. Any thread. */
    void applyLockScreen() {
        ui.post(() -> { if (host != null) LockScreenRule.apply(host, bool("webview.showWhenLocked")); });
    }

    /** Called from the capability's stop(), on any thread. Does not wait for the main thread. */
    void shutdown() {
        stopping = true;
        try { Context c = app; if (c != null) c.unregisterComponentCallbacks(trims); } catch (Throwable ignored) { }
        detachPortal();
        synchronized (this) { midiStopped = true; detachPiano(); }
        bridgeExec.shutdown();
        ui.post(() -> {
            overlayText = "";
            overlayUrl = "";
            renderText();
            renderWeb();
        });
        // Never attach(null): this stop() may land after the next payload's session has
        // attached, and an unconditional detach would take that one's window away. The
        // host compares on the main thread and detaches only this session. The Activity
        // is asked for through the shell and not read from `host`, which only the main
        // thread writes.
        Object published = core.components().get(KioskHost.COMPONENT);
        KioskHost h = published instanceof KioskHost ? (KioskHost) published : host;
        if (h != null) try { h.detach(controllerFor(h)); } catch (Throwable t) { note("detach failed: " + t); }
    }

    // ── the overlay layers (main thread) ──────────────────────────────────────

    private static TextView bannerView(Context c) {
        TextView t = new TextView(c);
        t.setBackgroundColor(Color.argb(220, 160, 0, 0));
        t.setTextColor(Color.WHITE);
        t.setTextSize(22);
        t.setGravity(Gravity.CENTER);
        t.setPadding(24, 24, 24, 24);
        return t;
    }

    private boolean mayDrawOverApps() {
        Context c = app;
        try { return c != null && android.provider.Settings.canDrawOverlays(c); } catch (Throwable t) { return false; }
    }

    private WindowManager windows() {
        Context c = app;
        return c == null ? null : (WindowManager) c.getSystemService(Context.WINDOW_SERVICE);
    }

    /** A window above other apps that never takes focus or touch. */
    private static WindowManager.LayoutParams overAppsWindow(int height, int gravity) {
        WindowManager.LayoutParams p = new WindowManager.LayoutParams(
                WindowManager.LayoutParams.MATCH_PARENT, height,
                WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY,
                WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE | WindowManager.LayoutParams.FLAG_NOT_TOUCHABLE
                        | WindowManager.LayoutParams.FLAG_LAYOUT_IN_SCREEN | WindowManager.LayoutParams.FLAG_HARDWARE_ACCELERATED,
                PixelFormat.TRANSLUCENT);
        p.gravity = gravity;
        return p;
    }

    /**
     * Draw the text layer as wanted. Above other apps when the SYSTEM_ALERT_WINDOW appop
     * is granted (the arcade message must be readable over a launched app), inside the
     * kiosk window otherwise. Returns whether the text is on screen.
     */
    private boolean renderText() {
        WindowManager wm = windows();
        if (systemBanner != null) {
            if (wm != null) try { wm.removeView(systemBanner); } catch (Exception ignored) { }
            systemBanner = null;
        }
        if (banner != null) { banner.setText(""); banner.setVisibility(View.GONE); }
        if (overlayText.isEmpty()) return false;
        if (wm != null && mayDrawOverApps()) {
            try {
                TextView t = bannerView(app);
                t.setText(overlayText);
                wm.addView(t, overAppsWindow(WindowManager.LayoutParams.WRAP_CONTENT, Gravity.TOP));
                systemBanner = t;
                return true;
            } catch (Throwable e) {
                note("text overlay window failed: " + e);
            }
        }
        if (banner == null) return false;
        banner.setText(overlayText);
        banner.setVisibility(View.VISIBLE);
        banner.bringToFront();
        return true;
    }

    private void removeOverlayWeb() {
        WebView old = overlayWeb;
        if (old == null) return;
        overlayWeb = null;
        try {
            if (overlayWebOverApps) {
                WindowManager wm = windows();
                if (wm != null) wm.removeView(old);
            } else if (old.getParent() instanceof ViewGroup) {
                ((ViewGroup) old.getParent()).removeView(old);
            }
        } catch (Throwable ignored) { }
        try { old.stopLoading(); old.destroy(); } catch (Throwable ignored) { }
        overlayWebOverApps = false;
        overlayWebUrl = null;
        overlayWebGravity = null;
    }

    /**
     * Draw the web layer as wanted: a second, transparent WebView that never takes focus
     * or touch and has no page bridge. Above other apps when the appop is granted, so a
     * countdown shows over a launched game; inside the kiosk window otherwise. It fills
     * the screen, because the countdown page places itself in screen coordinates;
     * gravity names the edge the window is anchored to. Returns whether it is on screen.
     */
    @android.annotation.SuppressLint("SetJavaScriptEnabled")
    private boolean renderWeb() {
        if (!navigation.allows(overlayUrl)) { removeOverlayWeb(); return false; }
        boolean same = overlayWeb != null && overlayUrl.equals(overlayWebUrl)
                && (overlayGravity == null ? overlayWebGravity == null : overlayGravity.equals(overlayWebGravity));
        if (same && (overlayWebOverApps || overlayWeb.getParent() == root)) return true;
        removeOverlayWeb();
        WindowManager wm = windows();
        boolean overApps = wm != null && mayDrawOverApps();
        if (!overApps && (activity == null || root == null)) return false;
        WebView w = null;
        try {
            w = new PassiveWebView(overApps ? app : activity);
            WebSettings s = w.getSettings();
            s.setJavaScriptEnabled(true);
            s.setDomStorageEnabled(true);
            s.setMediaPlaybackRequiresUserGesture(false);
            s.setSupportMultipleWindows(false);
            s.setAllowFileAccess(false);
            s.setAllowContentAccess(false);
            w.setBackgroundColor(Color.TRANSPARENT);
            w.setFocusable(false);
            w.setFocusableInTouchMode(false);
            w.setWebViewClient(new OverlayClient());
            int gravity = "top".equals(overlayGravity) ? Gravity.TOP : Gravity.BOTTOM;
            if (overApps) {
                wm.addView(w, overAppsWindow(WindowManager.LayoutParams.MATCH_PARENT, gravity));
            } else {
                root.addView(w, new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT,
                        ViewGroup.LayoutParams.MATCH_PARENT, gravity));
                if (banner != null && banner.getVisibility() == View.VISIBLE) banner.bringToFront();
            }
            w.loadUrl(overlayUrl);
            overlayWeb = w;
            overlayWebOverApps = overApps;
            overlayWebUrl = overlayUrl;
            overlayWebGravity = overlayGravity;
            return true;
        } catch (Throwable e) {
            note("web overlay failed: " + e);
            if (w != null) try { w.destroy(); } catch (Throwable ignored) { }
            return false;
        }
    }

    /** A WebView that lets every touch through to what is beneath it. */
    private static final class PassiveWebView extends WebView {
        PassiveWebView(Context c) { super(c); }
        @Override public boolean dispatchTouchEvent(MotionEvent ev) { return false; }
    }

    private final class OverlayClient extends WebViewClient {
        @Override public void onPageStarted(WebView view, String url, Bitmap favicon) {
            if (!navigation.allows(url)) view.stopLoading();
        }
        @Override public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
            return !navigation.allows(request.getUrl().toString());
        }

        @Override public boolean onRenderProcessGone(WebView view, RenderProcessGoneDetail detail) {
            if (view == overlayWeb) {
                note("web overlay renderer gone; rebuilding it");
                removeOverlayWeb();
                renderWeb();
            }
            return true;   // handled: do not kill the app
        }
    }

    /** POST /kiosk/overlay. Changes only the layers the request names and reports both. */
    JSONObject overlay(final OverlayRequest request) throws Exception {
        return MainThread.call(() -> {
            if (request.setsText) overlayText = request.text;
            if (request.setsWeb) { overlayUrl = moved(request.url); overlayGravity = request.gravity; }
            boolean textShown = renderText();
            boolean webShown = renderWeb();
            boolean missing = (request.setsText && !request.text.isEmpty() && !textShown)
                    || (request.setsWeb && !request.url.isEmpty() && !webShown);
            return OverlayRequest.answer(textShown, webShown, systemBanner != null, overlayWebOverApps,
                    overlayUrl, missing ? "overlay_not_shown" : null);
        }, 5000);
    }

    // ── for the routes (any thread) ───────────────────────────────────────────

    /**
     * What may be loaded into the main frame on request: an http or https URL on the
     * start origin or an origin this device adds. The same rule the page's own
     * navigations are held to, asked before anything is started.
     */
    private void requireHttp(String url) {
        if (url == null || OriginPolicy.originOf(url) == null) throw new IllegalArgumentException("url must be an http or https URL");
        String station = core.shell() == null ? "" : core.shell().stationOrigin();
        NavigationPolicy allowed = station.isEmpty() ? NavigationPolicy.of(startUrl(), str("webview.allowedOrigins"), foreign("links.origins"))
                : NavigationPolicy.of(station);
        if (!allowed.allows(url)) {
            throw new IllegalArgumentException("origin_not_allowed: the kiosk loads only its start URL's origin and webview.allowedOrigins");
        }
    }

    /** True when a kiosk Activity is attached, starting one and waiting briefly when it is not. */
    private boolean ensureAttached() {
        if (attached()) return true;
        return bringToFront() && MainThread.waitFor(this::attached, 5000);
    }

    private final PendingOpen pendingOpen = new PendingOpen();

    /**
     * PageOpener. Never starts the Activity: from the background Android would refuse,
     * and the caller (the link activity, which is in front) brings the window forward.
     */
    @Override public String open(final String url) { return open(url, false); }

    /** The same, for a link that did not carry the install key: the document it opens gets no capture. */
    @Override public String openFromOutside(final String url) { return open(url, true); }

    private String open(final String asked, final boolean fromOutside) {
        final String url = moved(asked);
        requireHttp(url);
        boolean attached = attached();
        pendingOpen.set(url, loads.newLoadId(), System.currentTimeMillis(), fromOutside);
        ui.post(() -> {
            if (web != null && (!"history".equals(backMode) || resumed)) openPendingLink(true);
        });
        return attached ? "loading" : "pending";
    }

    private boolean openPendingLink(boolean replacePage) {
        if (web == null) return false;
        PendingOpen.Request request = pendingOpen.takeRequest(System.currentTimeMillis());
        if (request == null) return false;
        if (replacePage && "history".equals(backMode)) {
            destroyWebView();
            buildWebView();
        }
        shortcutLaunch = request.shortcut ? request.url : null;
        if (request.outside) trust.loadedFromOutside(); else trust.loadedByApp();
        load(request.url, request.loadId);
        return true;
    }

    LoadTracker.Result loadAndWait(final String asked) throws Exception {
        final String url = moved(asked);
        requireHttp(url);
        final String loadId = loads.newLoadId();
        if (!ensureAttached()) return new LoadTracker.Result(loadId, url, false, "no_kiosk_activity", System.currentTimeMillis(), 0);
        CompletableFuture<LoadTracker.Result> f = MainThread.call(() -> {
            if (web == null) return null;
            shortcutLaunch = null;
            trust.loadedByApp();     // a control route: the caller presented the device token
            return load(url, loadId);
        }, 5000);
        if (f == null) return new LoadTracker.Result(loadId, url, false, "no_kiosk_activity", System.currentTimeMillis(), 0);
        return f.get(integer("webview.loadTimeoutSec") + 5L, TimeUnit.SECONDS);
    }

    /**
     * The wait:false mode. Starts the load and returns at once with its id; the outcome
     * is read from lastLoad in GET /kiosk/status. With no kiosk Activity the load is
     * queued (the latest one wins) and the Activity is started; it loads when that attaches.
     */
    String loadAccepted(final String asked) {
        final String url = moved(asked);
        requireHttp(url);
        final String loadId = loads.newLoadId();
        if (!attached()) {
            // Queued for the Activity that attaches next, in place of the start page. One
            // slot: a later request replaces it, so nothing piles up while no window is up.
            pendingOpen.set(url, loadId, System.currentTimeMillis());
            bringToFront();
            return loadId;
        }
        ui.post(() -> {
            if (web != null) { shortcutLaunch = null; trust.loadedByApp(); load(url, loadId); }
            else loads.refused(url, loadId, "no_kiosk_activity", System.currentTimeMillis());
        });
        return loadId;
    }

    /** What /kiosk/reload reloads. */
    String reloadUrl() throws Exception {
        String target = MainThread.call(this::reloadTarget, 5000);
        if (target.isEmpty()) throw new IllegalArgumentException(NOT_CONFIGURED);
        return target;
    }

    LoadTracker.Result resetRendererAndWait() throws Exception {
        if (!attached()) return new LoadTracker.Result(null, currentUrl(), false, "no_kiosk_activity", System.currentTimeMillis(), 0);
        CompletableFuture<LoadTracker.Result> next = loads.next();
        MainThread.call(() -> {
            boolean ended = false;
            try {
                if (web != null && WebViewFeature.isFeatureSupported(WebViewFeature.GET_WEB_VIEW_RENDERER)) {
                    resetRequested = true;
                    ended = terminate(WebViewCompat.getWebViewRenderProcess(web));   // then onRenderProcessGone rebuilds
                }
            } catch (Throwable ignored) { }
            if (!ended) resetRequested = false;
            if (!ended) rebuild("reset requested");
            return null;
        }, 5000);
        return next.get(integer("webview.loadTimeoutSec") + 10L, TimeUnit.SECONDS);
    }

    /** The package in front: our own whenever the kiosk Activity is resumed, else the watcher's sample, else null. */
    String frontPackage() {
        Context c = app;
        if (resumed && c != null) return c.getPackageName();
        LockdownControl lc = core.services().find(LockdownControl.class);
        return lc == null ? null : lc.front();
    }

    /** The resumed activity's class, or null when it is not known. */
    String frontActivity() {
        if (resumed) return KIOSK_ACTIVITY;
        LockdownControl lc = core.services().find(LockdownControl.class);
        return lc == null ? null : lc.frontActivity();
    }

    JSONObject status() throws Exception {
        LockdownControl lc = core.services().find(LockdownControl.class);
        LoadTracker.Result last = loads.last();
        Context c = app;
        String front = frontPackage(), frontActivity = frontActivity();
        String reason = Readiness.notReadyReason(startUrl(), attached(), loads.state(), errorPage,
                last == null ? null : last.error);
        JSONObject o = Replies.ok()
                .put("ready", reason == null)
                .put("reason", reason == null ? JSONObject.NULL : reason)
                .put("currentUrl", currentUrl())
                .put("startUrl", startUrl())
                .put("screenOn", c != null && DeviceFacts.screenOn(c))
                .put("foreground", front == null ? JSONObject.NULL : front)
                .put("foregroundActivity", frontActivity == null ? JSONObject.NULL : frontActivity)
                .put("kioskInForeground", resumed)
                .put("heldSec", hold.secondsLeft(System.currentTimeMillis()))
                // Whether a kiosk Activity exists at all, apart from the page in it.
                .put("kioskActivity", host != null)
                .put("locked", lc != null && lc.locked())
                .put("rendererAlive", rendererAlive)
                .put("errorPage", errorPage)
                .put("lastLoad", last == null ? JSONObject.NULL : last.toJson());
        // The page bridge: available, unavailable (with the reason), or unknown before a WebView exists.
        BridgeAvailability b = bridge;
        o.put("bridge", b == null ? "unknown" : b.state())
                .put("bridgeReason", b == null || b.reason == null ? JSONObject.NULL : b.reason)
                // Renderer crashes in a row (0 once the renderer has stayed up five minutes), and all since start.
                .put("rendererLosses", rendererLosses.consecutive(System.currentTimeMillis()))
                .put("rendererLossesTotal", rendererLosses.total())
                // pinMedia requests refused for coming within five seconds of the document's last.
                .put("pinRequestsRefused", pinGate.refused());
        // Beyond the contract's list: lets a wait:false caller tell "still loading" from "settled".
        String loading = loads.loadingUrl(), loadingId = loads.loadingId();
        o.put("loading", loading != null)
                .put("loadingUrl", loading == null ? JSONObject.NULL : loading)
                .put("loadingId", loadingId == null ? JSONObject.NULL : loadingId);
        if (c != null) DeviceFacts.addTo(o, c); else DeviceFacts.addUnknownTo(o);
        return o;
    }

    // ── KioskSurface (any thread) ─────────────────────────────────────────────

    @Override public boolean attached() { return host != null && rendererAlive; }

    @Override public boolean inForeground() { return resumed; }

    @Override public String currentUrl() { return errorPage ? intendedUrl : mainUrl; }

    @Override public Intent kioskIntent() {
        Context c = app;
        if (c == null) throw new IllegalStateException("the kiosk is not started");
        return new Intent().setClassName(c.getPackageName(), KIOSK_ACTIVITY)
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_REORDER_TO_FRONT);
    }

    @Override public boolean bringToFront() {
        try { app.startActivity(kioskIntent()); return true; }
        catch (Exception e) { note("bringToFront failed: " + e.getMessage()); return false; }
    }

    @Override public boolean startActivity(final Intent intent) {
        try {
            Boolean ok = MainThread.call(() -> {
                if (activity != null && resumed) activity.startActivity(intent);
                else app.startActivity(intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
                return true;
            }, 5000);
            String pkg = intent.getComponent() != null ? intent.getComponent().getPackageName() : intent.getPackage();
            lastLaunched = pkg;
            lastLaunchAt = System.currentTimeMillis();
            return ok;
        } catch (Exception e) {
            note("startActivity failed: " + e.getMessage());
            return false;
        }
    }

    @Override public String evaluate(final String js, long timeoutMs) throws Exception {
        final CompletableFuture<String> result = new CompletableFuture<>();
        ui.post(() -> {
            if (web == null) result.completeExceptionally(new IllegalStateException("no page"));
            else web.evaluateJavascript(js, result::complete);
        });
        return result.get(timeoutMs, TimeUnit.MILLISECONDS);
    }

    @Override public byte[] capturePng() throws Exception {
        return MainThread.call(() -> {
            if (web == null || web.getWidth() == 0 || web.getHeight() == 0) throw new IllegalStateException("no page to capture");
            Bitmap bitmap = Bitmap.createBitmap(web.getWidth(), web.getHeight(), Bitmap.Config.ARGB_8888);
            // The WebView's own drawing. A video surface or another app's window is not in it.
            web.draw(new Canvas(bitmap));
            ByteArrayOutputStream out = new ByteArrayOutputStream();
            bitmap.compress(Bitmap.CompressFormat.PNG, 100, out);
            bitmap.recycle();
            return out.toByteArray();
        }, 10_000);
    }

    @Override public boolean held() { return hold.on(System.currentTimeMillis()); }

    @Override public void setKeepScreenOn(boolean on) { keepScreenOn = on; ui.post(this::applyWindowFlags); }

    @Override public void setImmersive(boolean on) { immersive = on; ui.post(this::applyWindowFlags); }

    @Override public void setLockTask(final boolean on) {
        ui.post(() -> {
            if (activity == null) return;
            try { if (on) activity.startLockTask(); else activity.stopLockTask(); }
            catch (Exception e) { note("lock task " + (on ? "start" : "stop") + " failed: " + e.getMessage()); }
        });
    }
}
