package dev.daysidestation.dayside.cap.deviceowner;

import android.content.Context;

import dev.daysidestation.dayside.api.DeviceOwner;
import dev.daysidestation.dayside.api.OwnerHold;
import dev.daysidestation.dayside.core.Capability;
import dev.daysidestation.dayside.core.CoreContext;
import dev.daysidestation.dayside.core.Replies;
import dev.daysidestation.dayside.core.Requests;
import dev.daysidestation.dayside.core.Router;
import dev.daysidestation.dayside.core.UnsupportedException;
import dev.daysidestation.dayside.core.spi.DeviceAdminAccess;
import dev.daysidestation.dayside.core.spi.OwnerPolicyControl;
import dev.daysidestation.dayside.core.spi.OwnerPolicyHolder;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.File;
import java.nio.charset.StandardCharsets;
import java.util.List;

/**
 * Device ownership with no kiosk attached: the admin and owner facts, lockNow and reboot,
 * for every capability that needs them (DeviceAdminAccess), GET /device-owner, the owner
 * hold with the release and resume of every capability's owner policy, and the fallback
 * Wi-Fi network.
 *
 * Becoming owner is done on the device (`dpm set-device-owner`); giving ownership up is
 * the shell half's adb-only release receiver, never a network route. What this capability
 * releases over the network is owner policy, which is reversible: the capabilities that
 * apply it (lockdown, native-home) provide {@link OwnerPolicyHolder}, and this one sets
 * the owner hold and calls each of them.
 */
public final class DeviceOwnerCapability implements Capability {
    /** WPA2: 8 to 63 characters, or 64 hex digits. */
    static final int PSK_MIN = 8, PSK_MAX = 64;
    static final int SSID_MAX_BYTES = 32;

    private CoreContext core;
    private volatile OwnerDevice device;
    /** Test seam: the JVM has no device-policy service. */
    void useDeviceForTest(OwnerDevice d) { device = d; }

    @Override public String name() { return "device-owner"; }

    /**
     * Made on first use rather than at start, so a capability that starts before this one
     * (capabilities start in the order the device file lists them) still reads true facts.
     * Null with no Android context (JVM tests).
     */
    private OwnerDevice device() {
        OwnerDevice d = device;
        if (d != null) return d;
        Object ctx = core == null || core.shell() == null ? null : core.shell().context();
        if (!(ctx instanceof Context)) return null;
        synchronized (this) {
            if (device == null) device = new AndroidOwnerDevice((Context) ctx);
            return device;
        }
    }

    private final DeviceAdminAccess admin = new DeviceAdminAccess() {
        @Override public boolean adminActive() { OwnerDevice d = device(); return d != null && d.adminActive(); }
        @Override public boolean isOwner() { OwnerDevice d = device(); return d != null && d.isOwner(); }
        @Override public boolean adminFeature() { OwnerDevice d = device(); return d != null && d.adminFeature(); }
        @Override public void lockNow() {
            OwnerDevice d = device();
            if (d == null || !d.adminActive()) throw new UnsupportedException("device admin required");
            d.lockNow();
        }
        @Override public void reboot() {
            OwnerDevice d = device();
            if (d == null || !d.isOwner()) throw new UnsupportedException("device owner required");
            d.reboot();
        }
    };

    private File payloadDir() { return core.shell().payloadDir(); }

    private final OwnerPolicyControl control = new OwnerPolicyControl() {
        @Override public String releaseAll(String why) { return release(why); }
        @Override public String hold() { return OwnerHold.reason(payloadDir()); }
    };

    @Override public void register(CoreContext core) {
        this.core = core;
        core.services().provide(DeviceAdminAccess.class, admin);
        core.services().provide(OwnerPolicyControl.class, control);
        core.services().provide(dev.daysidestation.dayside.core.spi.OwnerWifi.class, wifi);
        Router router = core.router();
        router.route("GET", "/device-owner", req -> Router.Response.json(200, status()));
        // Undo every owner policy and stop applying any until resume. Ownership itself stays.
        router.route("POST", "/device-owner/release", req -> {
            if (!admin.isOwner()) {
                return Router.Response.error(409, "not_device_owner", "message", "this app is not device owner; there is no owner policy to release");
            }
            String failed = release("released by request");
            JSONObject o = failed == null ? Replies.ok().put("released", true) : Replies.err("release_incomplete").put("message", failed);
            o.put("ownerHold", jsonOrNull(control.hold())).put("holders", holderNames())
                    .put("note", "owner policy is released and stays released until POST /device-owner/resume");
            return Router.Response.json(failed == null ? 200 : 500, o);
        });
        router.route("POST", "/device-owner/resume", req -> {
            if (!OwnerHold.clear(payloadDir())) return Router.Response.error(500, "internal", "message", "the owner hold could not be removed");
            core.shell().note("OWNER", "owner hold cleared by request");
            StringBuilder failed = new StringBuilder();
            for (OwnerPolicyHolder h : core.services().all(OwnerPolicyHolder.class)) {
                String f;
                try { f = h.resumeOwnerPolicy(); } catch (Throwable t) { f = t.getClass().getSimpleName() + ": " + t.getMessage(); }
                if (f != null) failed.append(failed.length() == 0 ? "" : "; ").append(h.name()).append(": ").append(f);
            }
            JSONObject o = failed.length() == 0 ? Replies.ok().put("resumed", true)
                    : Replies.err("resume_incomplete").put("message", failed.toString());
            o.put("ownerHold", JSONObject.NULL).put("deviceOwner", admin.isOwner()).put("holders", holderNames());
            return Router.Response.json(failed.length() == 0 ? 200 : 500, o);
        });
        // The fallback network: one more Wi-Fi network (a parent's hotspot) the device joins
        // when home's is gone. The password is never stored here, logged or returned.
        router.route("POST", "/device-owner/wifi", req -> {
            JSONObject body = Requests.body(req);
            String ssid = body.opt("ssid") instanceof String ? (String) body.opt("ssid") : null;
            String psk = body.opt("psk") instanceof String ? (String) body.opt("psk") : null;
            String bad = wifiRefusal(ssid, psk);
            if (bad != null) throw new IllegalArgumentException(bad);
            OwnerDevice d = device();
            if (d == null || !d.isOwner()) throw new UnsupportedException("device owner required");
            String failed = d.saveWifi(ssid, psk);
            core.shell().note("OWNER", "fallback Wi-Fi '" + ssid + "' " + (failed == null ? "saved" : "NOT saved: " + failed));
            if (failed != null) return Router.Response.json(200, Replies.err("wifi_not_saved").put("ssid", ssid).put("message", failed));
            return Router.Response.json(200, Replies.ok().put("ssid", ssid).put("saved", true));
        });
        router.route("GET", "/device-owner/wifi", req -> {
            OwnerDevice d = device();
            List<String> saved = d == null ? null : d.savedWifi();
            return Router.Response.json(200, Replies.ok().put("saved", saved == null ? JSONObject.NULL : new JSONArray(saved))
                    .put("note", saved == null ? "the system does not list saved networks to this app (Android 10 and later need location permission for it); a saved network is in the shell log" : ""));
        });
    }

