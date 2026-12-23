package dev.daysidestation.dayside.cap.pushreceiver;

import android.content.Context;

import dev.daysidestation.dayside.cap.pushreceiver.shell.PushLinkService;
import dev.daysidestation.dayside.shellkit.AppVisibility;
import dev.daysidestation.dayside.shellkit.SpecialPermissionChecks;

/** The phone: the installed shell's link service, window tracking and the app's one permission checker. */
final class AndroidDevice implements PushReceiverCapability.Device {
    private final Context context;
    private AppVisibility.Listener listener;

    AndroidDevice(Context context) {
        this.context = context.getApplicationContext();
        // Fails here, not later, on a shell without the push half (caught by the capability).
        PushLinkService.class.getName();
        AppVisibility.class.getName();
        SpecialPermissionChecks.class.getName();
    }

    @Override public boolean visible() { return AppVisibility.visible(context); }

    @Override public boolean notificationsAllowed() { return SpecialPermissionChecks.granted(context, "postNotifications"); }

    @Override public boolean fullScreenAllowed() { return SpecialPermissionChecks.granted(context, "fullScreenIntent"); }

    @Override public boolean interactive() {
        Object pm = context.getSystemService(Context.POWER_SERVICE);
        return pm instanceof android.os.PowerManager && ((android.os.PowerManager) pm).isInteractive();
    }

    @Override public void keepInBackground(boolean on) {
        if (on) PushLinkService.start(context); else PushLinkService.stop(context);
    }

    @Override public synchronized void watchVisibility(Runnable onChange) {
        unwatchVisibility();
        listener = visible -> onChange.run();
        AppVisibility.watch(context, listener);
    }

    @Override public synchronized void unwatchVisibility() {
        if (listener != null) AppVisibility.unwatch(listener);
        listener = null;
    }
}
