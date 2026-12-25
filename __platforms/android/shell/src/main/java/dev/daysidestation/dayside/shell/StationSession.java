package dev.daysidestation.dayside.shell;

import android.content.Context;
import android.content.SharedPreferences;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import android.webkit.CookieManager;
import org.json.JSONObject;
import java.io.*;
import java.net.URL;
import java.security.*;
import java.security.spec.ECGenParameterSpec;
import java.util.Base64;
import java.util.UUID;
import java.util.concurrent.*;
import javax.net.ssl.HttpsURLConnection;
import static java.nio.charset.StandardCharsets.UTF_8;

/** Enrollment, removal and refresh share one queue so a late response cannot undo removal. */
final class StationSession {
    static final ScheduledExecutorService queue = Executors.newSingleThreadScheduledExecutor();
    private static final String ORIGIN = BuildConfig.STATION_ORIGIN;
    private static final String STORE = "AndroidKeyStore";
    private static boolean started;

    static synchronized void start(Context context) {
        if (started || ORIGIN.isEmpty()) return;
        started = true;
        Context app = context.getApplicationContext();
        queue.scheduleWithFixedDelay(() -> {
            try {
                String record = prefs(app).getString("station", "");
                if (!record.isEmpty()) refresh(new JSONObject(record));
            } catch (Exception ignored) {
                // Network loss: retry on the next tick. Never extend a cached session.
            }
        }, 0, 120, TimeUnit.SECONDS);
    }

    private static SharedPreferences prefs(Context context) {
        return context.getSharedPreferences("station", Context.MODE_PRIVATE);
    }

    static void change(Context context, String claim) throws Exception {
        if (ORIGIN.isEmpty()) throw new SecurityException();
        SharedPreferences prefs = prefs(context);
        String old = prefs.getString("station", "");
        KeyStore keys = KeyStore.getInstance(STORE);
        keys.load(null);
        JSONObject next = null;
        String alias = "station-" + UUID.randomUUID();
        boolean saved = false;
        try {
            if (!claim.isEmpty()) {
                KeyPairGenerator generator = KeyPairGenerator.getInstance("EC", STORE);
                generator.initialize(new KeyGenParameterSpec.Builder(alias, KeyProperties.PURPOSE_SIGN)
                        .setAlgorithmParameterSpec(new ECGenParameterSpec("secp256r1"))
                        .setDigests(KeyProperties.DIGEST_SHA256).build());
                String publicKey = encode(generator.generateKeyPair().getPublic().getEncoded());
                next = post("redeem", new JSONObject().put("claim", claim).put("publicKey", publicKey));
                if (!BuildConfig.SCREEN_ID.equals(next.getString("id"))) throw new SecurityException();
                next.put("alias", alias);
            }
            saved = prefs.edit().putString("station", next == null ? "" : next.toString()).commit();
            if (!saved) throw new IOException();
        } finally {
            if (!saved) keys.deleteEntry(alias);
        }
        CookieManager.getInstance().setCookie(ORIGIN, cookie("", 0, 0));
        if (!old.isEmpty()) keys.deleteEntry(new JSONObject(old).getString("alias"));
        if (next != null) refresh(next);
    }

    /**
     * The public half of a key made here for an installer to register. The same key is offered until it is
     * used, so an interrupted install can start again.
     */
    static String offer(Context context) throws Exception {
        if (ORIGIN.isEmpty()) throw new SecurityException();
        KeyStore keys = KeyStore.getInstance(STORE);
        keys.load(null);
        String alias = prefs(context).getString("offered", "");
        if (alias.isEmpty() || !keys.containsAlias(alias)) {
            alias = "station-" + UUID.randomUUID();
            KeyPairGenerator generator = KeyPairGenerator.getInstance("EC", STORE);
            generator.initialize(new KeyGenParameterSpec.Builder(alias, KeyProperties.PURPOSE_SIGN)
                    .setAlgorithmParameterSpec(new ECGenParameterSpec("secp256r1"))
                    .setDigests(KeyProperties.DIGEST_SHA256).build());
            generator.generateKeyPair();
            if (!prefs(context).edit().putString("offered", alias).commit()) throw new IOException();
        }
        return encode(keys.getCertificate(alias).getPublicKey().getEncoded());
    }

    /** Uses the offered key once the server accepts it for this name. Until then the old pairing stays. */
    static void accept(Context context, String householdId, String credentialId) throws Exception {
        SharedPreferences prefs = prefs(context);
        String alias = prefs.getString("offered", "");
        if (ORIGIN.isEmpty() || alias.isEmpty()
                || !names(credentialId, BuildConfig.SCREEN_ID)) {
            throw new SecurityException();
        }
        JSONObject next = new JSONObject().put("householdId", householdId).put("credentialId", credentialId).put("alias", alias);
        refresh(next);
        String old = prefs.getString("station", "");
        if (!prefs.edit().putString("station", next.toString()).remove("offered").commit()) throw new IOException();
        if (!old.isEmpty()) {
            KeyStore keys = KeyStore.getInstance(STORE);
            keys.load(null);
            keys.deleteEntry(new JSONObject(old).getString("alias"));
        }
    }

