package dev.daysidestation.dayside.cap.nfctap;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.math.BigDecimal;
import java.math.MathContext;
import java.math.RoundingMode;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.Locale;
import java.util.TreeSet;
import java.util.function.Supplier;

import static dev.daysidestation.dayside.cap.nfctap.TapClient.failure;

/** Blocking NFC manager commands. One instance captures the shell's current lock state. */
final class TagManagerClient {
    private final TapClient client;
    private final Supplier<String> ids;
    private final String lock;
    private final TapClient.Prover adminProof, runProof;

    TagManagerClient(TapClient client, Supplier<String> ids, String lock,
                     TapClient.Prover adminProof, TapClient.Prover runProof) {
        this.client = client;
        this.ids = ids;
        this.lock = lock;
        this.adminProof = adminProof;
        this.runProof = runProof;
    }

    private static boolean validUid(String uid) {
        return uid != null && uid.matches("(?:[a-f0-9]{2}){2,10}");
    }

    private static boolean validRevision(String revision) {
        return revision != null && revision.matches("[a-f0-9]{32}");
    }

    JSONObject read(String uid) throws JSONException {
        if (uid != null && !validUid(uid)) return failure("invalid");
        JSONObject body = new JSONObject().put("op", "read").put("requestId", ids.get()).put("uid", uid);
        JSONObject result = client.managerPost(body, null, null);
        if (!result.optBoolean("ok")) return result;
        if (uid != null) return detail(uid, result);
        JSONArray tags = result.optJSONArray("tags");
        if (!"listed".equals(result.opt("status")) || tags == null) return failure("unavailable");
        JSONArray supported = new JSONArray();
        for (int i = 0; i < tags.length(); i++) {
            JSONObject tag = tags.optJSONObject(i);
            if (tag == null || !(tag.opt("uid") instanceof String)
                    || !tag.optString("kind").matches("person|content|action|unmapped")) return failure("unavailable");
            if (validUid(tag.getString("uid"))) supported.put(tag);
        }
        return client.withAbsoluteArt(result.put("tags", supported));
    }

    private JSONObject detail(String uid, JSONObject result) throws JSONException {
        if (!result.optBoolean("ok")) return result;
        JSONObject admin = result.optJSONObject("admin");
        if (!"admin".equals(result.opt("status")) || admin == null || !uid.equals(admin.opt("uid"))
                || !validRevision(admin.optString("revision"))) return failure("unavailable");
        String state = admin.optString("state");
        String kind = "mapped".equals(state) ? "content" : state;
        if (!state.matches("mapped|person|action|unmapped") || !kind.equals(admin.opt("kind"))
                || !admin.has("mapping") || ("unmapped".equals(state) ? !admin.isNull("mapping") : admin.optJSONObject("mapping") == null)) {
            return failure("unavailable");
        }
        client.withAbsoluteArt(admin);
        return result;
    }

    JSONObject save(String uid, String revision, JSONObject assignment) throws JSONException {
        if (assignment == null || assignment.length() != 1) return failure("invalid");
        JSONObject value;
        try {
            value = new JSONObject(assignment.toString());
            if (value.optJSONObject("trigger") != null) {
                JSONObject trigger = value.getJSONObject("trigger");
                for (String key : new String[]{"scene", "path", "endpoint"}) {
                    if (!trigger.has(key)) continue;
                    String text = trigger.getString(key).trim();
                    if ("scene".equals(key) && !text.contains(".")) text = "scene." + text;
                    trigger.put(key, text);
                }
                if (trigger.has("contentId")) normalizeContent(trigger);
            } else if (value.opt("personId") instanceof String) {
                value.put("personId", value.getString("personId").trim());
            } else if (value.opt("contentId") instanceof String) {
                normalizeContent(value);
            } else return failure("invalid");
        } catch (JSONException malformed) {
            return failure("invalid");
        }
        return change("map", uid, revision, value);
    }

    private static void normalizeContent(JSONObject value) throws JSONException {
        String id = value.getString("contentId").trim();
        int colon = id.indexOf(':');
        if (colon <= 0) throw new JSONException("Invalid content");
        value.put("contentId", id.substring(0, colon).toLowerCase(Locale.ROOT) + id.substring(colon));
    }

