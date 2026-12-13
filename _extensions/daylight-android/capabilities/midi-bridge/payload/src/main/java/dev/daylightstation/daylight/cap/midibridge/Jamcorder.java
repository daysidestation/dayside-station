package dev.daylightstation.daylight.cap.midibridge;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.zip.GZIPInputStream;
import java.util.zip.Inflater;
import java.util.zip.InflaterInputStream;

/**
 * The piano's MIDI router, read over its REST API. One GET of /api/device-state/get
 * answers the doctor's first three questions: is the router up, is the piano on its
 * USB port, and does it have a Bluetooth MIDI client. Read only: nothing here writes
 * a setting or restarts the router.
 */
final class Jamcorder {
    static final String STATE_PATH = "/api/device-state/get";
    /** The state answers in about 4 KB; anything far larger is not the router. */
    private static final int MAX_BYTES = 512 * 1024;

    /** What one read of the router said. */
    static final class State {
        final boolean reachable;
        /** The router lists `usb` among its active MIDI inputs: the piano is on its USB port. */
        final boolean pianoOnUsb;
        /** Clients subscribed to its Bluetooth MIDI characteristic. */
        final int bleClients;
        /** All Bluetooth clients, subscribed or not. */
        final int bleClientsTotal;
        /** The largest MTU among the clients, -1 when there is none or it was not given. */
        final int bleMtu;
        /**
         * Seconds since the router last set its clock, which it does once at boot: the
         * router's uptime, near enough. -1 when it did not say.
         */
        final long uptimeS;
        /** Messages the router counts from the piano on USB (`midiMsgCounts.usb.in`); -1 when absent. */
        final long usbIn;
        /** Messages the router counts sent to the piano on USB (`midiMsgCounts.usb.out`); -1 when absent. */
        final long usbOut;
        final String error;

        State(boolean reachable, boolean pianoOnUsb, int bleClients, long uptimeS, String error) {
            this(reachable, pianoOnUsb, bleClients, bleClients, -1, uptimeS, error);
        }

        State(boolean reachable, boolean pianoOnUsb, int bleClients, int bleClientsTotal, int bleMtu, long uptimeS, String error) {
            this(reachable, pianoOnUsb, bleClients, bleClientsTotal, bleMtu, uptimeS, -1, -1, error);
        }

        State(boolean reachable, boolean pianoOnUsb, int bleClients, int bleClientsTotal, int bleMtu, long uptimeS,
              long usbIn, long usbOut, String error) {
            this.usbIn = usbIn;
            this.usbOut = usbOut;
            this.reachable = reachable;
            this.pianoOnUsb = pianoOnUsb;
            this.bleClients = bleClients;
            this.bleClientsTotal = bleClientsTotal;
            this.bleMtu = bleMtu;
            this.uptimeS = uptimeS;
            this.error = error;
        }

        static State unreachable(String error) { return new State(false, false, 0, -1, error); }
    }

    private Jamcorder() { }

    /** GET the state. Never throws: a failure is an unreachable router with its reason. */
    static State fetch(String baseUrl, int timeoutMs) {
        HttpURLConnection c = null;
        try {
            c = (HttpURLConnection) new URL(baseUrl.replaceAll("/+$", "") + STATE_PATH).openConnection();
            c.setConnectTimeout(timeoutMs);
            c.setReadTimeout(timeoutMs);
            c.setRequestProperty("Accept-Encoding", "gzip, deflate");
            int code = c.getResponseCode();
            if (code != 200) return State.unreachable("HTTP " + code);
            byte[] body;
            try (InputStream in = c.getInputStream()) { body = readAll(in); }
            return parse(body, c.getContentEncoding());
        } catch (Exception e) {
            return State.unreachable(e.getClass().getSimpleName());
        } finally {
            if (c != null) c.disconnect();
        }
    }

    /**
     * Decode and read one state answer. The router labels its body `deflate` and sends
     * zlib; gzip and plain JSON are read too, so a firmware change of encoding does not
     * read as the router being down.
     */
    static State parse(byte[] body, String contentEncoding) {
        JSONObject o;
        try {
            o = new JSONObject(new String(decode(body, contentEncoding), StandardCharsets.UTF_8));
        } catch (Exception e) {
            return State.unreachable("unreadable state: " + e.getClass().getSimpleName());
        }
        JSONObject converters = o.optJSONObject("midiConverters");
        JSONArray inputs = converters == null ? null : converters.optJSONArray("activeInputs");
        boolean usb = false;
        if (inputs != null) for (int i = 0; i < inputs.length(); i++) if ("usb".equals(inputs.optString(i))) usb = true;
        int clients = 0, total = 0, mtu = -1;
        JSONObject ble = o.optJSONObject("bluetoothState");
        JSONArray list = ble == null ? null : ble.optJSONArray("clients");
        if (list != null) for (int i = 0; i < list.length(); i++) {
            JSONObject client = list.optJSONObject(i);
            if (client == null) continue;
            total++;
            mtu = Math.max(mtu, client.optInt("mtu", -1));
            JSONArray subs = client.optJSONArray("subscriptions");
            if (subs != null && subs.length() > 0) clients++;
        }
        JSONObject time = o.optJSONObject("time");
        JSONObject details = time == null ? null : time.optJSONObject("timeDetails");
        long uptime = details == null ? -1 : details.optLong("secondsSinceTimeSet", -1);
        JSONObject counts = o.optJSONObject("midiMsgCounts");
        JSONObject usbCounts = counts == null ? null : counts.optJSONObject("usb");
        long usbIn = usbCounts == null ? -1 : usbCounts.optLong("in", -1);
        long usbOut = usbCounts == null ? -1 : usbCounts.optLong("out", -1);
        return new State(true, usb, clients, total, mtu, uptime, usbIn, usbOut, null);
    }

    static byte[] decode(byte[] body, String encoding) throws IOException {
        if (body.length >= 2 && (body[0] & 0xFF) == 0x1F && (body[1] & 0xFF) == 0x8B)
            return readAll(new GZIPInputStream(new ByteArrayInputStream(body)));
        if (body.length >= 1 && (body[0] == '{' || body[0] == '[' || Character.isWhitespace(body[0]))) return body;
        // zlib (what the router sends), else raw deflate.
        boolean zlib = body.length >= 2 && (body[0] & 0x0F) == 8 && (((body[0] & 0xFF) << 8) | (body[1] & 0xFF)) % 31 == 0;
        return readAll(new InflaterInputStream(new ByteArrayInputStream(body), new Inflater(!zlib)));
    }

    private static byte[] readAll(InputStream in) throws IOException {
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        byte[] buf = new byte[8192];
        int n;
        while ((n = in.read(buf)) > 0) {
            out.write(buf, 0, n);
            if (out.size() > MAX_BYTES) throw new IOException("state answer too large");
        }
        return out.toByteArray();
    }
}
