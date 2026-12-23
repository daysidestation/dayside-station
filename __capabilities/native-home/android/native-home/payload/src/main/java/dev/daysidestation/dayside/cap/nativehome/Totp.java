package dev.daysidestation.dayside.cap.nativehome;

import java.nio.ByteBuffer;
import java.util.Locale;

import javax.crypto.Mac;
import javax.crypto.spec.SecretKeySpec;

/**
 * Time-based one-time codes (RFC 6238 over RFC 4226): HMAC-SHA1, 30 s steps, 6 digits, the
 * kind an authenticator (1Password) shows for an otpauth QR. Pure; no state.
 */
final class Totp {
    static final long STEP_MS = 30_000;
    static final int DIGITS = 6;
    /** Steps either side of now that still count, for a clock that has drifted. */
    static final int DRIFT_STEPS = 1;

    private Totp() { }

    /** The step that holds {@code nowMs}. */
    static long step(long nowMs) { return Math.floorDiv(nowMs, STEP_MS); }

    /** The six-digit code for one step, as a string with its leading zeros. */
    static String code(byte[] key, long step) {
        try {
            Mac mac = Mac.getInstance("HmacSHA1");
            mac.init(new SecretKeySpec(key, "HmacSHA1"));
            byte[] h = mac.doFinal(ByteBuffer.allocate(8).putLong(step).array());
            int o = h[h.length - 1] & 0x0f;
            int bin = ((h[o] & 0x7f) << 24) | ((h[o + 1] & 0xff) << 16) | ((h[o + 2] & 0xff) << 8) | (h[o + 3] & 0xff);
            return String.format(Locale.ROOT, "%06d", bin % 1_000_000);
        } catch (java.security.GeneralSecurityException e) {
            throw new IllegalStateException("HmacSHA1 is not available", e);
        }
    }

    /**
     * The step a code matches, now or one step either side, newest first; -1 when it matches
     * none. A step at or before {@code lastUsedStep} never matches: a code is good once.
     */
    static long match(byte[] key, String code, long nowMs, long lastUsedStep) {
        if (key == null || key.length == 0 || code == null || !code.matches("\\d{" + DIGITS + "}")) return -1;
        long now = step(nowMs);
        for (long s = now + DRIFT_STEPS; s >= now - DRIFT_STEPS; s--) {
            if (s <= lastUsedStep) continue;
            if (constantTimeEquals(code(key, s), code)) return s;
        }
        return -1;
    }

    private static boolean constantTimeEquals(String a, String b) {
        if (a.length() != b.length()) return false;
        int d = 0;
        for (int i = 0; i < a.length(); i++) d |= a.charAt(i) ^ b.charAt(i);
        return d == 0;
    }

    /**
     * A base32 secret (RFC 4648, as authenticators show it: spaces, '=' and case ignored)
     * as bytes. Throws IllegalArgumentException for any other character. Never echoes it.
     */
    static byte[] base32(String secret) {
        String s = secret == null ? "" : secret.replace(" ", "").replace("=", "").toUpperCase(Locale.ROOT);
        if (s.isEmpty()) throw new IllegalArgumentException("the secret is empty");
        ByteBuffer out = ByteBuffer.allocate(s.length() * 5 / 8);
        int buffer = 0, bits = 0;
        for (int i = 0; i < s.length(); i++) {
            int v = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567".indexOf(s.charAt(i));
            if (v < 0) throw new IllegalArgumentException("the secret is not base32");
            buffer = (buffer << 5) | v;
            bits += 5;
            if (bits >= 8) {
                out.put((byte) (buffer >> (bits - 8)));
                bits -= 8;
            }
        }
        byte[] b = new byte[out.position()];
        out.flip();
        out.get(b);
        return b;
    }

    /** A rule for home.parentTotp: empty (not set up), or base32 of at least 16 characters. */
    static String problem(Object v) {
        String s = v == null ? "" : String.valueOf(v);
        if (s.isEmpty()) return null;
        try {
            if (base32(s).length < 10) return "must be base32 of at least 16 characters";
            return null;
        } catch (IllegalArgumentException e) {
            return "must be base32 (A-Z, 2-7)";
        }
    }
}