    /** Whether a pairing was made for this screen, by the name the household gives it. */
    static boolean names(String credentialId, String screenId) {
        return credentialId.matches("screen\\." + java.util.regex.Pattern.quote(screenId) + "(\\.[0-9]{1,3})?");
    }

    /** Whether the server still accepts this screen's own key. */
    static boolean works(Context context) throws Exception {
        String record = prefs(context).getString("station", "");
        if (record.isEmpty()) return false;
        refresh(new JSONObject(record));
        return true;
    }

    private static void refresh(JSONObject identity) throws Exception {
        KeyStore keys = KeyStore.getInstance(STORE);
        keys.load(null);
        PrivateKey key = (PrivateKey) keys.getKey(identity.getString("alias"), null);
        String challenge = post("challenge", new JSONObject()
                .put("credentialId", identity.getString("credentialId"))).getString("challenge");
        String proof = sign(identity, challenge, System.currentTimeMillis(), key);
        JSONObject response = post("session", new JSONObject().put("challenge", challenge).put("signature", proof));
        CookieManager.getInstance().setCookie(ORIGIN, cookie(response.getString("credential"),
                response.getLong("expiresAt"), System.currentTimeMillis()));
    }

    static String sign(JSONObject identity, String challenge, long now, PrivateKey key) throws Exception {
        String prefix = "dayside.station.session.v1~" + identity.getString("householdId") + "~"
                + identity.getString("credentialId") + "~";
        if (!challenge.startsWith(prefix)) throw new SecurityException();
        // The version moves when an administrator changes what this screen may show. The key stays.
        String[] parts = challenge.substring(prefix.length()).split("~", -1);
        if (parts.length != 3 || !parts[0].matches("[1-9][0-9]{0,14}") || !parts[1].matches("[0-9]{1,15}")
                || parts[2].isEmpty()) throw new SecurityException();
        // Server TTL is 60 seconds. Allow up to 30 seconds of device clock lag.
        long expiry = Long.parseLong(parts[1]);
        if (expiry <= now || expiry > now + 60000 + 30000) throw new SecurityException();
        Signature signature = Signature.getInstance("SHA256withECDSA");
        signature.initSign(key);
        signature.update(challenge.getBytes(UTF_8));
        return encode(signature.sign());
    }

    static String cookie(String token, long expiry, long now) {
        if (!token.isEmpty() && !token.matches("dss1~[a-zA-Z0-9_-]+")) throw new SecurityException();
        return "__Host-dayside_station=" + token + "; Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age="
                + Math.max(0, Math.min(300, (expiry - now) / 1000));
    }

    private static String encode(byte[] bytes) { return Base64.getEncoder().encodeToString(bytes); }

    private static JSONObject post(String action, JSONObject body) throws Exception {
        return post(new URL(ORIGIN + "/api/v1/device/station/" + action), body, null);
    }

    static JSONObject phoneBinding(String credential) throws Exception {
        return post(new URL(BuildConfig.PHONE_ORIGIN + "/api/v1/device/" + BuildConfig.DEVICE_ID + "/offline-binding"),
                new JSONObject(), credential);
    }

    private static JSONObject post(URL url, JSONObject body, String credential) throws Exception {
        HttpsURLConnection connection = (HttpsURLConnection) url.openConnection();
        try {
            if (credential != null) connection.setRequestProperty("Authorization", "Bearer " + credential);
            connection.setInstanceFollowRedirects(false);
            connection.setConnectTimeout(8000);
            connection.setReadTimeout(8000);
            connection.setDoOutput(true);
            connection.setRequestMethod("POST");
            connection.setRequestProperty("Content-Type", "application/json");
            try (OutputStream out = connection.getOutputStream()) { out.write(body.toString().getBytes(UTF_8)); }
            int status = connection.getResponseCode();
            if (credential != null && (status == 401 || status == 403)) throw new SecurityException();
            if (status != 200) throw new IOException();
            try (BufferedReader reader = new BufferedReader(new InputStreamReader(connection.getInputStream(), UTF_8))) {
                StringBuilder json = new StringBuilder();
                for (int c; (c = reader.read()) != -1;) {
                    if (json.length() >= 16384) throw new IOException();
                    json.append((char)c);
                }
                return new JSONObject(json.toString());
            }
        } finally { connection.disconnect(); }
    }
}
