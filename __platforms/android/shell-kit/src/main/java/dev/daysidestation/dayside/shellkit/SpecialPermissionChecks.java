package dev.daysidestation.dayside.shellkit;

import android.app.NotificationManager;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.location.LocationManager;
import android.net.Uri;
import android.os.Build;
import android.os.PowerManager;
import android.provider.Settings;
import android.util.Log;

import java.util.Arrays;
import java.util.Collections;
import java.util.List;

/**
 * The app's one checker for grants a person gives in Settings: whether each is granted
 * now, and the Settings screen that grants it. A capability names the checks it needs
 * in its capability.yml (`specialPermissions:`); the notifications capability's
 * PermissionDoctor runs them, and a capability that must know (location, before it asks
 * Play services for anything) asks here too.
 *
 * What each check reads from Android is behind {@link Platform}, so JVM tests replace it.
 */
public final class SpecialPermissionChecks {
    /** The closed list. buildSrc SpecialPermissionSpec.CHECKS holds the same names. */
    public static final List<String> CHECKS = Collections.unmodifiableList(Arrays.asList(
            "postNotifications", "fullScreenIntent", "batteryUnrestricted", "nfcOn", "biometricEnrolled",
            "fineLocation", "backgroundLocation", "activityRecognition", "locationOn",
            "microphone", "camera", "nearbyDevices", "installApps", "appOnly"));

    static final String POST_NOTIFICATIONS = "android.permission.POST_NOTIFICATIONS";
    static final String FINE = "android.permission.ACCESS_FINE_LOCATION";
    static final String BACKGROUND = "android.permission.ACCESS_BACKGROUND_LOCATION";
    static final String ACTIVITY = "android.permission.ACTIVITY_RECOGNITION";
    static final String MICROPHONE = "android.permission.RECORD_AUDIO";
    static final String CAMERA = "android.permission.CAMERA";
    static final String BLUETOOTH_CONNECT = "android.permission.BLUETOOTH_CONNECT";

    /** What the checks read from Android. */
    public interface Platform {
        int sdk();
        boolean notificationsEnabled();
        /** NotificationManager.canUseFullScreenIntent(); asked only from API 34. */
        boolean canUseFullScreenIntent();
        boolean ignoringBatteryOptimizations();
        /** Null when the device has no NFC adapter. */
        Boolean nfcEnabled();
        /** BiometricManager.canAuthenticate(BIOMETRIC_STRONG) answered success. */
        boolean strongBiometricReady();
        boolean granted(String permission);
        boolean locationEnabled();
        /** PackageManager.canRequestPackageInstalls(): "Install unknown apps" allowed for this app. */
        default boolean canInstallPackages() { return false; }
    }

    private SpecialPermissionChecks() { }

    /** Whether the check passes. A check that does not apply here (no NFC adapter, an older Android) passes. */
    public static boolean granted(String check, Platform p) {
        int sdk = p.sdk();
        switch (check) {
            case "postNotifications": return p.notificationsEnabled() && (sdk < 33 || p.granted(POST_NOTIFICATIONS));
            case "fullScreenIntent": return sdk < 34 || p.canUseFullScreenIntent();
            case "batteryUnrestricted": return p.ignoringBatteryOptimizations();
            case "nfcOn": { Boolean on = p.nfcEnabled(); return on == null || on; }
            case "biometricEnrolled": return p.strongBiometricReady();
            case "fineLocation": return p.granted(FINE);
            // Before Android 10 a location grant is "all the time".
            case "backgroundLocation": return sdk < 29 ? p.granted(FINE) : p.granted(BACKGROUND);
            // Before Android 10 activity recognition is not a runtime grant.
            case "activityRecognition": return sdk < 29 || p.granted(ACTIVITY);
            case "locationOn": return p.locationEnabled();
            case "microphone": return p.granted(MICROPHONE);
            case "camera": return p.granted(CAMERA);
            // Before Android 12 Bluetooth is an install-time permission.
            case "nearbyDevices": return sdk < 31 || p.granted(BLUETOOTH_CONNECT);
            case "installApps": return sdk < 26 || p.canInstallPackages();
            // An app-only feature (the usage log): no Android grant, only its switch on This device.
            case "appOnly": return true;
            default: throw new IllegalArgumentException("unknown check");
        }
    }

    public static boolean granted(Context context, String check) {
        return granted(check, android(context));
    }

