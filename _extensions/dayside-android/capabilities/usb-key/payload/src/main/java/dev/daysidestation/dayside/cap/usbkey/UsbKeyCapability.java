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

/**
 * The payload half of a USB key. For now it hears a key or flash drive go in (the shell's
 * UsbKeyActivity, port `usb-key`) and come out (USB_DEVICE_DETACHED), logs it, publishes the
 * event `usb-key`, and answers GET /usb-key with what is connected and the recent events.
 * It unlocks nothing yet: what a key may do arrives as a payload swap.
 */
public final class UsbKeyCapability implements Capability {
    static final String PORT = "usb-key";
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
        core.router().route("GET", "/usb-key", req -> Router.Response.json(200, status()));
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
                        took("detached", f);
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
                if (f != null) took("attached", f);
            }
        } catch (Exception bad) {
            note("a request on the port that is not one: " + bad.getClass().getSimpleName());
        }
        return "{\"effect\":\"done\"}";
    }

    private void took(String event, JSONObject f) throws Exception {
        book.record(System.currentTimeMillis(), event, f);
        note(event + ": " + f.getString("kind") + " vendor=" + f.getInt("vendorId") + " product=" + f.getInt("productId"));
        try { core.events().publish("usb-key", new JSONObject().put("event", event).put("device", f)); } catch (Exception ignored) { }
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
