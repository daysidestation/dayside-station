package dev.daysidestation.dayside.cap.usbkey;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.hardware.usb.UsbDevice;
import android.hardware.usb.UsbManager;

import dev.daysidestation.dayside.api.PayloadPort;
import dev.daysidestation.dayside.core.Capability;
import dev.daysidestation.dayside.core.CoreContext;
import dev.daysidestation.dayside.core.Replies;
import dev.daysidestation.dayside.core.Router;

import org.json.JSONArray;
import org.json.JSONObject;

import java.util.Base64;
import java.util.Set;

import dev.daysidestation.dayside.core.SettingsRegistry;

/**
 * The payload half of a USB key. For now it hears a key or flash drive go in (the shell's
 * UsbKeyActivity, port `usb-key`) and come out (USB_DEVICE_DETACHED), logs it, publishes the
 * event `usb-key`, and answers GET /usb-key with what is connected and the recent events.
 * It verifies household certificates forwarded by the shell before publishing an unlock.
 */
public final class UsbKeyCapability implements Capability {
    static final String PORT = "usb-key";
    static final String PUBLIC_KEY = "usbKey.publicKey";
    static final String REVOKED = "usbKey.revoked";
    private static final String NOTE = "USBKEY";

    private CoreContext core;
    private final UsbKeyBook book = new UsbKeyBook();
    private final PayloadPort port = PayloadPort.named(PORT);
    private final PayloadPort.Handler onCall = this::handle;
    private Context context;
    private BroadcastReceiver removed;

    @Override public String name() { return "usb-key"; }

    @Override public void register(CoreContext core) {
        this.core = core;
        core.settings().declareCompiled(PUBLIC_KEY, SettingsRegistry.Type.STRING, "");
        core.settings().declare(REVOKED, SettingsRegistry.Type.STRING, "");
        core.router().route("GET", "/usb-key", req -> Router.Response.json(200, status()));
        core.router().route("POST", "/usb-key/revoke", req -> {
            JSONObject body = dev.daysidestation.dayside.core.Requests.body(req);
            return Router.Response.json(200, mergeRevocations(body.getJSONArray("keyIds")));
        });
    }

    @Override public void start() {
        Object ctx = core.shell() == null ? null : core.shell().context();
        if (ctx instanceof Context) {
            context = ((Context) ctx).getApplicationContext();
            removed = new BroadcastReceiver() {
                @Override public void onReceive(Context c, Intent intent) {
                    UsbDevice d = intent.getParcelableExtra(UsbManager.EXTRA_DEVICE);
                    if (d == null) return;
                    try {
                        JSONObject f = UsbKeyBook.facts(facts(d, false));
                        if (f == null || "other".equals(f.getString("kind"))) return;
                        took("detached", f, false);
                    } catch (Exception ignored) { }
                }
            };
            context.registerReceiver(removed, new IntentFilter(UsbManager.ACTION_USB_DEVICE_DETACHED));
        }
        port.attach(onCall);
    }

    @Override public void stop() {
        port.detach(onCall);
        if (context != null && removed != null) {
            try { context.unregisterReceiver(removed); } catch (RuntimeException ignored) { }
        }
        removed = null;
    }

    /** The port: {op:"attached", device} from the shell. Answers {effect:"done"}. */
    String handle(String request) {
        try {
            JSONObject r = new JSONObject(request);
            if ("attached".equals(r.optString("op"))) {
                JSONObject f = UsbKeyBook.facts(r.optJSONObject("device"));
                if (f != null) {
                    boolean checking = r.optBoolean("checking") && "storage".equals(f.optString("kind"))
                            && !((String) core.settings().get(PUBLIC_KEY)).isEmpty();
                    took("attached", f, checking);
                    if (checking) return "{\"effect\":\"done\",\"readCertificate\":true}";
                }
            } else if ("certificate".equals(r.optString("op"))) {
                verify(r);
            }
        } catch (Exception bad) {
            note("a request on the port that is not one: " + bad.getClass().getSimpleName());
        }
        return "{\"effect\":\"done\"}";
    }