    /** Wi-Fi for another capability's screen (the native home's parent menu). */
    private final dev.daysidestation.dayside.core.spi.OwnerWifi wifi = new dev.daysidestation.dayside.core.spi.OwnerWifi() {
        @Override public List<String> scan() {
            OwnerDevice d = device();
            return d == null ? new java.util.ArrayList<>() : d.scanWifi();
        }

        @Override public String join(String ssid, String password) {
            String bad = wifiRefusal(ssid, password);
            if (bad != null) return bad.replace("body needs 'ssid'", "the network needs a name").replace("body needs 'psk' (the network's WPA2 password)", "the network needs its password").replace("'psk'", "the password").replace("'ssid'", "the name");
            OwnerDevice d = device();
            if (d == null || !d.isOwner()) return "this app is not device owner";
            String failed = d.saveWifi(ssid, password);
            core.shell().note("OWNER", "Wi-Fi '" + ssid + "' " + (failed == null ? "saved from the home" : "NOT saved from the home: " + failed));
            return failed;
        }
    };

    @Override public void start() { }

    @Override public void stop() { }

    /** Set the hold, then release every holder, each tried even when one before it failed. */
    private String release(String why) {
        if (!OwnerHold.set(payloadDir(), why)) return "the owner hold could not be stored";
        StringBuilder failed = new StringBuilder();
        for (OwnerPolicyHolder h : core.services().all(OwnerPolicyHolder.class)) {
            String f;
            try { f = h.releaseOwnerPolicy(); } catch (Throwable t) { f = t.getClass().getSimpleName() + ": " + t.getMessage(); }
            if (f != null) failed.append(failed.length() == 0 ? "" : "; ").append(h.name()).append(": ").append(f);
        }
        core.shell().note("OWNER", "owner policy released (" + why + ")" + (failed.length() == 0 ? "" : ": " + failed));
        return failed.length() == 0 ? null : failed.toString();
    }

    /** Null when the pair can be a WPA2 network, else why not. Never quotes the password. */
    static String wifiRefusal(String ssid, String psk) {
        if (ssid == null || ssid.isEmpty()) return "body needs 'ssid'";
        if (ssid.getBytes(StandardCharsets.UTF_8).length > SSID_MAX_BYTES) return "'ssid' is longer than 32 bytes";
        if (ssid.contains("\"")) return "'ssid' may not contain a double quote";
        if (psk == null) return "body needs 'psk' (the network's WPA2 password)";
        if (psk.length() < PSK_MIN || psk.length() > PSK_MAX) return "'psk' must be 8 to 63 characters, or 64 hex digits";
        if (psk.length() == PSK_MAX && !psk.matches("[0-9a-fA-F]+")) return "a 64-character 'psk' must be hex digits";
        if (psk.contains("\"")) return "'psk' may not contain a double quote";
        return null;
    }

    private JSONArray holderNames() {
        JSONArray a = new JSONArray();
        for (OwnerPolicyHolder h : core.services().all(OwnerPolicyHolder.class)) a.put(h.name());
        return a;
    }

    private static Object jsonOrNull(String s) { return s == null ? JSONObject.NULL : s; }

    private String ownPackage() {
        Object ctx = core.shell() == null ? null : core.shell().context();
        return ctx instanceof Context ? ((Context) ctx).getPackageName() : "<package>";
    }

    /** GET /device-owner. The release command is what to run from adb; it is not an API. */
    JSONObject status() throws Exception {
        String pkg = ownPackage();
        return Replies.ok()
                .put("adminFeature", admin.adminFeature())
                .put("adminActive", admin.adminActive())
                .put("deviceOwner", admin.isOwner())
                .put("ownerHold", jsonOrNull(control.hold()))
                .put("holders", holderNames())
                .put("adminComponent", pkg + "/" + DeviceOwner.ADMIN_RECEIVER)
                .put("setCommand", "adb shell dpm set-device-owner " + pkg + "/" + DeviceOwner.ADMIN_RECEIVER)
                .put("releaseCommand", "adb shell am broadcast -a " + DeviceOwner.RELEASE_ACTION + " -n " + pkg + "/" + DeviceOwner.RELEASE_RECEIVER);
    }
}