    JSONObject remove(String uid, String revision) throws JSONException {
        return change("remove", uid, revision, new JSONObject());
    }

    private JSONObject change(String op, String uid, String revision, JSONObject value) throws JSONException {
        if (!validUid(uid) || !validRevision(revision)) return failure("invalid");
        String id = ids.get();
        String subject;
        try {
            subject = "v2:" + op + ":" + uid + ":" + id + ":" + revision + ":" + digest(value);
        } catch (JSONException invalid) {
            return failure("invalid");
        }
        JSONObject body = value.put("op", op).put("uid", uid).put("revision", revision)
                .put("requestId", id).put("lockState", lock);
        return detail(uid, client.managerPost(body, subject, adminProof));
    }

    JSONObject run(String uid, String revision) throws JSONException {
        if (!validUid(uid) || !validRevision(revision)) return failure("invalid");
        String id = ids.get();
        JSONObject body = new JSONObject().put("uid", uid).put("tapId", id)
                .put("lockState", lock).put("runRevision", revision);
        JSONObject result = client.managerPost(body, "run:" + uid + ":" + id + ":" + revision, runProof);
        if (result.optBoolean("ok") && !result.optString("status").matches("triggered|debounced")) {
            return failure("unavailable");
        }
        return result;
    }

    private static String digest(JSONObject value) throws JSONException {
        try {
            byte[] bytes = MessageDigest.getInstance("SHA-256").digest(canonical(value).getBytes(StandardCharsets.UTF_8));
            StringBuilder hex = new StringBuilder(64);
            for (byte b : bytes) hex.append(String.format(Locale.ROOT, "%02x", b & 255));
            return hex.toString();
        } catch (NoSuchAlgorithmException impossible) {
            throw new IllegalStateException(impossible);
        }
    }

    /** Match NfcTagManager's UTF-16 key ordering and ECMAScript primitive spelling. */
    private static String canonical(Object value) throws JSONException {
        if (value instanceof JSONObject) {
            JSONObject obj = (JSONObject) value;
            TreeSet<String> keys = new TreeSet<>();
            java.util.Iterator<String> it = obj.keys();
            while (it.hasNext()) keys.add(it.next());
            StringBuilder out = new StringBuilder("{");
            for (String key : keys) {
                if (out.length() > 1) out.append(',');
                out.append(quote(key)).append(':').append(canonical(obj.get(key)));
            }
            return out.append('}').toString();
        }
        if (value instanceof JSONArray) {
            JSONArray array = (JSONArray) value;
            StringBuilder out = new StringBuilder("[");
            for (int i = 0; i < array.length(); i++) {
                if (i > 0) out.append(',');
                out.append(canonical(array.get(i)));
            }
            return out.append(']').toString();
        }
        if (value instanceof String) return quote((String) value);
        if (!(value instanceof Number)) return value.toString();
        double number = ((Number) value).doubleValue();
        if (!(Math.abs(number) <= 9007199254740991d)) throw new JSONException("Invalid number");
        if (number == (long) number) return Long.toString((long) number);
        BigDecimal exact = new BigDecimal(number);
        for (int digits = 1; digits <= 17; digits++) {
            BigDecimal decimal = exact.round(new MathContext(digits, RoundingMode.HALF_EVEN)).stripTrailingZeros();
            if (decimal.doubleValue() == number) return Math.abs(number) < 1e-6
                    ? decimal.toString().replace('E', 'e') : decimal.toPlainString();
        }
        throw new JSONException("Invalid number");
    }

    private static String quote(String value) {
        StringBuilder out = new StringBuilder("\"");
        for (int i = 0; i < value.length(); i++) {
            char c = value.charAt(i);
            int escape = "\"\\\b\f\n\r\t".indexOf(c);
            if (escape >= 0) out.append('\\').append("\"\\bfnrt".charAt(escape));
            else if (Character.isHighSurrogate(c) && i + 1 < value.length() && Character.isLowSurrogate(value.charAt(i + 1))) {
                out.append(c).append(value.charAt(++i));
            } else if (c < 32 || Character.isSurrogate(c)) out.append(String.format(Locale.ROOT, "\\u%04x", (int) c));
            else out.append(c);
        }
        return out.append('"').toString();
    }
}
