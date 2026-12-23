package dev.daysidestation.dayside.cap.nativehome;

import org.json.JSONObject;
import javax.net.ssl.HttpsURLConnection;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.URL;
import java.nio.charset.StandardCharsets;

/** Fixed-length streaming prevents replay for redirects or authentication challenges. */
final class EscapeClient {
    private final String origin, device, token;

    EscapeClient(String origin, String device, String token) {
        this.origin = origin;
        this.device = device;
        this.token = token;
    }

    boolean available() {
        return origin.startsWith("https://") && origin.equals(dev.daysidestation.dayside.core.kiosk.Origins.of(origin))
                && device.matches("[A-Za-z0-9_.-]{1,96}") && !".".equals(device) && !"..".equals(device)
                && token != null && token.matches("[!-~]+");
    }

    static boolean approved(String op, JSONObject reply) {
        return ("code".equals(op) && Boolean.TRUE.equals(reply.opt("ok")))
                || ("take".equals(op) && "approved".equals(reply.opt("state")));
    }

    static JSONObject parse(int status, String json) throws Exception {
        if (status != 200) throw new IOException();
        org.json.JSONTokener parser = new org.json.JSONTokener(json);
        JSONObject reply = new JSONObject(parser);
        if (parser.nextClean() != 0) throw new IOException();
        // Android's JSONObject accepts non-JSON syntax. Require the exact success
        // envelope for either authorization path, including quoted field names.
        if (approved("code", reply) && !json.matches("[ \t\r\n]*\\{[ \t\r\n]*\"ok\"[ \t\r\n]*:[ \t\r\n]*true[ \t\r\n]*\\}[ \t\r\n]*"))
            throw new IOException();
        if (approved("take", reply) && !json.matches("[ \t\r\n]*\\{[ \t\r\n]*\"state\"[ \t\r\n]*:[ \t\r\n]*\"approved\"[ \t\r\n]*\\}[ \t\r\n]*"))
            throw new IOException();
        return reply;
    }

    JSONObject post(JSONObject body) throws Exception {
        if (!available()) throw new IOException();
        URL target = new URL(origin + "/api/v1/device/" + device + "/tablet-escape");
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
            if (status != 200) throw new IOException();
            try (InputStream in = connection.getInputStream()) {
                if (in == null) throw new IOException();
                ByteArrayOutputStream buffer = new ByteArrayOutputStream();
                byte[] chunk = new byte[4096];
                for (int n; (n = in.read(chunk)) != -1;) {
                    if (buffer.size() + n > 65536) throw new IOException();
                    buffer.write(chunk, 0, n);
                }
                return parse(status, buffer.toString("UTF-8"));
            }
        } finally {
            connection.disconnect();
        }
    }
}
