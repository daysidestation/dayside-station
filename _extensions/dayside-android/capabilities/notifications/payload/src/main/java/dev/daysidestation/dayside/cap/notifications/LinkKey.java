package dev.daysidestation.dayside.cap.notifications;

import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.StandardCopyOption;
import java.security.SecureRandom;
import java.util.Properties;

/**
 * The link key: what a dayside:// link that does something must carry. Made on the
 * phone once, at the first start of an install, and kept beside the settings overrides.
 * It stays the same for the life of the install: pinned shortcuts and widgets carry it,
 * and Android gives no reliable way to rewrite a pinned shortcut, so a key that changed
 * would break them. A fresh install (or clearing the app's data) makes a new key.
 *
 * Beside the key, a small state file ({@code <key file>.state}) keeps when it was last
 * replaced and the key before it. Only {@link #rotate} replaces the key (an explicit
 * reset, not called at start); after one, the key before is honoured for a day.
 */
final class LinkKey {
    /** How long after a replacement the key before it is still honoured. */
    static final long PREVIOUS_KEY_MS = 24L * 60 * 60 * 1000;

    private LinkKey() { }

    /** The key now in force, the one it replaced ("" when there was none), and when it was replaced. */
    static final class Rotation {
        final String current;
        final String previous;
        /** Wall clock of the last replacement (or of the key's making). */
        final long rotatedAtMs;

        Rotation(String current, String previous, long rotatedAtMs) {
            this.current = current;
            this.previous = previous;
            this.rotatedAtMs = rotatedAtMs;
        }

        /** Whether {@code previous} is still honoured at {@code now}. */
        boolean previousHonoured(long now) {
            return !previous.isEmpty() && !previous.equals(current) && now < rotatedAtMs + PREVIOUS_KEY_MS;
        }
    }

    /** At a payload start: the stored key, made when there is none. Never replaced here. */
    static Rotation atStart(File file, long now) {
        return load(file, now);
    }

    /** The stored key and state, without replacing anything (a new key when there is none). */
    static Rotation load(File file, long now) {
        String current = read(file);
        if (current == null) {
            current = loadOrCreate(file);
            // A new key: nothing before it. Its making counts as its replacement.
            writeState(file, "", now);
            return new Rotation(current, "", now);
        }
        Properties state = readState(file);
        long rotatedAt;
        String previous = "";
        if (state != null) {
            rotatedAt = parse(state.getProperty("rotated"), -1);
            String p = state.getProperty("previous", "").trim();
            if (p.length() >= 32) previous = p;
        } else {
            rotatedAt = -1;
        }
        // No state yet (a key made by a build that replaced it at every start): its file's
        // time is when that build last replaced it.
        if (rotatedAt < 0) {
            long modified = file.lastModified();
            rotatedAt = modified > 0 ? modified : now;
        }
        return new Rotation(current, previous, rotatedAt);
    }

    /** Replace the stored key now (an explicit reset; nothing calls it at start). When the new one cannot be written it still works until the payload stops. */
    static Rotation rotate(File file, long now) {
        String previous = read(file);
        if (previous == null) previous = "";
        // The state first: a stop between the two writes leaves the old key in force with
        // itself as "previous", which is harmless; the other order could lose the old key.
        writeState(file, previous, now);
        try { file.delete(); } catch (RuntimeException ignored) { }
        return new Rotation(loadOrCreate(file), previous, now);
    }

    static String loadOrCreate(File file) {
        String existing = read(file);
        if (existing != null) return existing;
        byte[] random = new byte[16];
        new SecureRandom().nextBytes(random);
        StringBuilder hex = new StringBuilder();
        for (byte b : random) hex.append(String.format("%02x", b));
        try {
            File dir = file.getParentFile();
            if (dir != null) dir.mkdirs();
            Files.write(file.toPath(), hex.toString().getBytes(StandardCharsets.UTF_8));
        } catch (Exception notStored) {
            // Kept in memory only: links built with it stop working after the payload
            // stops, and the surfaces are rebuilt with the next key at the next start.
        }
        return hex.toString();
    }

    /** The stored key, or null when there is none worth trusting. */
    private static String read(File file) {
        try {
            if (file.isFile()) {
                String existing = new String(Files.readAllBytes(file.toPath()), StandardCharsets.UTF_8).trim();
                if (existing.length() >= 32) return existing;
            }
        } catch (Exception unreadable) {
            // None, then.
        }
        return null;
    }

    static File stateFile(File file) { return new File(file.getPath() + ".state"); }

    private static Properties readState(File file) {
        File state = stateFile(file);
        if (!state.isFile()) return null;
        try (FileInputStream in = new FileInputStream(state)) {
            Properties p = new Properties();
            p.load(in);
            return p;
        } catch (Exception unreadable) {
            return null;
        }
    }

    /** Written whole and moved into place, so a reader never sees half of it. */
    private static void writeState(File file, String previous, long rotatedAt) {
        File state = stateFile(file);
        try {
            File dir = state.getParentFile();
            if (dir != null) dir.mkdirs();
            File temp = new File(state.getPath() + ".tmp");
            Properties p = new Properties();
            p.setProperty("rotated", Long.toString(rotatedAt));
            p.setProperty("previous", previous == null ? "" : previous);
            try (FileOutputStream out = new FileOutputStream(temp)) {
                p.store(out, null);
                out.getFD().sync();
            }
            Files.move(temp.toPath(), state.toPath(), StandardCopyOption.REPLACE_EXISTING, StandardCopyOption.ATOMIC_MOVE);
        } catch (Exception notStored) {
            // Without it the key file's own time stands in for the replacement time, and
            // there is no key before: the next start's surfaces carry the current key.
        }
    }

    private static long parse(String value, long fallback) {
        try { return value == null ? fallback : Long.parseLong(value.trim()); }
        catch (NumberFormatException bad) { return fallback; }
    }
}
