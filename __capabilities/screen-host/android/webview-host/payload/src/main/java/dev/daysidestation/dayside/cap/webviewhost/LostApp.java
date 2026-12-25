package dev.daysidestation.dayside.cap.webviewhost;

import android.app.NotificationManager;
import android.content.Context;
import android.os.Handler;
import android.os.Looper;
import android.os.SystemClock;
import dev.daysidestation.dayside.core.backend.OwnerCookie;
import dev.daysidestation.dayside.shellkit.AppVisibility;
import dev.daysidestation.dayside.shellkit.LostCover;

/** LostDevice on Android: its page, its notifications and the owner's session. */
final class LostApp implements LostDevice.App {
    private final Context context;
    private final KioskSession session;
    private final Handler ui = new Handler(Looper.getMainLooper());
    private final LostDevice device = new LostDevice(this, SystemClock::elapsedRealtime);
    private Object visibility;

    LostApp(Context context, KioskSession session) { this.context = context; this.session = session; }

    void start() {
        device.start();
        session.ownerPages.lendSession();
        try {
            AppVisibility.Listener l = visible -> { if (visible) device.opened(); };
            AppVisibility.watch(context, l);
            visibility = l;
        } catch (LinkageError olderShell) { /* Home is asked at each start only. */ }
    }

    void stop() {
        device.stop();
        OwnerCookie.provide(null);
        if (visibility != null) AppVisibility.unwatch((AppVisibility.Listener) visibility);
    }

    @Override public void signOut() {
        ui.post(() -> {
            session.ownerPages.signOut();
            NotificationManager shown = context.getSystemService(NotificationManager.class);
            if (shown != null) shown.cancelAll();
        });
    }

    @Override public void cover(boolean lost) {
        ui.post(() -> {
            try { LostCover.show(lost); }
            catch (LinkageError olderShell) { session.note("this app cannot show that the device was marked lost"); }
        });
    }

    @Override public void resume() { ui.post(session::openAgain); }

    @Override public void ask() { ui.post(session.ownerPages::askIfFound); }
}
