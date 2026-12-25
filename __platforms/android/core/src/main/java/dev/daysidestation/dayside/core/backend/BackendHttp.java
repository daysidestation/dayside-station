package dev.daysidestation.dayside.core.backend;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.Map;

/**
 * Http over HttpURLConnection. The backend is reached over the VPN at a private
 * address, where it trusts the caller by network: no credential is sent, only the
 * device header. Redirects are not followed, so a request never leaves the URL it
 * was built for. On a device somebody owns, a request with no Authorization of its own
 * carries the owner's session (OwnerCookie); a read home refuses with 401 is asked once more
 * with a renewed one, a write is not.
 *
 * While the household has this device marked lost nothing is sent (DeviceLost): a read fails
 * as an unreachable home does, and an upload as one that was not sent, so it is kept.
 */
public final class BackendHttp implements Http {
    public interface DeviceHeader { String value(); }

    private static final int CONNECT_MS = 5_000;
    private static final int READ_MS = 30_000;
    /**
     * An upload's answer arrives after the far side has transcribed the audio, saved the
     * entry and sent its reply. A timeout followed by a retry is safe there: the intake
     * is idempotent by memo id.
     */
    static final int UPLOAD_READ_MS = 330_000;
    /** The most of a response body that is kept. The backend's JSON answers are far smaller. */
    private static final int MAX_REPLY_BYTES = 4 * 1024 * 1024;

    private final DeviceHeader device;
    private final int connectMs;
    private final int uploadReadMs;
    private final int readMs;
    private final boolean evenWhenLost;

    public BackendHttp(DeviceHeader device) { this(device, CONNECT_MS, UPLOAD_READ_MS); }

    /**
     * For calls that decide "is home there": a short connect timeout, so a phone on a
     * captive or in-flight Wi-Fi learns it is offline in seconds, not after five.
     */
    public static BackendHttp fastConnect(DeviceHeader device, int connectMs) {
        return new BackendHttp(device, connectMs, UPLOAD_READ_MS, READ_MS);
    }

    /**
     * Short connect and read timeouts: a media call that decides "play from the phone"
     * gives up in seconds when home connects and then answers nothing.
     */
    public static BackendHttp fast(DeviceHeader device, int connectMs, int readMs) {
        return new BackendHttp(device, connectMs, UPLOAD_READ_MS, readMs);
    }

    /** With its own timeouts, for a test. */
    BackendHttp(DeviceHeader device, int connectMs, int uploadReadMs) {
        this(device, connectMs, uploadReadMs, READ_MS);
    }

    BackendHttp(DeviceHeader device, int connectMs, int uploadReadMs, int readMs) {
        this(device, connectMs, uploadReadMs, readMs, false);
    }

    private BackendHttp(DeviceHeader device, int connectMs, int uploadReadMs, int readMs, boolean evenWhenLost) {
        this.evenWhenLost = evenWhenLost;
        this.device = device;
        this.connectMs = connectMs;
        this.uploadReadMs = uploadReadMs;
        this.readMs = readMs;
    }

    /** This client, still asking while the device is marked lost: for the question whether it was found. */
    public BackendHttp evenWhenLost() { return new BackendHttp(device, connectMs, uploadReadMs, readMs, true); }

    /**
     * What a failure before the end of the request body is: not sent. A connect timeout
     * to an unreachable private address (the VPN is down) is a SocketTimeoutException
     * like a read timeout; wrapped here, it is no longer one.
     */
    static IOException beforeTheBody(IOException e) {
        return e instanceof NotSentException ? e : new NotSentException(e);
    }

    @Override public Reply get(String url) throws IOException {
        return get(url, null);
    }

    @Override public Reply postJson(String url, String json) throws IOException {
        return sendJson("POST", url, json, null);
    }

    @Override public Reply get(String url, Map<String, String> headers) throws IOException {
        boolean owner = !own(headers);
        String session = owner ? OwnerCookie.forUrl(url) : null;
        Reply reply = finish(read(url, headers));
        return reply.status == 401 && owner && OwnerCookie.renewed(session, url)
                ? finish(read(url, headers)) : reply;
    }

    private HttpURLConnection read(String url, Map<String, String> headers) throws IOException {
        HttpURLConnection c = open(url, "GET", readMs);
        dress(c, headers);
        return c;
    }

    /** The caller's headers, and the owner's session unless they already say who is asking. */
    private static void dress(HttpURLConnection c, Map<String, String> headers) {
        if (!own(headers)) OwnerCookie.on(c);
        if (headers != null) for (Map.Entry<String, String> h : headers.entrySet()) c.setRequestProperty(h.getKey(), h.getValue());
    }

    private static boolean own(Map<String, String> headers) {
        if (headers != null) for (String name : headers.keySet()) {
            if ("Authorization".equalsIgnoreCase(name) || "Cookie".equalsIgnoreCase(name)) return true;
        }
        return false;
    }

