package dev.daysidestation.dayside.shell;

import android.app.Activity;
import android.content.SharedPreferences;
import android.os.Bundle;
import java.util.HashSet;
import java.util.Set;
import dev.daysidestation.dayside.api.MediaPartition;
import dev.daysidestation.dayside.api.PayloadState;
import dev.daysidestation.dayside.shellkit.LostCover;
import java.util.concurrent.TimeUnit;

public final class DaysideApplication extends android.app.Application {
    private SharedPreferences phone;
    private android.os.Handler main;
    private final Runnable expire = this::applyBinding;

    @Override protected void attachBaseContext(android.content.Context base) {
        super.attachBaseContext(base);
        ResumedWindow resumed = new ResumedWindow();
        registerActivityLifecycleCallbacks(new ActivityLifecycleCallbacks() {
            public void onActivityResumed(Activity activity) { resumed.resume(activity); }
            public void onActivityPaused(Activity activity) { resumed.pause(activity); }
            public void onActivityCreated(Activity activity, Bundle state) {}
            public void onActivityStarted(Activity activity) {}
            public void onActivityStopped(Activity activity) {}
            public void onActivitySaveInstanceState(Activity activity, Bundle state) {}
            public void onActivityDestroyed(Activity activity) { resumed.pause(activity); }
        });
        // Before any window: a device marked lost shows nothing while its payload loads.
        LostCover.install(this, PayloadState.deviceLost(PayloadState.dir(
                new java.io.File(base.getFilesDir(), "payloads"))).exists());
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
        boolean hasCredential = !BuildConfig.PHONE_ORIGIN.isEmpty()
                && !phone.getString(BuildConfig.PHONE_ORIGIN, "").isEmpty();
        String owner = phone.getString("partition", "");
        long until = phone.getLong("until", 0);
        if (MediaPartition.applyPhoneBinding(BuildConfig.PHONE_BINDING_REQUIRED, hasCredential, owner, until)) {
            ShellService.mediaBindingChanged();
        }
        if (hasCredential && MediaPartition.active()) {
            main.postDelayed(expire, Math.max(1, until - System.currentTimeMillis()));
        }
    }
}
