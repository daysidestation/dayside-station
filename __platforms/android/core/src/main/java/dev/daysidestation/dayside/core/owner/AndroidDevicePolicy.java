package dev.daysidestation.dayside.core.owner;

import android.app.ActivityManager;
import android.app.admin.DevicePolicyManager;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.os.Build;

import dev.daysidestation.dayside.api.DeviceOwner;
import dev.daysidestation.dayside.core.UnsupportedException;
import dev.daysidestation.dayside.core.spi.DeviceAdminAccess;

/**
 * DevicePolicy over DevicePolicyManager. Reads tolerate a device with no device-policy
 * service. The admin, owner and feature facts are device-owner's (DeviceAdminAccess),
 * which every capability that applies owner policy requires; the admin component is
 * device-owner's receiver.
 */
public final class AndroidDevicePolicy implements DevicePolicy {
    private final Context context;
    private final DevicePolicyManager dpm;
    private final ActivityManager activities;
    private final ComponentName admin;
    private final DeviceAdminAccess owner;

    /** @param owner device-owner's DeviceAdminAccess; null reads as "not admin, not owner". */
    public AndroidDevicePolicy(Context context, DeviceAdminAccess owner) {
        this.context = context;
        this.owner = owner;
        dpm = (DevicePolicyManager) context.getSystemService(Context.DEVICE_POLICY_SERVICE);
        activities = (ActivityManager) context.getSystemService(Context.ACTIVITY_SERVICE);
        admin = new ComponentName(context.getPackageName(), DeviceOwner.ADMIN_RECEIVER);
    }

    private DevicePolicyManager required() {
        if (dpm == null) throw new UnsupportedException("this device has no device-policy service");
        return dpm;
    }

    @Override public boolean adminActive() { return owner != null && owner.adminActive(); }

    @Override public boolean isOwner() { return owner != null && owner.isOwner(); }

    @Override public boolean adminFeature() { return owner != null && owner.adminFeature(); }

    @Override public boolean lockTaskActive() {
        try { return activities != null && activities.getLockTaskModeState() == ActivityManager.LOCK_TASK_MODE_LOCKED; }
        catch (Exception e) { return false; }
    }

    @Override public int sdk() { return Build.VERSION.SDK_INT; }

    @Override public void addPersistentPreferredHome(String packageName, String className) {
        IntentFilter filter = new IntentFilter(Intent.ACTION_MAIN);
        filter.addCategory(Intent.CATEGORY_HOME);
        filter.addCategory(Intent.CATEGORY_DEFAULT);
        required().addPersistentPreferredActivity(admin, filter, new ComponentName(packageName, className));
    }

    @Override public void clearPersistentPreferredActivities(String packageName) {
        required().clearPackagePersistentPreferredActivities(admin, packageName);
    }

    @Override public void setLockTaskPackages(String[] packages) { required().setLockTaskPackages(admin, packages); }

    @Override public void setLockTaskFeatures(int features) {
        if (Build.VERSION.SDK_INT >= 28) required().setLockTaskFeatures(admin, features);
    }

    @Override public void setKeyguardDisabled(boolean disabled) { required().setKeyguardDisabled(admin, disabled); }

    @Override public void setScreenOffTimeout(int ms) {
        if (Build.VERSION.SDK_INT < 28) throw new UnsupportedException("setSystemSetting needs Android 9 (API 28)");
        required().setSystemSetting(admin, android.provider.Settings.System.SCREEN_OFF_TIMEOUT, String.valueOf(ms));
    }

    @Override public boolean setStatusBarDisabled(boolean disabled) { return required().setStatusBarDisabled(admin, disabled); }

    @Override public void addUserRestriction(String restriction) { required().addUserRestriction(admin, restriction); }

    @Override public void clearUserRestriction(String restriction) { required().clearUserRestriction(admin, restriction); }

    @Override public void setApplicationHidden(String packageName, boolean hidden) {
        required().setApplicationHidden(admin, packageName, hidden);
    }

    @Override public boolean isApplicationHidden(String packageName) { return required().isApplicationHidden(admin, packageName); }

    @Override public void transferOwnership(String packageName, String className) {
        if (Build.VERSION.SDK_INT < 28) throw new UnsupportedException("transferOwnership needs Android 9 (API 28)");
        required().transferOwnership(admin, new ComponentName(packageName, className), null);
    }

    @Override public void setUninstallBlocked(String packageName, boolean blocked) {
        required().setUninstallBlocked(admin, packageName, blocked);
    }

    @Override public boolean isInstalled(String packageName) {
        try { context.getPackageManager().getPackageInfo(packageName, 0); return true; }
        catch (android.content.pm.PackageManager.NameNotFoundException e) { return false; }
    }

    @Override public String uninstall(String packageName) {
        String action = context.getPackageName() + ".UNINSTALL_RESULT." + System.nanoTime();
        java.util.concurrent.CountDownLatch done = new java.util.concurrent.CountDownLatch(1);
        String[] result = { "no answer from the package installer within 30 s" };
        android.content.BroadcastReceiver receiver = new android.content.BroadcastReceiver() {
            @Override public void onReceive(Context c, android.content.Intent i) {
                int status = i.getIntExtra(android.content.pm.PackageInstaller.EXTRA_STATUS, -999);
                String message = i.getStringExtra(android.content.pm.PackageInstaller.EXTRA_STATUS_MESSAGE);
                if (status == android.content.pm.PackageInstaller.STATUS_PENDING_USER_ACTION) {
                    result[0] = "the system asked for a person to confirm: this app is not allowed to uninstall without a prompt";
                } else {
                    result[0] = status == android.content.pm.PackageInstaller.STATUS_SUCCESS ? null
                            : "status " + status + (message == null ? "" : ": " + message);
                }
                done.countDown();
            }
        };
        android.content.IntentFilter filter = new android.content.IntentFilter(action);
        if (Build.VERSION.SDK_INT >= 33) context.registerReceiver(receiver, filter, android.content.Context.RECEIVER_NOT_EXPORTED);
        else context.registerReceiver(receiver, filter);
        try {
            // FLAG_MUTABLE from API 31: the installer adds its status to the intent.
            int flags = android.app.PendingIntent.FLAG_UPDATE_CURRENT | (Build.VERSION.SDK_INT >= 31 ? android.app.PendingIntent.FLAG_MUTABLE : 0);
            android.content.Intent intent = new android.content.Intent(action).setPackage(context.getPackageName());
            android.app.PendingIntent pending = android.app.PendingIntent.getBroadcast(context, 0, intent, flags);
            context.getPackageManager().getPackageInstaller().uninstall(packageName, pending.getIntentSender());
            if (!done.await(30, java.util.concurrent.TimeUnit.SECONDS)) return result[0];
            return result[0];
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            return "interrupted";
        } finally {
            try { context.unregisterReceiver(receiver); } catch (Exception ignored) { }
        }
    }
}