    @Override public Reply postJson(String url, String json, Map<String, String> headers) throws IOException {
        return sendJson("POST", url, json, headers);
    }

    @Override public Reply delete(String url) throws IOException {
        HttpURLConnection c = open(url, "DELETE", readMs);
        dress(c, null);
        return finish(c);
    }

    @Override public Reply putJson(String url, String json) throws IOException {
        return sendJson("PUT", url, json, null);
    }

    /**
     * A failure before the body is written (no route, a connect timeout) is NotSentException;
     * a SocketTimeoutException after it means sent and not answered in time. A caller that
     * must not repeat a command (a screen's pause) tells the two apart.
     */
    private Reply sendJson(String method, String url, String json, Map<String, String> headers) throws IOException {
        byte[] bytes = (json == null ? "{}" : json).getBytes(StandardCharsets.UTF_8);
        HttpURLConnection c;
        try {
            c = open(url, method, readMs);
            c.setDoOutput(true);
            c.setRequestProperty("Content-Type", "application/json");
            dress(c, headers);
            c.setFixedLengthStreamingMode(bytes.length);
            try (OutputStream out = c.getOutputStream()) { out.write(bytes); }
        } catch (IOException notSent) {
            throw beforeTheBody(notSent);
        }
        return finish(c);
    }

    @Override public Reply postFile(String url, String contentType, File file, Map<String, String> headers) throws IOException {
        HttpURLConnection c;
        // Connecting and writing the body: a failure here means the far side has not got the request.
        try {
            c = open(url, "POST", uploadReadMs);
            c.setDoOutput(true);
            c.setRequestProperty("Content-Type", contentType);
            dress(c, headers);
            c.setFixedLengthStreamingMode(file.length());
            c.connect();
            try (OutputStream out = c.getOutputStream(); InputStream in = new FileInputStream(file)) {
                byte[] buf = new byte[65536];
                int n;
                while ((n = in.read(buf)) > 0) out.write(buf, 0, n);
            }
        } catch (IOException e) {
            throw beforeTheBody(e);
        }
        // The body is out. A timeout from here on is the answer not arriving in time.
        return finish(c);
    }

    private HttpURLConnection open(String url, String method, int readMs) throws IOException {
        if (!evenWhenLost) DeviceLost.check();
        HttpURLConnection c = (HttpURLConnection) new URL(url).openConnection();
        c.setRequestMethod(method);
        c.setInstanceFollowRedirects(false);
        c.setConnectTimeout(connectMs);
        c.setReadTimeout(readMs);
        c.setRequestProperty("Accept", "application/json");
        c.setRequestProperty("X-Dayside-Device", device.value());
        return c;
    }

    /**
     * A streamed GET: the status is read here, the body line by line by the caller. The read
     * timeout is the client's, between lines (a slow source can hold the next event that long).
     */
    @Override public Lines openLines(String url) throws IOException {
        final HttpURLConnection c = open(url, "GET", readMs);
        dress(c, null);
        c.setRequestProperty("Accept", "text/event-stream");
        final int status;
        final java.io.BufferedReader reader;
        try {
            status = c.getResponseCode();
            InputStream in = status >= 200 && status < 300 ? c.getInputStream() : null;
            reader = in == null ? null : new java.io.BufferedReader(new java.io.InputStreamReader(in, StandardCharsets.UTF_8));
        } catch (IOException e) {
            c.disconnect();
            throw e;
        }
        if (reader == null) c.disconnect();
        return new Lines() {
            private volatile boolean closed;

            @Override public int status() { return status; }

            @Override public String readLine() throws IOException {
                if (reader == null || closed) return null;
                return reader.readLine();
            }

            @Override public void close() {
                if (closed) return;
                closed = true;
                // disconnect() closes the socket, which ends a read blocked on another thread.
                c.disconnect();
            }
        };
    }

    private static Reply finish(HttpURLConnection c) throws IOException {
        try {
            int status = c.getResponseCode();
            InputStream in = status < 400 ? c.getInputStream() : c.getErrorStream();
            ByteArrayOutputStream out = new ByteArrayOutputStream();
            if (in != null) {
                try (InputStream body = in) {
                    byte[] buf = new byte[8192];
                    int n;
                    while ((n = body.read(buf)) > 0 && out.size() < MAX_REPLY_BYTES) out.write(buf, 0, n);
                }
            }
            Map<String, String> headers = new java.util.HashMap<>();
            for (Map.Entry<String, java.util.List<String>> h : c.getHeaderFields().entrySet()) {
                if (h.getKey() != null && h.getValue() != null && !h.getValue().isEmpty()) headers.put(h.getKey(), h.getValue().get(0));
            }
            String text = new String(out.toByteArray(), StandardCharsets.UTF_8);
            if (DeviceLost.means(status, text)) DeviceLost.report();
            return new Reply(status, text, headers);
        } finally {
            c.disconnect();
        }
    }
}
