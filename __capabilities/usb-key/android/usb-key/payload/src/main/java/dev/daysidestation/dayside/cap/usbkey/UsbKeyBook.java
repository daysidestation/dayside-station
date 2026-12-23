package dev.daysidestation.dayside.cap.usbkey;

import org.json.JSONArray;
import org.json.JSONObject;

import java.util.ArrayDeque;
import java.util.Deque;

/**
 * What the shell's UsbKeyActivity and the removal receiver report: the last MAX events, each
 * {at, event, device}. A device is checked to be the facts the shell sends (ids, classes,
 * names) and nothing more, so the book never holds whatever else a caller of the port puts
 * in. Pure.
 */
final class UsbKeyBook {
    static final int MAX = 20;
    static final int YUBICO = 0x1050;
    static final int MASS_STORAGE = 8;

    private final Deque<JSONObject> events = new ArrayDeque<>();

    /** The device's facts, kept to the known keys; null when it is not a device. */
    static JSONObject facts(JSONObject d) throws Exception {
        if (d == null || !(d.opt("vendorId") instanceof Number) || !(d.opt("productId") instanceof Number)) return null;
        JSONObject out = new JSONObject()
                .put("vendorId", d.getInt("vendorId"))
                .put("productId", d.getInt("productId"))
                .put("deviceClass", d.optInt("deviceClass", 0))
                .put("interfaceClasses", d.optJSONArray("interfaceClasses") == null ? new JSONArray() : d.getJSONArray("interfaceClasses"))
                .put("name", text(d.opt("name")))
                .put("manufacturer", text(d.opt("manufacturer")))
                .put("product", text(d.opt("product")))
                .put("permitted", d.optBoolean("permitted", false));
        return out.put("kind", kind(out));
    }

    /** "security-key" (Yubico), "storage" (a mass-storage interface), or "other". */
    static String kind(JSONObject facts) {
        if (facts.optInt("vendorId") == YUBICO) return "security-key";
        if (facts.optInt("deviceClass") == MASS_STORAGE) return "storage";
        JSONArray c = facts.optJSONArray("interfaceClasses");
        for (int i = 0; c != null && i < c.length(); i++) if (c.optInt(i) == MASS_STORAGE) return "storage";
        return "other";
    }

    private static Object text(Object v) {
        if (!(v instanceof String)) return JSONObject.NULL;
        String s = (String) v;
        return s.length() > 120 ? s.substring(0, 120) : s;
    }

    synchronized void record(long atMs, String event, JSONObject facts) throws Exception {
        events.addFirst(new JSONObject().put("atMs", atMs).put("event", event).put("device", facts));
        while (events.size() > MAX) events.removeLast();
    }

    synchronized JSONArray recent() {
        JSONArray out = new JSONArray();
        for (JSONObject e : events) out.put(e);
        return out;
    }
}
