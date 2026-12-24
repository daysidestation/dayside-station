package dev.daysidestation.dayside.shell;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.Service;
import android.content.Intent;
import android.os.IBinder;
import android.util.Log;

import dev.daysidestation.dayside.api.ShellComponents;
import dev.daysidestation.dayside.api.ShellServices;

import java.io.File;

/**
 * The shell's foreground service. It owns only what Android binds to the installed
 * package and hands everything else to a hot-swappable payload.
 *
 * Rule for editing this file: if it can live in the payload, it does not belong here.
 */
public class ShellService extends Service implements ShellServer.Host {
    private static final String TAG = "Dayside";
    /** Minimal importance: no status-bar icon, no sound, and the notice sits at the bottom of the shade. */
    private static final String CHANNEL_ID = "dayside_service";
    /** The earlier, louder channel; removed so its settings do not linger. */
    private static final String OLD_CHANNEL_ID = "dayside_shell";
    private static final int NOTIFICATION_ID = 2;

    private static volatile ShellService INSTANCE;
    private ControlTrust trust;
    private static final String LEGACY_DISABLED = java.util.UUID.randomUUID().toString();

    /** Lifeline socket read timeout: a client that connects and sends nothing gives its thread back. */
    private static final int LIFELINE_READ_TIMEOUT_MS = 5000;
    private static final java.util.concurrent.atomic.AtomicBoolean CRASH_HANDLER_INSTALLED =
            new java.util.concurrent.atomic.AtomicBoolean();
    /** A process start is counted once, however often the service is created in it. */
    private static final java.util.concurrent.atomic.AtomicBoolean START_COUNTED =
            new java.util.concurrent.atomic.AtomicBoolean();
    private CrashLoopGuard crashGuard;

    /** Read by lifeline threads and by the component listener, written on the main thread. */
    private volatile PayloadLoader loader;
    private ShellServer lifeline;
    private volatile String notificationText = "Starting…";

    static void mediaBindingChanged() {
        ShellService service = INSTANCE;
        PayloadLoader active = service == null ? null : service.loader;
        if (active != null) active.requestRestart();
    }

    static boolean isRunning() { return INSTANCE != null; }

    /**
     * Called by a manifest-declared component when Android binds or unbinds it.
     * Pass null as instance on unbind.
     */
    public static void publishComponent(String name, Object instance) {
        ShellComponents.publish(name, instance);
    }

    @Override
    public void onCreate() {
        super.onCreate();
        trust = PairControl.trust(this);
        StationSession.start(this);
        INSTANCE = this;
        ShellComponents.setListener((name, instance) -> {
            PayloadLoader l = loader;
            if (l != null) l.onShellComponent(name, instance);
        });
        ShellLog.install(this);
        if (BuildConfig.PERSISTENT_SERVICE) createNotificationChannel();
        else removeServiceChannels();
        ShellLog.note("SHELL", "service created, device=" + BuildConfig.DEVICE_ID + " versionCode=" + versionCode()
                + (BuildConfig.PERSISTENT_SERVICE ? "" : " (on demand)"));
        // Only a device that is operated remotely needs reviving after a crash or a kill.
        if (BuildConfig.PERSISTENT_SERVICE) {
            installRestartOnCrash();
            ShellKeepAlive.schedule(this);
        }
        crashGuard = new CrashLoopGuard(getFilesDir());
        if (START_COUNTED.compareAndSet(false, true)) guardAgainstCrashLoop();
    }

    /**
     * Count this process start; at the limit, give the device back (see CrashLoopGuard).
     * Runs before the payload boots, so a payload that would apply the policy again finds
     * the owner hold already set.
     */
    private void guardAgainstCrashLoop() {
        final CrashLoopGuard guard = crashGuard;
        long installedAt = 0;
        try { installedAt = getPackageManager().getPackageInfo(getPackageName(), 0).lastUpdateTime; } catch (Exception ignored) { }
        int starts = guard.recordStart(System.currentTimeMillis(), installedAt);
        if (CrashLoopGuard.tripped(starts)) {
            String why = "crash loop: " + starts + " starts in a row without " + (CrashLoopGuard.HEALTHY_AFTER_MS / 1000) + " s up";
            OwnerRelease.Device device = ownerDevice();
            String outcome;
            if (device == null || !device.isOwner()) {
                outcome = "not device owner: nothing to release";
            } else {
                ShellServer.Reply r = OwnerRelease.run(device, why);
                outcome = "release status " + r.status + ": " + r.body;
            }
            ShellLog.note("CRASHLOOP", why + "; " + outcome);
            guard.recordTrip(System.currentTimeMillis(), starts, outcome);
        }
        new android.os.Handler(android.os.Looper.getMainLooper()).postDelayed(
                () -> guard.markHealthy(System.currentTimeMillis()), CrashLoopGuard.HEALTHY_AFTER_MS);
    }

