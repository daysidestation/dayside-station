package dev.daysidestation.dayside.cap.nfctap;

import org.json.JSONObject;
import javax.net.ssl.HttpsURLConnection;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.URL;
import java.nio.charset.StandardCharsets;

/** Fixed-length streaming prevents replay for redirects or authentication challenges. */
final class OtpHttp implements OtpEnrollment.Home {
    private final String url, device, token;

    OtpHttp(String url, String device, String token) {
        this.url = url;
        this.device = device;
        this.token = token;
    }

    public OtpEnrollment.Reply post(JSONObject body) throws Exception {
        dev.daysidestation.dayside.core.backend.DeviceLost.check();
        URL target = new URL(url);
        if (!"https".equals(target.getProtocol()) || !device.matches("[A-Za-z0-9_.-]+")
                || token == null || token.isEmpty()) throw new IOException();
        HttpsURLConnection connection = (HttpsURLConnection) target.openConnection();
        try {
            connection.setConnectTimeout(10000);
            connection.setReadTimeout(10000);
            connection.setInstanceFollowRedirects(false);
            connection.setUseCaches(false);
            connection.setRequestMethod("POST");
            connection.setRequestProperty("Cache-Control", "no-store");
            connection.setRequestProperty("Content-Type", "application/json");
            connection.setRequestProperty("X-Dayside-Device", "fleet:" + device);
            connection.setRequestProperty("Authorization", "Bearer " + token);
            connection.setDoOutput(true);
            byte[] bytes = body.toString().getBytes(StandardCharsets.UTF_8);
            connection.setFixedLengthStreamingMode(bytes.length);
            try (OutputStream out = connection.getOutputStream()) { out.write(bytes); }
            int status = connection.getResponseCode();
            try (InputStream in = status >= 400 ? connection.getErrorStream() : connection.getInputStream()) {
                if (in == null) throw new IOException();
                ByteArrayOutputStream buffer = new ByteArrayOutputStream();
                byte[] chunk = new byte[4096];
                for (int n; (n = in.read(chunk)) != -1;) {
                    if (buffer.size() + n > 65536) throw new IOException();
                    buffer.write(chunk, 0, n);
                }
                return new OtpEnrollment.Reply(status, new JSONObject(buffer.toString("UTF-8")));
            }
        } finally {
            connection.disconnect();
        }
    }
}
