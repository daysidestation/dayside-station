package dev.daysidestation.dayside.cap.deviceowner;

import android.app.admin.DevicePolicyManager;
import android.content.ComponentName;
import android.content.Context;
import android.content.pm.PackageManager;

import dev.daysidestation.dayside.api.DeviceOwner;
import dev.daysidestation.dayside.core.UnsupportedException;

/** OwnerDevice over DevicePolicyManager. Reads tolerate a device with no device-policy service. */
final class AndroidOwnerDevice implements OwnerDevice {
    private final Context context;
    private final DevicePolicyManager dpm;
    private final ComponentName admin;

    AndroidOwnerDevice(Context context) {
        this.context = context;
        dpm = (DevicePolicyManager) context.getSystemService(Context.DEVICE_POLICY_SERVICE);
        admin = new ComponentName(context.getPackageName(), DeviceOwner.ADMIN_RECEIVER);
    }

    private DevicePolicyManager required() {
        if (dpm == null) throw new UnsupportedException("this device has no device-policy service");
        return dpm;
    }

    @Override public boolean adminActive() {
        try { return dpm != null && dpm.isAdminActive(admin); } catch (Exception e) { return false; }
    }

    @Override public boolean isOwner() {
        try { return dpm != null && dpm.isDeviceOwnerApp(context.getPackageName()); } catch (Exception e) { return false; }
    }

    @Override public boolean adminFeature() {
        try {
            PackageManager pm = context.getPackageManager();
            return pm != null && pm.hasSystemFeature(PackageManager.FEATURE_DEVICE_ADMIN);
        } catch (Exception e) {
            return false;
        }
    }

    @Override public void lockNow() { required().lockNow(); }

    @Override public void reboot() { required().reboot(admin); }

    /**
     * WifiManager.addNetwork, which Android 10 and later allow a device owner (and nobody
     * else outside the system). A network with the same SSID and security is updated in
     * place by the platform, so saving again changes the password rather than adding a twin.
     */
    @SuppressWarnings("deprecation")
    @Override public String saveWifi(String ssid, String psk) {
        try {
            android.net.wifi.WifiManager wm = (android.net.wifi.WifiManager) context.getApplicationContext()
                    .getSystemService(Context.WIFI_SERVICE);
            if (wm == null) return "this device has no Wi-Fi service";
            android.net.wifi.WifiConfiguration c = new android.net.wifi.WifiConfiguration();
            c.SSID = "\"" + ssid + "\"";
            c.preSharedKey = psk.length() == 64 && psk.matches("[0-9a-fA-F]+") ? psk : "\"" + psk + "\"";
            c.allowedKeyManagement.set(android.net.wifi.WifiConfiguration.KeyMgmt.WPA_PSK);
            int id = wm.addNetwork(c);
            if (id == -1) return "the system refused the network (is this app device owner?)";
            // Eligible to join when in range; the current network is not left.
            if (!wm.enableNetwork(id, false)) return "saved as network " + id + " but it could not be enabled";
            return null;
        } catch (SecurityException e) {
            return "not allowed: " + e.getMessage();
        } catch (Throwable t) {
            return t.getClass().getSimpleName() + ": " + t.getMessage();
        }
    }

    @SuppressWarnings({"deprecation", "MissingPermission"})
    @Override public java.util.List<String> scanWifi() {
        java.util.List<String> out = new java.util.ArrayList<>();
        try {
            if (dpm != null && dpm.isDeviceOwnerApp(context.getPackageName())) {
                dpm.setPermissionGrantState(admin, context.getPackageName(), android.Manifest.permission.ACCESS_FINE_LOCATION,
                        DevicePolicyManager.PERMISSION_GRANT_STATE_GRANTED);
            }
            android.net.wifi.WifiManager wm = (android.net.wifi.WifiManager) context.getApplicationContext()
                    .getSystemService(Context.WIFI_SERVICE);
            if (wm == null) return out;
            wm.startScan();
            Thread.sleep(3000);
            java.util.List<android.net.wifi.ScanResult> found = new java.util.ArrayList<>(wm.getScanResults());
            found.sort((x, y) -> Integer.compare(y.level, x.level));
            for (android.net.wifi.ScanResult r : found) {
                String ssid = r.SSID == null ? "" : r.SSID.trim();
                if (!ssid.isEmpty() && !out.contains(ssid)) out.add(ssid);
            }
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
        } catch (RuntimeException e) {
            // Not allowed or no Wi-Fi: the caller offers a typed name instead.
        }
        return out;
    }

    @SuppressWarnings({"deprecation", "MissingPermission"})
    @Override public java.util.List<String> savedWifi() {
        try {
            android.net.wifi.WifiManager wm = (android.net.wifi.WifiManager) context.getApplicationContext()
                    .getSystemService(Context.WIFI_SERVICE);
            if (wm == null) return null;
            // From Android 10 the list is empty, not refused, for an app without fine location.
            if (android.os.Build.VERSION.SDK_INT >= 29 && context.checkSelfPermission(
                    android.Manifest.permission.ACCESS_FINE_LOCATION) != android.content.pm.PackageManager.PERMISSION_GRANTED) {
                return null;
            }
            java.util.List<android.net.wifi.WifiConfiguration> list = wm.getConfiguredNetworks();
            if (list == null) return null;
            java.util.List<String> out = new java.util.ArrayList<>();
            for (android.net.wifi.WifiConfiguration c : list) {
                String s = c.SSID == null ? "" : c.SSID;
                if (s.length() >= 2 && s.startsWith("\"") && s.endsWith("\"")) s = s.substring(1, s.length() - 1);
                out.add(s);
            }
            return out;
        } catch (Throwable t) {
            return null;
        }
    }
}