    /**
     * Before the default handler kills the process, set an alarm that starts the service again.
     * Installed once per process: a second service creation would otherwise wrap the first
     * handler and set the alarm twice for one crash.
     */
    private void installRestartOnCrash() {
        if (!CRASH_HANDLER_INSTALLED.compareAndSet(false, true)) return;
        final Thread.UncaughtExceptionHandler prev = Thread.getDefaultUncaughtExceptionHandler();
        final android.content.Context app = getApplicationContext();
        Thread.setDefaultUncaughtExceptionHandler((thread, ex) -> {
            try {
                ShellLog.note("CRASH", "uncaught on " + thread.getName() + ": " + ex + ", restart alarm set");
                ShellKeepAlive.soon(app, 3_000L);
            } catch (Throwable ignored) { }
            if (prev != null) prev.uncaughtException(thread, ex);
        });
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        if (BuildConfig.PERSISTENT_SERVICE) postNotification();
        boot();
        return BuildConfig.PERSISTENT_SERVICE ? START_STICKY : START_NOT_STICKY;
    }

    /**
     * The lifeline (where the device has one) and the payload: from a start, or from a bind
     * (a background job, which Android 12+ lets bind but not start a service: ShellStart.hold).
     */
    private void boot() {
        // The lifeline comes up before the payload, so a payload that hangs on
        // start still leaves rollback reachable.
        // control.bind none: this device has no lifeline, as it has no control API.
        if (lifeline == null && dev.daysidestation.dayside.api.ControlBind.listens(BuildConfig.CONTROL_BIND)) {
            ShellServer server = new ShellServer(this,
                    dev.daysidestation.dayside.api.ControlBind.host(BuildConfig.CONTROL_BIND),
                    BuildConfig.LIFELINE_PORT, trust);
            try {
                server.start(LIFELINE_READ_TIMEOUT_MS, true);
                lifeline = server;
                ShellLog.note("SHELL", "lifeline on :" + BuildConfig.LIFELINE_PORT + " (" + BuildConfig.CONTROL_BIND + ")");
            } catch (Exception e) {
                // lifeline stays null, so the next onStartCommand (the keep-alive alarm) tries again.
                Log.e(TAG, "lifeline failed to start", e);
                ShellLog.note("SHELL", "lifeline FAILED: " + e.getMessage());
                try { server.stop(); } catch (Throwable ignored) { }
            }
        }
        if (loader == null) {
            try {
                PayloadLoader l = new PayloadLoader(this, new Shell(), versionCode());
                String recovery = crashGuard.recoveryReason();
                if (recovery != null) l.store().recordRecovery(recovery);
                l.boot();
                loader = l;
            } catch (Exception e) {
                ShellLog.note("SHELL", "payload unavailable: " + e.getMessage());
                dev.daysidestation.dayside.api.PayloadStart.failed(e.getMessage());
            }
        }
    }

    @Override
    public void onDestroy() {
        ShellLog.note("SHELL", "service destroying");
        PayloadLoader l = loader;
        loader = null;
        if (l != null) l.shutdown();
        if (lifeline != null) { lifeline.stop(); lifeline = null; }
        ShellComponents.setListener(null);
        INSTANCE = null;
        super.onDestroy();
    }

    @Override public IBinder onBind(Intent intent) {
        // Held by a background job (ShellStart.hold): boot as a start would, and stay while bound.
        ShellLog.note("SHELL", "held by a background job");
        boot();
        return new android.os.Binder();
    }

    @Override public PayloadLoader loaderOrNull() { return loader; }

    @Override public org.json.JSONObject crashGuard() {
        CrashLoopGuard g = crashGuard;
        return g == null ? null : g.status();
    }

    /** The lifeline's POST /update: the same flow and checks as the payload's. */
    @Override public dev.daysidestation.dayside.api.ApkUpdate.Committed installApk(String url, String sha256) throws Exception {
        return dev.daysidestation.dayside.api.ApkUpdate.run(url, sha256, new File(getCacheDir(), "lifeline-update.apk"),
                (from, dest) -> dev.daysidestation.dayside.api.ApkUpdate.download(from, dest,
                        dev.daysidestation.dayside.api.ApkUpdate.MAX_BYTES, "apk"),
                new ShellApkInstaller(this), () -> { });
    }

