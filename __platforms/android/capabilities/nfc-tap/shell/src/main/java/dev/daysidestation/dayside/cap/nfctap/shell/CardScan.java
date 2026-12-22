package dev.daysidestation.dayside.cap.nfctap.shell;

import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;

/** A lookup hint for the private phone address book. Never use it as proof of identity. */
final class CardScan {
    static boolean show(boolean linked, boolean learning, boolean locked) {
        return !locked && (linked || learning);
    }

    static String key(byte[] id) {
        if (id == null || (id.length != 4 && id.length != 7 && id.length != 10)
                || (id.length == 4 && id[0] == 8)) return null;
        try {
            StringBuilder out = new StringBuilder();
            for (byte b : MessageDigest.getInstance("SHA-256").digest(id))
                out.append(String.format(java.util.Locale.ROOT, "%02x", b & 255));
            return out.toString();
        } catch (NoSuchAlgorithmException impossible) {
            throw new AssertionError(impossible);
        }
    }
}