    /** The Settings screen that grants the check, for this app. */
    public static Intent grantIntent(Context context, String check) {
        String pkg = context.getPackageName();
        Uri pkgUri = Uri.parse("package:" + pkg);
        switch (check) {
            case "postNotifications":
                return new Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS).putExtra(Settings.EXTRA_APP_PACKAGE, pkg);
            case "fullScreenIntent":
                if (Build.VERSION.SDK_INT >= 34) return new Intent(Settings.ACTION_MANAGE_APP_USE_FULL_SCREEN_INTENT, pkgUri);
                return new Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS).putExtra(Settings.EXTRA_APP_PACKAGE, pkg);
            case "batteryUnrestricted":
                // The direct "Allow" dialog needs REQUEST_IGNORE_BATTERY_OPTIMIZATIONS in the
                // manifest (location declares it); without it, the list of apps.
                if (context.checkSelfPermission("android.permission.REQUEST_IGNORE_BATTERY_OPTIMIZATIONS")
                        == PackageManager.PERMISSION_GRANTED) {
                    return new Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS, pkgUri);
                }
                return new Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS);
            case "nfcOn":
                return new Intent(Settings.ACTION_NFC_SETTINGS);
            case "biometricEnrolled":
                // The enroll screen closes at once when a fingerprint is already enrolled (the button
                // seemed to do nothing): only with none enrolled; otherwise security, where they are managed.
                if (Build.VERSION.SDK_INT >= 30 && !granted(context, "biometricEnrolled")) {
                    return new Intent(Settings.ACTION_BIOMETRIC_ENROLL).putExtra(Settings.EXTRA_BIOMETRIC_AUTHENTICATORS_ALLOWED,
                            android.hardware.biometrics.BiometricManager.Authenticators.BIOMETRIC_STRONG);
                }
                return new Intent(Settings.ACTION_SECURITY_SETTINGS);
            case "locationOn":
                return new Intent(Settings.ACTION_LOCATION_SOURCE_SETTINGS);
            case "installApps":
                return new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, pkgUri);
            case "fineLocation":
            case "backgroundLocation":
            case "activityRecognition":
            case "microphone":
            case "camera":
            case "nearbyDevices":
            case "appOnly":
                // Runtime permissions: the app's own page, Permissions (location: "Allow all the time").
                return new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, pkgUri);
            default:
                throw new IllegalArgumentException("unknown check");
        }
    }

    /**
     * Opens the grant screen in a new task. A phone without that screen gets the app's own
     * page instead. False when neither could be opened.
     */
    public static boolean openGrantScreen(Context context, String check) {
        try {
            context.startActivity(grantIntent(context, check).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
            return true;
        } catch (RuntimeException noSuchScreen) {
            try {
                context.startActivity(new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS,
                        Uri.parse("package:" + context.getPackageName())).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
                return true;
            } catch (RuntimeException refused) {
                Log.w("Dayside", "no settings screen for " + check);
                return false;
            }
        }
    }

    /** The phone's own answers. Each one is false (or "absent") when Android will not say. */
    public static Platform android(Context context) {
        final Context app = context.getApplicationContext() == null ? context : context.getApplicationContext();
        return new Platform() {
            @Override public int sdk() { return Build.VERSION.SDK_INT; }

            @Override public boolean notificationsEnabled() {
                try {
                    NotificationManager m = app.getSystemService(NotificationManager.class);
                    return m != null && m.areNotificationsEnabled();
                } catch (RuntimeException unknown) { return false; }
            }

            @Override public boolean canUseFullScreenIntent() {
                if (Build.VERSION.SDK_INT < 34) return true;
                try {
                    NotificationManager m = app.getSystemService(NotificationManager.class);
                    return m != null && m.canUseFullScreenIntent();
                } catch (RuntimeException unknown) { return false; }
            }

            @Override public boolean ignoringBatteryOptimizations() {
                try {
                    PowerManager pm = app.getSystemService(PowerManager.class);
                    return pm != null && pm.isIgnoringBatteryOptimizations(app.getPackageName());
                } catch (RuntimeException unknown) { return false; }
            }

            @Override public Boolean nfcEnabled() {
                try {
                    android.nfc.NfcAdapter nfc = android.nfc.NfcAdapter.getDefaultAdapter(app);
                    return nfc == null ? null : nfc.isEnabled();
                } catch (RuntimeException unknown) { return null; }
            }

            /** USE_BIOMETRIC comes with the biometric feature. Without it the answer is false. */
            @android.annotation.SuppressLint("MissingPermission")
            @Override public boolean strongBiometricReady() {
                if (Build.VERSION.SDK_INT < 30) return false;
                try {
                    android.hardware.biometrics.BiometricManager b = app.getSystemService(android.hardware.biometrics.BiometricManager.class);
                    return b != null && b.canAuthenticate(android.hardware.biometrics.BiometricManager.Authenticators.BIOMETRIC_STRONG)
                            == android.hardware.biometrics.BiometricManager.BIOMETRIC_SUCCESS;
                } catch (RuntimeException unknown) { return false; }
            }

            @Override public boolean granted(String permission) {
                try {
                    return app.checkSelfPermission(permission) == PackageManager.PERMISSION_GRANTED;
                } catch (RuntimeException unknown) { return false; }
            }

            @Override public boolean canInstallPackages() {
                try { return Build.VERSION.SDK_INT < 26 || app.getPackageManager().canRequestPackageInstalls(); }
                catch (RuntimeException unknown) { return false; }
            }

            @Override public boolean locationEnabled() {
                try {
                    LocationManager lm = app.getSystemService(LocationManager.class);
                    return lm != null && (Build.VERSION.SDK_INT < 28 || lm.isLocationEnabled());
                } catch (RuntimeException unknown) { return false; }
            }
        };
    }
}