    /**
     * The device-owner calls behind the lifeline's POST /owner/release and the crash-loop guard. Null on a device
     * with no device-policy service. The admin receiver is named, not referenced: the
     * device-owner capability's shell half declares it, and this module cannot see it. A
     * build without that capability has no admin receiver; isOwner() is then false and
     * nothing else is called.
     */
    @Override public OwnerRelease.Device ownerDevice() {
        final android.app.admin.DevicePolicyManager dpm =
                (android.app.admin.DevicePolicyManager) getSystemService(DEVICE_POLICY_SERVICE);
        if (dpm == null) return null;
        final android.content.ComponentName admin = new android.content.ComponentName(getPackageName(), dev.daysidestation.dayside.api.DeviceOwner.ADMIN_RECEIVER);
        return new OwnerRelease.Device() {
            @Override public boolean isOwner() {
                try { return dpm.isDeviceOwnerApp(getPackageName()); } catch (Exception e) { return false; }
            }
            @Override public boolean setHold(String why) {
                return dev.daysidestation.dayside.api.OwnerHold.set(dev.daysidestation.dayside.api.OwnerHold.payloadDir(getFilesDir()), why);
            }
            @Override public void clearPreferredHome() { dpm.clearPackagePersistentPreferredActivities(admin, getPackageName()); }
            @Override public void clearLockTaskPackages() { dpm.setLockTaskPackages(admin, new String[0]); }
            @Override public void enableStatusBar() { dpm.setStatusBarDisabled(admin, false); }
            @Override public void enableKeyguard() { dpm.setKeyguardDisabled(admin, false); }
            @Override public boolean hasNativeHome() { return BuildConfig.NATIVE_HOME; }
            @Override public void disableHomeAlias() {
                getPackageManager().setComponentEnabledSetting(
                        new android.content.ComponentName(getPackageName(), dev.daysidestation.dayside.api.HomeHost.HOME_ALIAS),
                        android.content.pm.PackageManager.COMPONENT_ENABLED_STATE_DISABLED, android.content.pm.PackageManager.DONT_KILL_APP);
            }
            @Override public void stopLockTask() {
                // The kiosk Activity, when one exists, is the task that is locked.
                final Object host = ShellComponents.get(dev.daysidestation.dayside.api.KioskHost.COMPONENT);
                if (!(host instanceof dev.daysidestation.dayside.api.KioskHost)) return;
                final Object activity = ((dev.daysidestation.dayside.api.KioskHost) host).activity();
                if (!(activity instanceof android.app.Activity)) return;
                new android.os.Handler(android.os.Looper.getMainLooper()).post(() -> {
                    try { ((android.app.Activity) activity).stopLockTask(); } catch (Throwable ignored) { }
                });
            }
        };
    }

    @Override public int versionCode() {
        try {
            android.content.pm.PackageInfo info = getPackageManager().getPackageInfo(getPackageName(), 0);
            // getLongVersionCode() arrived in API 28. Below that the call is a NoSuchMethodError,
            // which the catch below would not stop, so read the old field instead.
            return android.os.Build.VERSION.SDK_INT >= 28 ? (int) info.getLongVersionCode() : info.versionCode;
        } catch (Exception e) { return -1; }
    }

    /** An on-demand device shows no service notice, so its (earlier) channels are removed. */
    private void removeServiceChannels() {
        NotificationManager manager = getSystemService(NotificationManager.class);
        manager.deleteNotificationChannel(CHANNEL_ID);
        manager.deleteNotificationChannel(OLD_CHANNEL_ID);
    }

    /** The app's name as Android shows it: the manifest label, from the device file's label:. */
    private String appLabel() {
        CharSequence label = getApplicationInfo().loadLabel(getPackageManager());
        return label == null || label.length() == 0 ? "Home" : label.toString();
    }

    private void createNotificationChannel() {
        NotificationManager manager = getSystemService(NotificationManager.class);
        NotificationChannel channel = new NotificationChannel(CHANNEL_ID, "Running in the background", NotificationManager.IMPORTANCE_MIN);
        channel.setDescription("Keeps the app ready in the background");
        // The app's notification group, named as the device file names the app (D16).
        manager.createNotificationChannelGroup(new android.app.NotificationChannelGroup("dayside", appLabel()));
        channel.setGroup("dayside");
        manager.createNotificationChannel(channel);
        manager.deleteNotificationChannel(OLD_CHANNEL_ID);
    }

