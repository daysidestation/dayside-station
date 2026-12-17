package dev.daysidestation.dayside.shell;

import android.app.Activity;
import android.content.SharedPreferences;
import android.os.Bundle;
import java.util.HashSet;
import java.util.Set;
import dev.daysidestation.dayside.api.MediaPartition;
import java.util.concurrent.TimeUnit;

public final class DaysideApplication extends android.app.Application {
    private SharedPreferences phone;
    private android.os.Handler main;
    private final Runnable expire = this::applyBinding;

    @Override protected void attachBaseContext(android.content.Context base) {
        super.attachBaseContext(base);
        if (!"none".equals(BuildConfig.CONTROL_BIND)) return;
        phone = base.getSharedPreferences("phone", MODE_PRIVATE);
        main = new android.os.Handler(base.getMainLooper());
        applyBinding();
        // Clear already rendered screens as well as disk state when the owner changes.
        Set<Activity> screens = new HashSet<>();
        registerActivityLifecycleCallbacks(new ActivityLifecycleCallbacks() {
            public void onActivityCreated(Activity activity, Bundle state) {
                if (!(activity instanceof ProvisionActivity)) screens.add(activity);
            }
            public void onActivityDestroyed(Activity activity) { screens.remove(activity); }
            public void onActivityStarted(Activity activity) {}
            public void onActivityResumed(Activity activity) {}
            public void onActivityPaused(Activity activity) {}
            public void onActivityStopped(Activity activity) {}
            public void onActivitySaveInstanceState(Activity activity, Bundle state) {}
        });
        MediaPartition.onChange(() -> {
            for (Activity screen : new HashSet<>(screens)) screen.finish();
        });
        StationSession.queue.scheduleWithFixedDelay(this::refresh, 0, 6, TimeUnit.HOURS);
    }

    // Serialized with provisioning. Offline failures never extend the current lease.
    private void refresh() {
        String token = phone.getString(BuildConfig.PHONE_ORIGIN, "");
        String owner = phone.getString("partition", "");
        if (token.isEmpty() || owner.isEmpty()) return;
        try {
            org.json.JSONObject lease = StationSession.phoneBinding(token);
            if (!owner.equals(lease.getString("partition"))) throw new SecurityException();
            if (!phone.edit().putLong("bindingRevision", lease.getLong("bindingRevision"))
                    .putLong("until", lease.getLong("until")).commit()) return;
        } catch (SecurityException denied) {
            phone.edit().remove("until").commit();
        } catch (Exception offline) { return; }
        main.post(expire);
    }

    void applyBinding() {
        main.removeCallbacks(expire);
        // No credential paired (a household without scoped authentication cannot issue one): the unpartitioned store,
        // which sends to home as before. A paired credential binds the owner's partition with its lease, as below.
        if (!phone.contains(BuildConfig.PHONE_ORIGIN) || phone.getString(BuildConfig.PHONE_ORIGIN, "").isEmpty()) {
            if (MediaPartition.unenrolled()) ShellService.mediaBindingChanged();
            return;
        }
        long until = phone.getLong("until", 0);
        String owner = phone.contains(BuildConfig.PHONE_ORIGIN) ? phone.getString("partition", "") : "";
        if (MediaPartition.pinPhone(owner, until)) ShellService.mediaBindingChanged();
        if (MediaPartition.active()) main.postDelayed(expire, Math.max(1, until - System.currentTimeMillis()));
    }
}
