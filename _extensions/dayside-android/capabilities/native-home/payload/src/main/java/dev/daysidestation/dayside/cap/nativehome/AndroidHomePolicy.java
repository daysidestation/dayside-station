package dev.daysidestation.dayside.cap.nativehome;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.pm.ActivityInfo;
import android.content.pm.ResolveInfo;
import android.app.admin.DevicePolicyManager;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.content.pm.PackageManager;

import dev.daysidestation.dayside.api.DeviceOwner;
import dev.daysidestation.dayside.api.HomeHost;

/** The real one. DONT_KILL_APP: the app keeps running through the alias change. */
final class AndroidHomePolicy implements HomePolicy {
    private final Context context;

    AndroidHomePolicy(Context context) { this.context = context; }

    private ComponentName alias() { return new ComponentName(context.getPackageName(), HomeHost.HOME_ALIAS); }
    private ComponentName admin() { return new ComponentName(context.getPackageName(), DeviceOwner.ADMIN_RECEIVER); }
    private DevicePolicyManager dpm() { return (DevicePolicyManager) context.getSystemService(Context.DEVICE_POLICY_SERVICE); }

    @Override public String aliasState() {
        try {
            return context.getPackageManager().getComponentEnabledSetting(alias()) == PackageManager.COMPONENT_ENABLED_STATE_ENABLED
                    ? "enabled" : "disabled";
        } catch (Throwable t) {
            return "unknown";
        }
    }

    @Override public String setAlias(boolean enabled) {
        try {
            context.getPackageManager().setComponentEnabledSetting(alias(),
                    enabled ? PackageManager.COMPONENT_ENABLED_STATE_ENABLED : PackageManager.COMPONENT_ENABLED_STATE_DISABLED,
                    PackageManager.DONT_KILL_APP);
            String now = aliasState();
            return (enabled ? "enabled" : "disabled").equals(now) ? null : "the alias is still " + now;
        } catch (Throwable t) {
            return t.getClass().getSimpleName() + ": " + t.getMessage();
        }
    }

    @Override public String preferHome() {
        try {
            DevicePolicyManager d = dpm();
            if (d == null || !d.isDeviceOwnerApp(context.getPackageName())) return "not device owner";
            IntentFilter filter = new IntentFilter(Intent.ACTION_MAIN);
            filter.addCategory(Intent.CATEGORY_HOME);
            filter.addCategory(Intent.CATEGORY_DEFAULT);
            d.addPersistentPreferredActivity(admin(), filter, alias());
            return null;
        } catch (Throwable t) {
            return t.getClass().getSimpleName() + ": " + t.getMessage();
        }
    }

    private static final String VISIT = "android-visit";

    @Override public boolean launchSystemHome() {
        Intent home = new Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_HOME)
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        for (ResolveInfo result : context.getPackageManager().queryIntentActivities(home,
                PackageManager.MATCH_DEFAULT_ONLY | PackageManager.MATCH_SYSTEM_ONLY)) {
            ActivityInfo info = result.activityInfo;
            if (info == null || !info.exported || context.getPackageName().equals(info.packageName)) continue;
            // HomeActivity is private, excluded from Recents, and its HOME alias is now disabled.
            NotificationManager manager = context.getSystemService(NotificationManager.class);
            if (manager == null || !manager.areNotificationsEnabled()) return false;
            manager.createNotificationChannel(new NotificationChannel(VISIT, "Android visit", NotificationManager.IMPORTANCE_LOW));
            if (manager.getNotificationChannel(VISIT).getImportance() == NotificationManager.IMPORTANCE_NONE) return false;
            Intent back = new Intent().setClassName(context, HomeHost.ACTIVITY)
                    .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_REORDER_TO_FRONT);
            manager.notify(VISIT, 1, new Notification.Builder(context, VISIT)
                    .setSmallIcon(android.R.drawable.ic_lock_lock)
                    .setContentTitle("Return to Dayside")
                    .setContentIntent(PendingIntent.getActivity(context, 0, back, PendingIntent.FLAG_IMMUTABLE))
                    .setOngoing(true).build());
            context.startActivity(home.setClassName(info.packageName, info.name));
            return true;
        }
        return false;
    }

    @Override public void dismissReturnNotification() {
        NotificationManager manager = context.getSystemService(NotificationManager.class);
        if (manager != null) manager.cancel(VISIT, 1);
    }

    @Override public String clearPreferred() {
        try {
            DevicePolicyManager d = dpm();
            if (d == null || !d.isDeviceOwnerApp(context.getPackageName())) return null;   // nothing was set
            d.clearPackagePersistentPreferredActivities(admin(), context.getPackageName());
            return null;
        } catch (Throwable t) {
            return t.getClass().getSimpleName() + ": " + t.getMessage();
        }
    }
}
