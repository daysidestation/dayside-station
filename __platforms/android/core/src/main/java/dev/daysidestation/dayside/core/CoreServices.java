package dev.daysidestation.dayside.core;

import android.content.Context;
import android.net.ConnectivityManager;
import android.net.Network;

import dev.daysidestation.dayside.core.backend.Backend;
import dev.daysidestation.dayside.core.station.StationRoute;

/**
 * The parts of core that need a real Android context: crash log, heartbeat,
 * wifi telemetry, updater. Not constructed in JVM tests, where the context is null.
 */
final class CoreServices {
    final Context ctx;
    final Heartbeat heartbeat;
    final WifiLink wifiLink;
    final OwnUpdateConfirmation updateConfirmation;
    final InstallCheckPause checkPause;
    private final Runnable checkerBack = this::checkerBack;
    private final android.os.Handler handler = new android.os.Handler(android.os.Looper.getMainLooper());
    private final CoreConfig cfg;
    private final CoreContext core;

    CoreServices(CoreRuntime core, CoreConfig cfg) {
        this.core = core;
        this.ctx = (Context) core.shell().context();
        this.heartbeat = new Heartbeat(core, cfg);
        this.wifiLink = new WifiLink(ctx, cfg);
        this.cfg = cfg;
        this.updateConfirmation = new OwnUpdateConfirmation(ctx, core.accessibility(), core.log(), appLabel(ctx));
        this.checkPause = new InstallCheckPause(checker(ctx), line -> {
            core.log().add("self-update " + line);
            Diag.log("Dayside-Core", line);
        });
    }

    void start() {
        // First, so an unclean previous death is on record before anything else runs.
        CrashLog.install(ctx);
        // An update that replaced or stopped the app halfway left it to this start.
        checkPause.restore();
        // The piano bridge enabled its own accessibility service on every start
        // (WRITE_SECURE_SETTINGS, granted once over ADB). Same here, when the device asks for it.
        if (cfg.accessibilitySelfEnable()) {
            Diag.log("Dayside-Core", "enableAccessibilityService -> " + AccessibilityHub.enableOwnService(ctx, core));
        }
        // Before anything that talks to the station.
        StationRoute.start(new java.io.File(ctx.getFilesDir(), "station.json"),
                () -> cfg.stationFind() ? Backend.from(core).baseUrl() : "", cfg::stationRoams, this::stationNews);
        core.settings().onChange(key -> {
            if (key.startsWith("station.") || key.equals("webview.startUrl") || key.equals(Backend.BASE_URL)) StationRoute.refresh();
        });
        try {
            connectivity = (ConnectivityManager) ctx.getSystemService(Context.CONNECTIVITY_SERVICE);
            connectivity.registerDefaultNetworkCallback(network);
        } catch (RuntimeException notWatched) {
            connectivity = null;
            Diag.log("Dayside-Core", "network not watched for the station: " + notWatched);
        }
        heartbeat.start();
        wifiLink.start();
    }

    /** In the log store too: it is reached by its own address, so it can hear that the station is lost. */
    private void stationNews(String line) {
        Diag.log("Dayside-Core", line);
        try {
            LogEvents.emit("station.route", line.startsWith("station is at ") ? "info" : "warn", new org.json.JSONObject().put("detail", line));
        } catch (org.json.JSONException notText) { /* It is text. */ }
    }

    private ConnectivityManager connectivity;
    private final ConnectivityManager.NetworkCallback network = new ConnectivityManager.NetworkCallback() {
        @Override public void onAvailable(Network n) { StationRoute.networkChanged(); }
        @Override public void onLost(Network n) { StationRoute.networkChanged(); }
    };

    /**
     * The Android side of POST /update: the shell's installer, with this payload's
     * confirmation. Null when the shell has no installer to offer (a shell older than it).
     */
    UpdateFlow.Device updateDevice() {
        final dev.daysidestation.dayside.api.ApkUpdate.Installer shellInstaller = core.shell().apkInstaller();
        if (shellInstaller == null) return null;
        return new UpdateFlow.Device() {
            @Override public dev.daysidestation.dayside.api.ApkUpdate.ApkInfo inspect(java.io.File apk) { return shellInstaller.inspect(apk); }
            @Override public String ownPackage() { return shellInstaller.ownPackage(); }
            @Override public long installedVersionCode() { return shellInstaller.installedVersionCode(); }
            @Override public int commit(java.io.File apk) throws Exception {
                if (!shellInstaller.installsSilently()) updateConfirmation.lightScreen();
                return shellInstaller.commit(apk);
            }
            @Override public boolean installsSilently() { return shellInstaller.installsSilently(); }
            @Override public boolean autoConfirmSetting() { return cfg.updateAutoConfirm(); }
            @Override public void confirm(int sessionId) { updateConfirmation.begin(sessionId); }
            @Override public void pauseChecker() {
                if (!cfg.updatePauseChecker()) return;
                // First, so that nothing between the two can leave it off. A refused install never tells this app.
                handler.removeCallbacks(checkerBack);
                handler.postDelayed(checkerBack, UpdatePolicy.CONFIRM_WINDOW_MS);
                checkPause.pause();
            }
            @Override public void resumeChecker() { checkPause.restore(); }
        };
    }

    private void checkerBack() { checkPause.restore(); }

    private static InstallCheckPause.Device checker(Context ctx) {
        final String key = "package_verifier_enable";
        final android.content.SharedPreferences kept = ctx.getSharedPreferences("app-checker", Context.MODE_PRIVATE);
        return new InstallCheckPause.Device() {
            @Override public String read() { return android.provider.Settings.Global.getString(ctx.getContentResolver(), key); }
            @Override public void write(String value) {
                if (!android.provider.Settings.Global.putString(ctx.getContentResolver(), key, value)) throw new IllegalStateException("not written");
            }
            @Override public String kept() { return kept.getString(key, null); }
            @Override public void keep(String value) {
                if (!kept.edit().putString(key, value).commit()) throw new IllegalStateException("not kept");
            }
        };
    }

    void stop() {
        updateConfirmation.finish();
        checkPause.restore();
        wifiLink.stop();
        heartbeat.stop();
        try { if (connectivity != null) connectivity.unregisterNetworkCallback(network); } catch (RuntimeException notRegistered) { }
        StationRoute.stop();
        CrashLog.markCleanShutdown();
    }

    /** The name the system's installer dialog shows for this app. */
    private static String appLabel(Context ctx) {
        try {
            return String.valueOf(ctx.getApplicationInfo().loadLabel(ctx.getPackageManager()));
        } catch (Throwable t) {
            return "";
        }
    }
}