    private Set<String> revokedKeys() {
        Set<String> revoked = new java.util.TreeSet<>();
        for (String id : ((String) core.settings().get(REVOKED)).split("[,\\s]+")) {
            if (!id.isEmpty()) revoked.add(id);
        }
        return revoked;
    }

    private synchronized JSONObject mergeRevocations(JSONArray ids) throws Exception {
        Set<String> revoked = revokedKeys();
        for (int i = 0; i < ids.length(); i++) {
            String id = ids.getString(i);
            if (!id.matches("[A-Za-z0-9._-]{1,128}")) {
                throw new IllegalArgumentException("invalid key ID");
            }
            revoked.add(id);
        }
        String updated = String.join(",", revoked);
        if (!updated.equals(core.settings().get(REVOKED))) core.settings().set(REVOKED, updated);
        return Replies.ok().put("count", revoked.size());
    }

    private void verify(JSONObject request) throws Exception {
        JSONObject device = UsbKeyBook.facts(request.optJSONObject("device"));
        if (device == null || !"storage".equals(device.optString("kind"))) return;
        String encoded = request.optString("file");
        String error = request.optString("error");
        UsbKeyCertificate.Result result;
        if ("signature".equals(error) || "no-permission".equals(error)) {
            result = UsbKeyCertificate.Result.refused(error);
        } else if (encoded.length() > ((UsbKeyCertificate.MAX_BYTES + 2) / 3) * 4) {
            result = UsbKeyCertificate.Result.refused("signature");
        } else {
            byte[] file = encoded.isEmpty() ? null : Base64.getDecoder().decode(encoded);
            result = UsbKeyCertificate.verify(file, (String) core.settings().get(PUBLIC_KEY),
                    device.getInt("vendorId"), device.getInt("productId"), request.optString("serial"),
                    revokedKeys(), System.currentTimeMillis());
        }
        note(result.reason == null ? "household certificate verified" : "household certificate refused: " + result.reason);
        JSONObject event = result.reason == null
                ? new JSONObject().put("event", "verified").put("keyId", result.keyId).put("label", result.label)
                : new JSONObject().put("event", "refused").put("reason", result.reason);
        core.events().publish("usb-key", event);
    }

    private void took(String event, JSONObject f, boolean checking) throws Exception {
        book.record(System.currentTimeMillis(), event, f);
        note(event + ": " + f.getString("kind") + " vendor=" + f.getInt("vendorId") + " product=" + f.getInt("productId"));
        try { core.events().publish("usb-key", new JSONObject().put("event", event).put("device", f).put("checking", checking)); } catch (Exception ignored) { }
    }

    JSONObject status() throws Exception {
        JSONArray connected = new JSONArray();
        UsbManager usb = context == null ? null : (UsbManager) context.getSystemService(Context.USB_SERVICE);
        if (usb != null) {
            for (UsbDevice d : usb.getDeviceList().values()) {
                JSONObject f = UsbKeyBook.facts(facts(d, usb.hasPermission(d)));
                if (f != null && !"other".equals(f.getString("kind"))) connected.put(f);
            }
        }
        return Replies.ok().put("connected", connected).put("recent", book.recent());
    }

    private static JSONObject facts(UsbDevice d, boolean permitted) throws Exception {
        JSONArray classes = new JSONArray();
        for (int i = 0; i < d.getInterfaceCount(); i++) classes.put(d.getInterface(i).getInterfaceClass());
        return new JSONObject().put("name", d.getDeviceName()).put("vendorId", d.getVendorId())
                .put("productId", d.getProductId()).put("deviceClass", d.getDeviceClass())
                .put("interfaceClasses", classes)
                .put("manufacturer", d.getManufacturerName() == null ? JSONObject.NULL : d.getManufacturerName())
                .put("product", d.getProductName() == null ? JSONObject.NULL : d.getProductName())
                .put("permitted", permitted);
    }

    private void note(String line) { if (core != null && core.shell() != null) core.shell().note(NOTE, line); }
}
