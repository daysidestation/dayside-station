package dev.daysidestation.dayside.shellkit;

import android.app.Activity;
import android.app.Application;
import android.content.Context;
import android.graphics.Rect;
import android.net.ConnectivityManager;
import android.net.Network;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.os.SystemClock;
import android.util.Log;
import android.view.MotionEvent;
import android.view.View;
import android.view.ViewConfiguration;
import android.view.ViewGroup;
import android.view.Window;

import dev.daysidestation.dayside.api.PayloadPort;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.File;
import java.lang.reflect.InvocationTargetException;
import java.lang.reflect.Proxy;
import java.text.SimpleDateFormat;
import java.util.Date;
import java.util.Locale;
import java.util.UUID;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * What a person does on the phone's native screens, for the household log store: every
 * tap and swipe (which screen, which control), each screen shown and for how long, and
 * the named events a screen adds ({@link #event}). Installed once by any native screen
 * ({@link #install}); from then on every activity of the app is watched, so a new
 * screen is covered without a line of its own.
 *
 * <p>Offline first. Each event goes to disk the moment it happens (TelemetryStore) and
 * is sent later, in order, in batches, through the payload's "telemetry" port to
 * {@code POST /api/v1/client-log}; a batch is deleted only once the backend accepted
 * it. Sending is tried when a screen goes to the background, every 30 s while one is
 * shown (backing off to 5 min while it fails), and when a network comes back. Nothing
 * waits on it and nothing fails because of it.
 *
 * <p>A control is named by its telemetry tag ({@link #tag}) when it has one, else by its
 * accessibility description, else its id; a screen that shows titles in descriptions
 * tags those controls, so titles stay out of the log.
 *
 * <p>A part of a screen marked {@link #secret} (a code pad, a password field) records
 * nothing at all: no tap, no swipe, no label, for a touch that starts anywhere in it.
 *
 * <p>Each screen shown and hidden carries its name in {@code screen}: the one given with
 * {@link #nameScreen}, else the Activity's name without "Activity", in lower case. A screen
 * drawn inside an Activity (a sheet over it) reports itself with {@link #screenShown} and
 * {@link #screenHidden}.
 */
public final class UiTelemetry {
    private static final String TAG = "Dayside-Telemetry";
    public static final String PORT = "telemetry";
    private static final long FLUSH_MS = 30_000, MAX_BACKOFF_MS = 5 * 60_000;
    private static final int MAX_LABEL = 60;

    private static volatile UiTelemetry instance;

    private final Context app;
    private final TelemetryStore store;
    /** Sends in a row that left batches; on disk, so a restarted process keeps the wait (TelemetryBackoff). */
    private final TelemetryBackoff backoff;
    private final String session = UUID.randomUUID().toString().substring(0, 8);
    private final ExecutorService io = Executors.newSingleThreadExecutor(r -> {
        Thread t = new Thread(r, "Dayside-telemetry");
        t.setDaemon(true);
        return t;
    });
    private final Handler main = new Handler(Looper.getMainLooper());
    private final Runnable tick = this::tick;
    private volatile int started;
    private long backoffMs = FLUSH_MS;

    private UiTelemetry(Context context) {
        app = context.getApplicationContext();
        File dir = new File(app.getFilesDir(), "telemetry");
        store = new TelemetryStore(dir);
        backoff = new TelemetryBackoff(new File(dir, "backoff.txt"));
    }

    /** Watch this app's activities from now on (idempotent), this one included. */
    public static void install(Activity activity) {
        get(activity).hook(activity);
    }

    private static UiTelemetry get(Context context) {
        UiTelemetry t = instance;
        if (t != null) return t;
        synchronized (UiTelemetry.class) {
            if (instance == null) {
                instance = new UiTelemetry(context);
                Context app = context.getApplicationContext();
                if (app instanceof Application) instance.listen((Application) app);
                instance.drainEarly();
            }
            return instance;
        }
    }

    /**
     * For the background job (no screen open): send what waits, starting the payload if
     * needed, then {@code done} with whether anything is still waiting.
     */
    public static void flushInBackground(Context context, java.util.function.Consumer<Boolean> done) {
        get(context).flush(true, done);
    }

    /**
     * The job that sends held batches once a network is there, with the app closed: a
     * component of the phone build (widgets), looked up by name so a build without it
     * just sends the next time a screen opens.
     */
    static final String JOB_CLASS = "dev.daysidestation.dayside.cap.widgets.shell.TelemetryJob";
    private static final int JOB_ID = 7102;

    /** After a failed send: the job after the count's wait. {@code afterJobRun}: the job itself is asking again. */
    private void scheduleJob(boolean afterJobRun) { scheduleJob(TelemetrySchedule.retryMs(backoff.failedRuns()), afterJobRun); }

    private void scheduleJob(long wait, boolean afterJobRun) {
        try {
            android.content.ComponentName job = new android.content.ComponentName(app, JOB_CLASS);
            app.getPackageManager().getServiceInfo(job, 0);
            android.app.job.JobScheduler scheduler = app.getSystemService(android.app.job.JobScheduler.class);
            if (scheduler == null) return;
            android.app.job.JobInfo pending = scheduler.getPendingJob(JOB_ID);
            if (!TelemetrySchedule.replacePending(pending == null ? -1 : pending.getMinLatencyMillis(), wait, afterJobRun)) return;
            scheduler.schedule(new android.app.job.JobInfo.Builder(JOB_ID, job)
                    .setRequiredNetworkType(android.app.job.JobInfo.NETWORK_TYPE_ANY)
                    .setMinimumLatency(wait)
                    .setBackoffCriteria(wait, android.app.job.JobInfo.BACKOFF_POLICY_LINEAR)
                    .build());
            Log.i(TAG, "telemetry job scheduled in " + (wait / 1000) + " s (failed runs " + backoff.failedRuns() + ")");
        } catch (Exception notInThisBuild) {
            // No job: the batches go when a screen next opens or a network returns.
        }
    }

    /**
     * For TelemetryJob, after it has finished a run that left batches: the next run, after the
     * wait the failed-run count calls for. Not called from inside the run (TelemetrySchedule.replacePending).
     */
    public static void rescheduleAfterJob(Context context) {
        UiTelemetry t = get(context);
        t.io.execute(() -> t.scheduleJob(true));
    }

    /** Events from before the first screen or service set telemetry up: kept here, recorded at setup. */
    private static final java.util.ArrayDeque<Object[]> early = new java.util.ArrayDeque<>();
    private static final int MAX_EARLY = 200;

    /**
     * A named event from a screen ("now-playing", "stage", {to: "lyrics"}). Before setup it is held
     * (up to {@link #MAX_EARLY}) and recorded once a screen or service sets telemetry up.
     */
    public static void event(String screen, String name, JSONObject data) {
        UiTelemetry t = instance;
        if (t != null) { t.record(name, screen, data); return; }
        synchronized (early) {
            if (early.size() >= MAX_EARLY) early.pollFirst();
            early.addLast(new Object[] { screen, name, data });
        }
    }

    /**
     * The one-line form: {@code note("Remote", "remote.command", "device", id, "ok", true, "ms", 230)}.
     * Pairs of key and value (a null value is left out); recorded on disk at once and sent when home
     * can be reached, however long that takes (the offline queue: TelemetryStore). Use it for every
     * action, outcome and change of state that crosses devices.
     */
    public static void note(String screen, String name, Object... keyValues) {
        event(screen, name, data(keyValues));
    }

    /** The same from a service or a class with a Context and no screen: sets telemetry up if needed. */
    public static void note(Context context, String screen, String name, Object... keyValues) {
        event(context, screen, name, data(keyValues));
    }

    private static final java.util.Map<String, String> lastState = new java.util.concurrent.ConcurrentHashMap<>();

    /**
     * A state that is polled (a screen's reach, a tile's state): records {@code name} only when the
     * value of {@code key} changes, with {from, to} and the extra pairs. True when it changed.
     */
    public static boolean transition(String screen, String name, String key, String value, Object... keyValues) {
        String v = value == null ? "" : value;
        String before = lastState.put(key, v);
        if (v.equals(before)) return false;
        Object[] all = java.util.Arrays.copyOf(keyValues, keyValues.length + 4);
        all[keyValues.length] = "from";
        all[keyValues.length + 1] = before;
        all[keyValues.length + 2] = "to";
        all[keyValues.length + 3] = v;
        note(screen, name, all);
        return true;
    }

    static JSONObject data(Object... keyValues) {
        JSONObject d = new JSONObject();
        for (int i = 0; keyValues != null && i + 1 < keyValues.length; i += 2) {
            Object k = keyValues[i], v = keyValues[i + 1];
            if (k == null || v == null) continue;
            try { d.put(String.valueOf(k), v instanceof Number || v instanceof Boolean ? v : String.valueOf(v)); }
            catch (org.json.JSONException ignored) { /* a non-finite number: left out */ }
        }
        return d;
    }

    /** Held early events, recorded in the order they happened. */
    private void drainEarly() {
        while (true) {
            Object[] e;
            synchronized (early) { e = early.pollFirst(); }
            if (e == null) return;
            record((String) e[1], (String) e[0], (JSONObject) e[2]);
        }
    }

    /** The same, from a service with no screen open yet (the media service's queue): recorded, sent later. */
    public static void event(Context context, String screen, String name, JSONObject data) {
        get(context).record(name, screen, data);
    }

    /** Names a control for telemetry, in place of its accessibility description. */
    public static void tag(View v, String control) { v.setTag(R.id.dayside_telemetry, control); }

    /** Marks a view and everything in it: no touch that starts there is recorded. */
    public static void secret(View v) { v.setTag(R.id.dayside_telemetry_secret, Boolean.TRUE); }

    /** Whether this view or one it sits in is marked {@link #secret}. */
    static boolean isSecret(View v) {
        for (View x = v; x != null; x = x.getParent() instanceof View ? (View) x.getParent() : null) {
            if (Boolean.TRUE.equals(x.getTag(R.id.dayside_telemetry_secret))) return true;
        }
        return false;
    }

    /** Names an Activity's screen in place of its class name ("home", "phone"). Call in onCreate. */
    public static void nameScreen(Activity a, String name) {
        Window w = a.getWindow();
        if (w != null) w.getDecorView().setTag(R.id.dayside_telemetry, name);
    }

    /** A screen drawn inside an Activity came up ("parent.pad"). */
    public static void screenShown(String component, String name) {
        note(component, "ui.screen.shown", "screen", name);
    }

    /** That screen went away after visibleMs. */
    public static void screenHidden(String component, String name, long visibleMs) {
        note(component, "ui.screen.hidden", "screen", name, "visibleMs", visibleMs);
    }

    private static volatile String front = "";
    /** This app's Activity in front, held weakly so a finished screen is never kept alive. */
    private static volatile java.lang.ref.WeakReference<Activity> frontWindow = new java.lang.ref.WeakReference<>(null);
    private static final java.util.List<java.util.function.Consumer<String>> frontListeners = new java.util.concurrent.CopyOnWriteArrayList<>();

    /** The full class name of this app's Activity in front, or "" when none is. */
    public static String frontActivity() { return front; }

    private static volatile long personAt;

    /** When a finger last touched one of this app's native screens, or 0. The operator's touches come from no device. */
    public static long personAt() { return personAt; }

    /** This app's resumed Activity, or null when none of its screens is in front. Read its window on the main thread. */
    public static Activity frontWindow() {
        Activity a = frontWindow.get();
        return a == null || a.isFinishing() ? null : a;
    }

    /**
     * The web page's window says itself when it is in front. A build with no native home never installs this class,
     * and would otherwise have no window for a touch or a picture to find.
     */
    public static void inFront(Activity a) { frontWindow = new java.lang.ref.WeakReference<>(a); }

    /** Another screen may already have come to the front. That one stays. */
    public static void leftFront(Activity a) { if (frontWindow.get() == a) frontWindow = new java.lang.ref.WeakReference<>(null); }

    /** Told the class name of each of this app's Activities as it comes to the front. Main thread. */
    public static void onFront(java.util.function.Consumer<String> listener) { frontListeners.add(listener); }

    public static void offFront(java.util.function.Consumer<String> listener) { frontListeners.remove(listener); }

    // ── lifecycle ────────────────────────────────────────────────────────────

    // ACCESS_NETWORK_STATE comes from the base shell of every build that uses shell-kit;
    // without it the callback throws and is caught below (sending stays on the timer).
    @android.annotation.SuppressLint("MissingPermission")
    private void listen(Application application) {
        application.registerActivityLifecycleCallbacks(new Application.ActivityLifecycleCallbacks() {
            @Override public void onActivityCreated(Activity a, Bundle saved) { hook(a); }
            @Override public void onActivityStarted(Activity a) {
                a.getWindow().getDecorView().setTag(R.id.dayside_telemetry_shown, SystemClock.elapsedRealtime());
                record("ui.screen.shown", screen(a), named(a, null));
                if (started++ == 0) { backoffMs = FLUSH_MS; main.removeCallbacks(tick); main.postDelayed(tick, FLUSH_MS); }
            }
            @Override public void onActivityStopped(Activity a) {
                Object at = a.getWindow().getDecorView().getTag(R.id.dayside_telemetry_shown);
                JSONObject d = new JSONObject();
                try { if (at instanceof Long) d.put("visibleMs", SystemClock.elapsedRealtime() - (Long) at); } catch (Exception ignored) { }
                record("ui.screen.hidden", screen(a), named(a, d));
                if (--started <= 0) { started = 0; main.removeCallbacks(tick); }
                // The last screen closed: send now, and whatever is left goes to the job.
                flush(false, null);
            }
            @Override public void onActivityResumed(Activity a) {
                front = a.getClass().getName();
                inFront(a);
                try { LockControl.resumed(a); } catch (RuntimeException never) { /* the lock slot never breaks a screen */ }
                for (java.util.function.Consumer<String> l : frontListeners) {
                    try { l.accept(front); } catch (RuntimeException never) { /* a listener never breaks a screen */ }
                }
            }
            @Override public void onActivityPaused(Activity a) {
                if (a.getClass().getName().equals(front)) front = "";
                leftFront(a);
            }
            @Override public void onActivitySaveInstanceState(Activity a, Bundle out) { }
            @Override public void onActivityDestroyed(Activity a) { }
        });
        // Back online: send what waited. The phone build holds ACCESS_NETWORK_STATE; a
        // build without it just sends on the timer and when a screen closes.
        try {
            ConnectivityManager cm = app.getSystemService(ConnectivityManager.class);
            if (cm != null) cm.registerDefaultNetworkCallback(new ConnectivityManager.NetworkCallback() {
                @Override public void onAvailable(Network network) {
                    backoffMs = FLUSH_MS;
                    // Held batches with no screen: the job, within seconds (it holds the shell; this flush cannot start it).
                    flush(false, left -> { if (left && started == 0) scheduleJob(TelemetrySchedule.NETWORK_BACK_MS, false); });
                }
            });
        } catch (RuntimeException noPermission) {
            Log.i(TAG, "no network callback: " + noPermission.getClass().getSimpleName());
        }
        flush();
    }

    private void tick() {
        flush();
        if (started > 0) main.postDelayed(tick, backoffMs);
    }

    private static String screen(Activity a) {
        String n = a.getClass().getSimpleName();
        return n.endsWith("Activity") ? n.substring(0, n.length() - "Activity".length()) : n;
    }

    /** The screen's name for its shown and hidden events: given with nameScreen, else its class's. */
    static String screenName(Activity a) {
        Window w = a.getWindow();
        Object given = w == null ? null : w.getDecorView().getTag(R.id.dayside_telemetry);
        return given instanceof String ? (String) given : screen(a).toLowerCase(java.util.Locale.ROOT);
    }

    private static JSONObject named(Activity a, JSONObject d) {
        JSONObject out = d == null ? new JSONObject() : d;
        try { out.put("screen", screenName(a)); } catch (Exception ignored) { }
        return out;
    }

    // ── taps ─────────────────────────────────────────────────────────────────

    /** Wraps the window's callback once, to see every touch before the screen does. */
    private void hook(Activity a) {
        Window w = a.getWindow();
        if (w == null) return;
        Window.Callback original = w.getCallback();
        if (original == null || Proxy.isProxyClass(original.getClass())) return;
        final String screen = screen(a);
        final int slop = ViewConfiguration.get(a).getScaledTouchSlop();
        final TouchTrail trail = new TouchTrail(slop);
        w.setCallback((Window.Callback) Proxy.newProxyInstance(Window.Callback.class.getClassLoader(),
                new Class<?>[] { Window.Callback.class }, (proxy, method, args) -> {
                    if ("dispatchTouchEvent".equals(method.getName()) && args != null && args[0] instanceof MotionEvent) {
                        try { touch(w, screen, trail, (MotionEvent) args[0]); }
                        catch (RuntimeException never) { /* telemetry never breaks a screen */ }
                    }
                    try { return method.invoke(original, args); }
                    catch (InvocationTargetException e) { throw e.getCause(); }
                }));
    }

    private void touch(Window w, String screen, TouchTrail trail, MotionEvent e) {
        if (e.getActionMasked() == MotionEvent.ACTION_DOWN && e.getDeviceId() != 0) personAt = System.currentTimeMillis();
        switch (e.getActionMasked()) {
            case MotionEvent.ACTION_DOWN: {
                int x = (int) e.getRawX(), y = (int) e.getRawY();
                // Anything under the finger, clickable or not: a pad's gap is the pad too.
                boolean hidden = isSecret(under(w.getDecorView(), x, y));
                trail.down(e.getRawX(), e.getRawY(), hidden ? null : label(hit(w.getDecorView(), x, y)), hidden);
                break;
            }
            case MotionEvent.ACTION_UP: {
                TouchTrail.Event ev = trail.up(e.getRawX(), e.getRawY());
                if (ev != null) record(ev.name, screen, ev.data);
                break;
            }
            default:
                break;
        }
    }

    /** The deepest shown view under the point, whether it takes touches or not. */
    static View under(View v, int x, int y) {
        if (v == null || !v.isShown()) return null;
        Rect r = new Rect();
        if (!v.getGlobalVisibleRect(r) || !r.contains(x, y)) return null;
        if (v instanceof ViewGroup) {
            ViewGroup g = (ViewGroup) v;
            for (int i = g.getChildCount() - 1; i >= 0; i--) {
                View found = under(g.getChildAt(i), x, y);
                if (found != null) return found;
            }
        }
        return v;
    }

    /** The deepest shown, enabled view under the point that takes touches. */
    static View hit(View v, int x, int y) {
        if (v == null || !v.isShown()) return null;
        Rect r = new Rect();
        if (!v.getGlobalVisibleRect(r) || !r.contains(x, y)) return null;
        if (v instanceof ViewGroup) {
            ViewGroup g = (ViewGroup) v;
            for (int i = g.getChildCount() - 1; i >= 0; i--) {
                View found = hit(g.getChildAt(i), x, y);
                if (found != null) return found;
            }
        }
        return v.isClickable() || v.isLongClickable() || v.hasOnClickListeners() ? v : null;
    }

    static String label(View v) {
        if (v == null) return "(none)";
        Object tag = v.getTag(R.id.dayside_telemetry);
        String out;
        if (tag instanceof String) out = (String) tag;
        else if (v.getContentDescription() != null && v.getContentDescription().length() > 0) out = v.getContentDescription().toString();
        else if (v.getId() != View.NO_ID) {
            try { out = v.getResources().getResourceEntryName(v.getId()); } catch (RuntimeException generated) { out = v.getClass().getSimpleName(); }
        } else out = v.getClass().getSimpleName();
        return out.length() > MAX_LABEL ? out.substring(0, MAX_LABEL) : out;
    }

    // ── store and forward ────────────────────────────────────────────────────

    private void record(String name, String screen, JSONObject data) {
        final long now = System.currentTimeMillis();
        io.execute(() -> {
            try {
                JSONObject e = new JSONObject()
                        .put("id", UUID.randomUUID().toString())
                        .put("event", name)
                        .put("level", "info")
                        .put("ts", iso(now))
                        .put("data", data == null ? new JSONObject() : data)
                        .put("context", new JSONObject().put("app", "phone").put("component", screen).put("sessionId", session));
                store.append(e);
            } catch (Exception lost) {
                Log.w(TAG, "event not kept: " + lost.getClass().getSimpleName());
            }
        });
    }

    private void flush() { flush(false, null); }

    /** Seal what is open and send every waiting batch, oldest first; stop at the first refusal. */
    private void flush(boolean mayStartPayload, java.util.function.Consumer<Boolean> done) {
        io.execute(() -> {
            boolean left = true;
            try { left = flushNow(mayStartPayload); }
            finally {
                int held = left ? Math.max(1, safeWaiting()) : 0;
                // Never from inside the job's own run: scheduling the id that is running stops it
                // (onStopJob) before it finishes. The job asks after jobFinished (rescheduleAfterJob).
                if (TelemetrySchedule.needsJob(held, started > 0, mayStartPayload)) scheduleJob(false);
                if (done != null) done.accept(left);
            }
        });
    }

    /** True when something is still waiting afterwards. On the telemetry thread. */
    private boolean flushNow(boolean mayStartPayload) {
        try {
            store.seal();
            if (store.waiting() == 0) { backoff.ran(false); return false; }
        } catch (Exception failed) {
            Log.w(TAG, "telemetry flush: " + failed.getClass().getSimpleName());
            return true;
        }
        // Only a visible screen may start the shell. The job holds it by binding
        // (ShellStart.hold); starting a service from a job is refused on Android 12+.
        if (started > 0) { try { ShellStart.ensure(app); } catch (RuntimeException refused) { /* sent later */ } }
        return drained(TelemetryDrain.drain(store, TelemetryDrain.port(mayStartPayload ? 15_000 : 4000)), mayStartPayload);
    }

    private int safeWaiting() {
        try { return store.waiting(); } catch (RuntimeException unreadable) { return 1; }
    }

    private boolean drained(TelemetryDrain.Result r, boolean withPayloadHeld) {
        if (r.refused > 0) Log.w(TAG, "telemetry: " + r.refused + " batch(es) refused by home; dropped");
        // Only a run that could have succeeded counts (TelemetrySchedule.countsFailure).
        if (!r.left || TelemetrySchedule.countsFailure(started > 0, withPayloadHeld)) backoff.ran(r.left);
        if (r.left) {
            backoffMs = Math.min(MAX_BACKOFF_MS, backoffMs * 2);
            Log.i(TAG, "telemetry kept for later: " + r.waiting + " batch(es) waiting");
            return true;
        }
        backoffMs = FLUSH_MS;
        if (r.sent > 0) Log.i(TAG, "telemetry sent: " + r.sent + " batch(es)");
        return false;
    }

    /**
     * For a background job that already holds the shell up and has waited for its payload
     * (the media service's 15-minute inbox job): send every batch that waits, on the
     * telemetry thread so it never races a screen's flush, and wait for it up to
     * {@code waitMs}. Answers what was done, or null when it did not finish in time
     * (the batches stay on disk). Never throws. Batches are tiny, so any network will do.
     */
    public static TelemetryDrain.Result flushWithPayloadUp(Context context, long waitMs) {
        UiTelemetry t = get(context);
        java.util.concurrent.Future<TelemetryDrain.Result> f = t.io.submit(() -> {
            TelemetryDrain.Result r = TelemetryDrain.drain(t.store, TelemetryDrain.port(Math.min(waitMs, 15_000)));
            if (t.drained(r, true) && TelemetrySchedule.needsJob(r.waiting, t.started > 0)) t.scheduleJob(true);
            return r;
        });
        try {
            return f.get(waitMs, java.util.concurrent.TimeUnit.MILLISECONDS);
        } catch (Exception notInTime) {
            return null;
        }
    }

    static final int SENT = TelemetryDrain.SENT, LATER = TelemetryDrain.LATER, REFUSED = TelemetryDrain.REFUSED;

    /** What a relay answer means for a batch (TelemetryDrain.outcome). */
    static int outcome(JSONObject reply) { return TelemetryDrain.outcome(reply); }

    private static String iso(long ms) {
        return new SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss.SSSXXX", Locale.US).format(new Date(ms));
    }
}
