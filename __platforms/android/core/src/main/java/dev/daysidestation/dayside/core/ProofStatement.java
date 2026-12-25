package dev.daysidestation.dayside.core;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.time.OffsetDateTime;
import java.time.format.DateTimeFormatter;
import java.time.temporal.ChronoUnit;
import java.util.ArrayList;
import java.util.Base64;
import java.util.Collections;
import java.util.List;
import java.util.Map;
import java.util.regex.Pattern;

/**
 * The exact text a device signs to prove a decision. The backend builds the same bytes
 * (__capabilities/device-trust/server/domain/ProofStatement.mjs); both test against
 * shared/contracts/fixtures/proof-statement.json.
 *
 * Eight UTF-8 lines joined by "\n", no trailing newline: dayside-proof/v1, deviceId,
 * keyId, context, subject, digest, nonce, signedAt. The digest is base64url SHA-256 of
 * the canonical JSON of {decision, terms, message} (absent ones null), or of {} when
 * there is no decision. Canonical JSON: keys sorted by UTF-16 code units, no whitespace,
 * strings escaped as JavaScript's JSON.stringify does, integers only. Pure Java.
 */
public final class ProofStatement {
    public static final String VERSION = "dayside-proof/v1";
    public static final List<String> CONTEXTS = Collections.unmodifiableList(java.util.Arrays.asList(
            "approval:decide", "nfc:tap", "nfc:admin", "otp:enroll", "otp:assign", "push:hello", "notification:press", "admin:unlock"));

    private static final Pattern FIELD = Pattern.compile("[^\\n\\r]{1,200}");
    private static final Pattern SIGNED_AT = Pattern.compile(
            "\\d{4}-\\d{2}-\\d{2}T\\d{2}:\\d{2}:\\d{2}(\\.\\d{1,9})?(Z|[+-]\\d{2}:\\d{2})");

    private ProofStatement() { }

    /** The statement's text. IllegalArgumentException names a field that cannot be written. */
    public static String build(String deviceId, String keyId, String context, String subject,
                               String digest, String nonce, String signedAt) {
        String[] names = { "deviceId", "keyId", "context", "subject", "digest", "nonce", "signedAt" };
        String[] values = { deviceId, keyId, context, subject, digest, nonce, signedAt };
        for (int i = 0; i < values.length; i++) {
            if (values[i] == null || !FIELD.matcher(values[i]).matches()) {
                throw new IllegalArgumentException("proof statement field " + names[i] + " is not one line of 1-200 characters");
            }
        }
        if (!CONTEXTS.contains(context)) throw new IllegalArgumentException("proof statement context " + context + " is unknown");
        if (!SIGNED_AT.matcher(signedAt).matches()) throw new IllegalArgumentException("proof statement signedAt is not ISO-8601 with an offset");
        return String.join("\n", VERSION, deviceId, keyId, context, subject, digest, nonce, signedAt);
    }

    /** signedAt for now: ISO-8601 to the second, with this phone's offset. */
    public static String signedAtNow() {
        return OffsetDateTime.now().truncatedTo(ChronoUnit.SECONDS).format(DateTimeFormatter.ISO_OFFSET_DATE_TIME);
    }

    /**
     * The digest line. With a null decision, of {}; otherwise of {decision, terms, message}.
     * Terms are a JSON value as {@link #canonicalJson} reads it (Map, List, String, Boolean,
     * Integer/Long, null).
     */
    public static String digest(String decision, Object terms, String message) {
        return sha256(canonicalJson(decisionBody(decision, terms, message)));
    }

    /** The digest of {}: a hello's or a tap's. */
    public static String emptyDigest() {
        return sha256("{}");
    }

    private static Map<String, Object> decisionBody(String decision, Object terms, String message) {
        Map<String, Object> body = new java.util.HashMap<>();
        body.put("decision", decision);
        body.put("terms", terms);
        body.put("message", message);
        return body;
    }

    static String sha256(String text) {
        try {
            byte[] hash = MessageDigest.getInstance("SHA-256").digest(text.getBytes(StandardCharsets.UTF_8));
            return Base64.getUrlEncoder().withoutPadding().encodeToString(hash);
        } catch (NoSuchAlgorithmException impossible) {
            throw new IllegalStateException(impossible);
        }
    }

    /** Canonical JSON of a Map / List / String / Boolean / Integer / Long / null. */
    public static String canonicalJson(Object value) {
        StringBuilder out = new StringBuilder();
        write(out, value);
        return out.toString();
    }

    private static void write(StringBuilder out, Object value) {
        if (value == null) {
            out.append("null");
        } else if (value instanceof String) {
            quote(out, (String) value);
        } else if (value instanceof Boolean) {
            out.append(((Boolean) value) ? "true" : "false");
        } else if (value instanceof Integer || value instanceof Long || value instanceof Short || value instanceof Byte) {
            long n = ((Number) value).longValue();
            if (Math.abs(n) > 9007199254740991L) throw new IllegalArgumentException("canonical JSON holds safe integers only");
            out.append(n);
        } else if (value instanceof Map) {
            List<String> keys = new ArrayList<>();
            for (Object k : ((Map<?, ?>) value).keySet()) keys.add(String.valueOf(k));
            Collections.sort(keys);
            out.append('{');
            boolean first = true;
            for (String key : keys) {
                if (!first) out.append(',');
                first = false;
                quote(out, key);
                out.append(':');
                write(out, ((Map<?, ?>) value).get(key));
            }
            out.append('}');
        } else if (value instanceof List) {
            out.append('[');
            boolean first = true;
            for (Object item : (List<?>) value) {
                if (!first) out.append(',');
                first = false;
                write(out, item);
            }
            out.append(']');
        } else {
            throw new IllegalArgumentException("canonical JSON cannot hold a " + value.getClass().getSimpleName());
        }
    }

    /** As JSON.stringify quotes a string: \" \\ \b \f \n \r \t, other controls as \\u00xx, the rest as is. */
    private static void quote(StringBuilder out, String s) {
        out.append('"');
        for (int i = 0; i < s.length(); i++) {
            char c = s.charAt(i);
            switch (c) {
                case '"': out.append("\\\""); break;
                case '\\': out.append("\\\\"); break;
                case '\b': out.append("\\b"); break;
                case '\f': out.append("\\f"); break;
                case '\n': out.append("\\n"); break;
                case '\r': out.append("\\r"); break;
                case '\t': out.append("\\t"); break;
                default:
                    if (c < 0x20) out.append(String.format("\\u%04x", (int) c));
                    else out.append(c);
            }
        }
        out.append('"');
    }
}