    private void postNotification() {
        // The household mark lives in shell-kit, which only the phone-style devices ship;
        // the kiosks keep the stock glyph.
        int icon = getResources().getIdentifier("ic_dayside_small", "drawable", getPackageName());
        Notification n = new Notification.Builder(this, CHANNEL_ID)
                .setContentTitle(appLabel())
                .setContentText(notificationText)
                .setSmallIcon(icon != 0 ? icon : android.R.drawable.ic_menu_info_details)
                .setOngoing(true)
                .build();
        startForeground(NOTIFICATION_ID, n);
    }

    private final class Shell implements ShellServices {
        @Override public Object context() { return ShellService.this; }
        @Override public String deviceId() { return BuildConfig.DEVICE_ID; }
        @Override public int shellVersionCode() { return versionCode(); }
        @Override public String controlToken() { return LEGACY_DISABLED; }
        @Override public boolean acceptsControl(String token, boolean recovery) { return trust.accepts(token, recovery); }
        @Override public void watchControl(String token, Runnable abort) { trust.watch(token, abort); }
        @Override public void forgetControl(Runnable abort) { trust.forget(abort); }
        @Override public String stationOrigin() { return BuildConfig.STATION_ORIGIN; }
        @Override public boolean mediaReplayAllowed() {
            if (!"none".equals(BuildConfig.CONTROL_BIND)) return true;
            // Nothing paired: there is no owner partition to confirm, and a home without scoped sign-in has no
            // binding route to ask (it answers 404), so what waited here would never be sent.
            if (dev.daysidestation.dayside.api.MediaPartition.shared()) return true;
            String credential = phoneCredential(phoneOrigin());
            if (credential.isEmpty()) return false;
            try {
                org.json.JSONObject lease = StationSession.phoneBinding(credential);
                return dev.daysidestation.dayside.api.MediaPartition.matches(lease.getString("partition"))
                        && credential.equals(phoneCredential(phoneOrigin()));
            } catch (Exception unavailable) { return false; }
        }
        @Override public long phoneBindingRevision() {
            return getSharedPreferences("phone", MODE_PRIVATE).getLong("bindingRevision", 0);
        }
        @Override public String phoneOrigin() { return BuildConfig.PHONE_ORIGIN; }
        @Override public String phoneCredential(String origin) {
            if (origin == null || origin.isEmpty() || !origin.equals(phoneOrigin())) return "";
            return onEmulator() && !BuildConfig.INBOX_EMULATOR ? "" : ProvisionActivity.phoneToken(ShellService.this);
        }
        @Override public String tabletCredential(String origin) {
            return TabletCredential.read(ShellService.this, origin);
        }
        @Override public File payloadDir() {
            PayloadLoader l = loader;
            return l == null ? new File(getFilesDir(), "payloads") : l.store().dir();
        }
        @Override public Object component(String name) { return ShellComponents.get(name); }
        @Override public void updateNotification(String text) {
            notificationText = text == null ? "" : text;
            if (BuildConfig.PERSISTENT_SERVICE) postNotification();
        }
        @Override public String requestPayloadSwap(String url, String sha256) {
            PayloadLoader l = loader;
            return l == null ? "refused: loader not ready" : l.requestSwap(url, sha256);
        }
        @Override public String requestPayloadRollback() {
            PayloadLoader l = loader;
            return l == null ? "refused: loader not ready" : l.requestRollback();
        }
        @Override public String requestPayloadRestart() {
            PayloadLoader l = loader;
            return l == null ? "refused: loader not ready" : l.requestRestart();
        }
        @Override public String payloadStatusJson() {
            PayloadLoader l = loader;
            return l == null ? "{\"ok\":false,\"error\":\"loader not ready\"}" : l.status().toString();
        }
        @Override public void note(String kind, String message) { ShellLog.note(kind, message); }
        @Override public dev.daysidestation.dayside.api.ApkUpdate.Installer apkInstaller() { return new ShellApkInstaller(ShellService.this); }
    }

    /** An Android emulator (the SDK images), from Build: the same test as the payload's inbox. */
    static boolean onEmulator() {
        String f = String.valueOf(android.os.Build.FINGERPRINT).toLowerCase(java.util.Locale.ROOT);
        String h = String.valueOf(android.os.Build.HARDWARE).toLowerCase(java.util.Locale.ROOT);
        String p = String.valueOf(android.os.Build.PRODUCT).toLowerCase(java.util.Locale.ROOT);
        return f.startsWith("generic") || f.contains("/sdk_gphone") || f.contains("emulator")
                || h.equals("ranchu") || h.equals("goldfish") || p.startsWith("sdk_gphone") || p.contains("emulator");
    }
}
