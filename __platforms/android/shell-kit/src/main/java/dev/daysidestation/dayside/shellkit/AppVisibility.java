package dev.daysidestation.dayside.shellkit;

import android.app.Activity;
import android.app.ActivityManager;
import android.app.Application;
import android.content.Context;
import android.os.Bundle;

import java.util.concurrent.CopyOnWriteArrayList;

/**
 * Whether one of this app's windows is on screen, and a call when that changes. The
 * payload starts after the app's first window may already be up, so the first answer is
 * read from the process's importance; after that it follows the activities' start and
 * stop. Listeners run on the main thread and must return quickly.
 */
public final class AppVisibility {
    public interface Listener { void onVisibleChanged(boolean visible); }

    private static final CopyOnWriteArrayList<Listener> listeners = new CopyOnWriteArrayList<>();
    private static java.lang.ref.WeakReference<Activity> front = new java.lang.ref.WeakReference<>(null);
    private static boolean registered;
    private static int started;

    private AppVisibility() { }

    /** Whether a window of this app is on screen now. */
    public static synchronized boolean visible(Context context) {
        ensure(context);
        return started > 0;
    }

    public static synchronized void watch(Context context, Listener listener) {
        ensure(context);
        listeners.add(listener);
    }

    /** This app's screen in front now (resumed, not finishing), or null. Known once the tracking is on. */
    public static synchronized Activity front(Context context) {
        ensure(context);
        Activity a = front.get();
        return a == null || a.isFinishing() || a.isDestroyed() ? null : a;
    }

    /** Safe to call for a listener that was never added. */
    public static void unwatch(Listener listener) { listeners.remove(listener); }

    private static void ensure(Context context) {
        if (registered) return;
        Context app = context.getApplicationContext();
        if (!(app instanceof Application)) return;
        started = foregroundNow() ? 1 : 0;
        ((Application) app).registerActivityLifecycleCallbacks(CALLBACKS);
        registered = true;
    }

    private static boolean foregroundNow() {
        try {
            ActivityManager.RunningAppProcessInfo info = new ActivityManager.RunningAppProcessInfo();
            ActivityManager.getMyMemoryState(info);
            return info.importance <= ActivityManager.RunningAppProcessInfo.IMPORTANCE_FOREGROUND;
        } catch (RuntimeException unknown) {
            return false;
        }
    }

    private static void changed(int delta) {
        boolean before, after;
        synchronized (AppVisibility.class) {
            before = started > 0;
            started = Math.max(0, started + delta);
            after = started > 0;
        }
        if (before == after) return;
        for (Listener l : listeners) {
            try { l.onVisibleChanged(after); } catch (RuntimeException ignored) { }
        }
    }

    private static final Application.ActivityLifecycleCallbacks CALLBACKS = new Application.ActivityLifecycleCallbacks() {
        @Override public void onActivityStarted(Activity a) { changed(1); }
        @Override public void onActivityStopped(Activity a) { changed(-1); }
        @Override public void onActivityCreated(Activity a, Bundle b) { }
        @Override public void onActivityResumed(Activity a) { synchronized (AppVisibility.class) { front = new java.lang.ref.WeakReference<>(a); } }
        @Override public void onActivityPaused(Activity a) { synchronized (AppVisibility.class) { if (front.get() == a) front.clear(); } }
        @Override public void onActivitySaveInstanceState(Activity a, Bundle b) { }
        @Override public void onActivityDestroyed(Activity a) { }
    };
}
