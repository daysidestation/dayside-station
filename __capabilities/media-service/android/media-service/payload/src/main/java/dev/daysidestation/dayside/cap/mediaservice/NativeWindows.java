package dev.daysidestation.dayside.cap.mediaservice;

import android.app.Activity;
import android.app.Application;
import android.os.Bundle;
import android.os.SystemClock;
import org.json.JSONObject;
import java.util.UUID;
import java.util.concurrent.Executors;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.TimeUnit;
import java.util.function.BooleanSupplier;

/** Only this APK's resumed windows. Never publish intents, input kind, titles or text. */
final class NativeWindows implements Application.ActivityLifecycleCallbacks {
    private final Application app;
    private final PlayInbox publisher;
    private final BooleanSupplier enabled;
    private final String instance;
    private final java.util.function.LongSupplier clock;
    private final ScheduledExecutorService worker = Executors.newSingleThreadScheduledExecutor();
    private volatile String front = "";
    private Activity owner;
    private volatile long carUntil;
    private long lastCarSample = -1;

    synchronized void car(JSONObject event) throws org.json.JSONException {
        long sample = event.getLong("sample");
        boolean visible = event.getBoolean("visible");
        if (worker.isShutdown() || sample < lastCarSample || sample > clock.getAsLong()) return;
        lastCarSample = sample;
        carUntil = visible ? sample + 15000 : 0;
        worker.schedule(this::publish,100,TimeUnit.MILLISECONDS);
    }

    NativeWindows(Application app, PlayInbox publisher, BooleanSupplier enabled) {
        this(app,publisher,enabled,UUID.randomUUID().toString(),SystemClock::elapsedRealtime);
    }

    NativeWindows(Application app, PlayInbox publisher, BooleanSupplier enabled, String instance,
                  java.util.function.LongSupplier clock) {
        this.instance = instance;
        this.clock = clock;
        this.app = app;
        this.publisher = publisher;
        this.enabled = enabled;
        synchronized (this) {
            app.registerActivityLifecycleCallbacks(this);
            // Older shells have no supplier. Future resumes still use the callbacks.
            front = resumedWindow();
            if (!front.isEmpty()) worker.schedule(this::publish,100,TimeUnit.MILLISECONDS);
        }
        worker.scheduleWithFixedDelay(() -> { if (!front.isEmpty()) publish(); },5,5,TimeUnit.SECONDS);
    }

    static String resumedWindow() {
        Object component = dev.daysidestation.dayside.api.ShellComponents.get("resumed-window");
        if (!(component instanceof java.util.function.Supplier<?>)) return "";
        Object name = ((java.util.function.Supplier<?>) component).get();
        return name instanceof String ? (String) name : "";
    }

    static JSONObject sample(String instance, String name, long time, long carUntil) throws Exception {
        String prefix = "dev.daysidestation.dayside.cap.";
        String window = "";
        if (name.equals(prefix+"nativehome.shell.HomeActivity")) window = "clock";
        else if (name.startsWith(prefix+"quickinput.") || name.startsWith(prefix+"widgets.")
                || name.startsWith(prefix+"mediaservice.")) window = "dayside";
        return new JSONObject().put("instanceId",instance).put("sample",time).put("window",window).put("car",time < carUntil);
    }

    private void publish() {
        try {
            if (!enabled.getAsBoolean()) return;
            long now = clock.getAsLong();
            if (publisher.observe(sample(instance,front,now,carUntil),now) && !worker.isShutdown()) {
                worker.schedule(this::publish,100,TimeUnit.MILLISECONDS);
            }
        } catch (Exception unavailable) { /* next heartbeat retries with a fresh observation */ }
    }

    private synchronized void changed(Activity activity) {
        if (worker.isShutdown()) return;
        owner = activity;
        front = activity == null ? "" : activity.getClass().getName();
        worker.schedule(this::publish,100,TimeUnit.MILLISECONDS);
    }
    synchronized void close() {
        app.unregisterActivityLifecycleCallbacks(this);
        carUntil = 0;
        changed(null);
        worker.shutdown();
    }
    public void onActivityResumed(Activity a) { changed(a); }
    public synchronized void onActivityPaused(Activity a) { if (owner == a || (owner == null && resumedWindow().isEmpty())) changed(null); }
    public void onActivityCreated(Activity a, Bundle b) {}
    public void onActivityStarted(Activity a) {}
    public void onActivityStopped(Activity a) {}
    public void onActivityDestroyed(Activity a) {}
    public void onActivitySaveInstanceState(Activity a, Bundle b) {}
}
