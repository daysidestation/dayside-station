package dev.daysidestation.dayside.cap.deviceowner.shell;

import android.content.Intent;

/** Android maintains this binding for a device-owner app. It starts the shell service. */
public final class DaysideOwnerService extends android.app.admin.DeviceAdminService {
    @Override public void onCreate() {
        super.onCreate();
        try {
            startForegroundService(new Intent().setClassName(this, "dev.daysidestation.dayside.shell.ShellService"));
        } catch (Exception ignored) { }
    }
}
