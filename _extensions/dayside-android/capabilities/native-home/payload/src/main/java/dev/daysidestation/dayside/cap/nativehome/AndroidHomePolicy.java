package dev.daysidestation.dayside.cap.nativehome;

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
