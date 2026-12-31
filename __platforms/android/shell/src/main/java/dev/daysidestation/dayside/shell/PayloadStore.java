package dev.daysidestation.dayside.shell;

import java.io.File;
import java.io.FileInputStream;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.StandardCopyOption;
import java.security.MessageDigest;
import java.security.PublicKey;
import java.security.Signature;
import java.util.ArrayList;
import java.util.Base64;
import java.util.HashSet;
import java.util.List;
import java.util.Set;

/**
 * PayloadStore is the on-disk state behind hot-swappable payloads.
 *
 * Pure Java, no Android, so every rule here is unit-tested on the JVM. Layout
 * under {@code dir}, which is app-private storage:
 *
 * <pre>
 *   payloads/
 *     p0-baked-v3.jar          the payload extracted from the APK with shell versionCode 3
 *     p-0123456789ab.jar       a pushed payload, named after its sha256
 *     p-0123456789ab.jar.proof signed descriptor of the complete pushed JAR
 *     current                  pointer file: ONE jar filename
 *     previous                 pointer file: the jar to fall back to
 *     shell-version            the shell stamp that last extracted its baked payload
 *     boots.&lt;jar&gt;              crash counter: newline-separated epoch-ms of each boot
 * </pre>
 *
 * Pointers are files, not symlinks: they work on every filesystem and are
 * replaced atomically (write a temp file, then rename). Their values are
 * reported by the lifeline's {@code GET /payload}.
 *
 * Rollback rule: a payload whose process starts {@link #CRASH_LIMIT} times within
 * {@link #CRASH_WINDOW_MS} while it is current is demoted, {@code current ← previous},
 * so a bad payload costs about ten minutes. The shell calls {@link #recordBoot} on
 * every start and {@link #shouldRollBack} before loading; the payload never touches this.
 */
public final class PayloadStore {

    public static final int CRASH_LIMIT = 3;
    public static final long CRASH_WINDOW_MS = 10 * 60 * 1000L;
    /** Jars with this prefix come out of the APK. A pushed payload is never stored under such a name. */
    static final String BAKED_PREFIX = "p0-baked";
    private static final String BOOTS_PREFIX = "boots.";
    private static final String SHELL_STAMP = "shell-version";
    private static final String DEVICE_START = "device-start";

    static final int MAX_PROOF = 128 * 1024;
    private final File dir;
    private final ShellSelection installed;

    PayloadStore(File dir, ShellSelection installed) {
        this.installed = installed;
        this.dir = dir;
        if (!dir.exists()) dir.mkdirs();
    }

    public File dir() { return dir; }

    // A proof is one Base64 signature, then seven signed ASCII lines. Fixed
    // positions and strict token lists avoid duplicate keys or parser differences.
    static final class PayloadDescriptor {
        final String digest, identity, api;
        final Set<String> modules, declarations;
        private PayloadDescriptor(String[] lines) throws IOException {
            if (lines.length != 8 || !lines[1].equals("DaysidePayload1")
                    || !lines[2].matches("[a-z][a-z0-9]*") || !lines[3].matches("[a-zA-Z0-9._]+")
                    || !lines[4].matches("[a-f0-9]{64}") || !lines[5].matches("[a-f0-9]{64}"))
                throw new IOException("invalid payload descriptor");
            identity = lines[2] + "/" + lines[3];
            api = lines[4];
            digest = lines[5];
            modules = tokens(lines[6]);
            declarations = tokens(lines[7]);
            long applications = declarations.stream().filter(d -> d.matches("application:[0-9a-f]{64}")).count();
            if (!modules.contains("base") || applications != 1) throw new IOException("incomplete descriptor");
        }

        private static Set<String> tokens(String line) throws IOException {
            Set<String> tokens = new HashSet<>();
            for (String token : line.split(",", -1)) {
                if (!token.matches("[A-Za-z0-9._:$-]+") || !tokens.add(token))
                    throw new IOException("invalid or duplicate contribution");
            }
            return java.util.Collections.unmodifiableSet(tokens);
        }

        static PayloadDescriptor verify(byte[] proof, PublicKey key) throws IOException {
            if (proof.length > MAX_PROOF) throw new IOException("oversized proof");
            String[] lines = new String(proof, StandardCharsets.US_ASCII).split("\n", -1);
            try {
                String algorithm = "EC".equals(key.getAlgorithm()) ? "SHA256withECDSA" : "SHA256withRSA";
                Signature signature = Signature.getInstance(algorithm);
                signature.initVerify(key);
                int start = lines[0].length() + 1;
                if (start >= proof.length) throw new IOException("missing descriptor");
                signature.update(proof, start, proof.length - start);
                if (!signature.verify(Base64.getDecoder().decode(lines[0]))) throw new IOException("untrusted descriptor");
                return new PayloadDescriptor(lines);
            } catch (java.security.GeneralSecurityException | IllegalArgumentException e) {
                throw new IOException("invalid payload proof", e);
            }
        }
    }

    static final class ShellSelection {
        final PublicKey key;
        final PayloadDescriptor baked;
        ShellSelection(PublicKey key, byte[] proof) throws IOException {
            this.key = key;
            this.baked = PayloadDescriptor.verify(proof, key);
        }
        String selection() {
            return baked.identity + "/" + String.join(",", new java.util.TreeSet<>(baked.modules));
        }
    }

    static boolean compatible(PayloadDescriptor candidate, ShellSelection installed) {
        PayloadDescriptor shell = installed.baked;
        return shell.identity.equals(candidate.identity) && shell.api.equals(candidate.api)
                && shell.modules.containsAll(candidate.modules)
                && shell.declarations.containsAll(candidate.declarations);
    }

    /**
     * Ties this folder to one device's app. Another device or package is refused.
     * The same app with a different capability list, or a store from before selections, is
     * adopted: Android only updates an app from the same signer. Its state is kept, its
     * payload pointers are not: with no stamp left, the boot starts the signed baked one.
     * The selection is written last, so an interrupted adoption runs again.
     */
    synchronized void enroll() throws IOException {
        String selection = installed.selection();
        String stored = readPointer("selection");
        if (selection.equals(stored)) return;
        if (new File(dir, "selection").exists()
                && (stored == null || !stored.startsWith(installed.baked.identity + "/")))
            throw new IOException("another device's app, clean install required");
        deletePointer("current");
        deletePointer("previous");
        deletePointer(SHELL_STAMP);
        writePointer("selection", selection);
    }

    private static boolean safeName(String name) {
        return name != null && name.matches("[a-zA-Z0-9_-][a-zA-Z0-9_.-]*\\.jar") && !name.startsWith(BOOTS_PREFIX);
    }

    void verifyBaked(File jar) throws IOException {
        if (!installed.baked.digest.equals(sha256(jar))) throw new IOException("wrong baked digest");
    }

    private void verifyPush(File jar, File proof) throws IOException {
        if (!proof.isFile() || proof.length() > MAX_PROOF) throw new IOException("missing or oversized proof");
        PayloadDescriptor candidate = PayloadDescriptor.verify(Files.readAllBytes(proof.toPath()), installed.key);
        if (!compatible(candidate, installed) || !candidate.digest.equals(sha256(jar)))
            throw new IOException("incompatible payload or wrong digest");
    }

    File verified(String name) throws IOException {
        if (!safeName(name) || !installed.selection().equals(readPointer("selection")))
            throw new IOException("invalid payload or selection");
        File jar = new File(dir, name);
        if (!Files.isRegularFile(jar.toPath(), java.nio.file.LinkOption.NOFOLLOW_LINKS))
            throw new IOException("missing payload");
        if (name.startsWith(BAKED_PREFIX)) verifyBaked(jar);
        else verifyPush(jar, new File(dir, name + ".proof"));
        return jar;
    }

    boolean usable(String name) {
        try { verified(name); return true; }
        catch (IOException e) { return false; }
    }

    // ── pointers ────────────────────────────────────────────────────────────

    public String current() { String s = readPointer("current"); return safeName(s) ? s : null; }
    public String previous() { return readPointer("previous"); }

    /** Make {@code jar} current, demoting the old current to previous. */
    public synchronized void activate(String jar) throws IOException {
        verified(jar);
        String old = current();
        if (!jar.equals(old)) {
            if (usable(old)) writePointer("previous", old);
            else deletePointer("previous");
        }
        writePointer("current", jar);
    }

    /** current ← previous. Returns the jar now current, or null if nothing to fall back to. */
    public synchronized String rollback() throws IOException {
        String prev = previous();
        if (!usable(prev) || prev.equals(current()) || recentBoots(prev, System.currentTimeMillis()) >= CRASH_LIMIT) {
            deletePointer("previous");
            return null;
        }
        String cur = current();
        writePointer("current", prev);
        // The broken one becomes "previous" so a deliberate re-activate is one step,
        // but its crash counter is left intact so it cannot bounce straight back.
        if (usable(cur)) writePointer("previous", cur); else deletePointer("previous");
        return prev;
    }

    // ── shell stamp ─────────────────────────────────────────────────────────

    /** The stamp of the shell that last extracted its baked payload here, or null. */
    public String shellStamp() { return readPointer(SHELL_STAMP); }

    public synchronized void recordShellStamp(String stamp) throws IOException { writePointer(SHELL_STAMP, stamp); }

    // ── crash accounting ────────────────────────────────────────────────────

    /** Record a boot of {@code jar} at {@code nowMs}. Keeps only the recent window. */
    public synchronized void recordBoot(String jar, long nowMs) throws IOException {
        List<Long> boots = boots(jar);
        boots.add(nowMs);
        StringBuilder sb = new StringBuilder();
        for (long t : boots) if (nowMs - t <= CRASH_WINDOW_MS) sb.append(t).append('\n');
        Files.write(bootsFile(jar).toPath(), sb.toString().getBytes(StandardCharsets.UTF_8));
    }

    /**
     * Forget the starts counted before the device itself was last started. A tablet without a clock battery wakes at
     * the same wrong time after every power cut, so by the clock those starts are all within one crash window.
     * {@code id} is the kernel's own name for this run of the device; without one, everything still counts.
     */
    public synchronized void deviceStarted(String id) throws IOException {
        if (id == null || id.isEmpty()) return;
        File seen = new File(dir, DEVICE_START);
        if (seen.exists() && id.equals(new String(Files.readAllBytes(seen.toPath()), StandardCharsets.UTF_8))) return;
        File[] files = dir.listFiles();
        if (files != null) for (File file : files) if (file.getName().startsWith(BOOTS_PREFIX)) file.delete();
        Files.write(seen.toPath(), id.getBytes(StandardCharsets.UTF_8));
    }

    /** Boots of {@code jar} inside the crash window ending at {@code nowMs}. */
    public int recentBoots(String jar, long nowMs) {
        int n = 0;
        for (long t : boots(jar)) if (nowMs - t <= CRASH_WINDOW_MS) n++;
        return n;
    }

    /**
     * True when the CURRENT payload has booted too often recently — i.e. it keeps
     * crashing the process. A clean stop resets the count ({@link #markCleanStop}).
     */
    public boolean shouldRollBack(long nowMs) {
        String cur = current();
        return cur != null && recentBoots(cur, nowMs) >= CRASH_LIMIT;
    }

    /** A deliberate, orderly stop of {@code jar}: clear its crash history. */
    public synchronized void markCleanStop(String jar) {
        bootsFile(jar).delete();
    }

    // ── inventory / integrity ───────────────────────────────────────────────

    public List<String> available() {
        List<String> out = new ArrayList<>();
        File[] fs = dir.listFiles();
        // boots.<jar> also ends in .jar; it is bookkeeping, not a payload.
        if (fs != null) for (File f : fs) {
            String n = f.getName();
            if (f.isFile() && n.endsWith(".jar") && !n.startsWith(BOOTS_PREFIX)) out.add(n);
        }
        java.util.Collections.sort(out);
        return out;
    }

    /** Lower-case hex sha256 of a file. */
    public static String sha256(File f) throws IOException {
        try {
            MessageDigest md = MessageDigest.getInstance("SHA-256");
            try (FileInputStream in = new FileInputStream(f)) {
                byte[] buf = new byte[65536];
                int n;
                while ((n = in.read(buf)) > 0) md.update(buf, 0, n);
            }
            StringBuilder sb = new StringBuilder();
            for (byte b : md.digest()) sb.append(String.format("%02x", b));
            return sb.toString();
        } catch (java.security.NoSuchAlgorithmException e) {
            throw new IOException(e);
        }
    }

    /** The name a pushed payload is stored under: its content hash, never a name taken from the URL. */
    public static String pushedName(String sha256) {
        return "p-" + sha256.trim().toLowerCase(java.util.Locale.ROOT).substring(0, 12) + ".jar";
    }

    /**
     * Accept a downloaded {@code .part} file as payload {@code jar} only when its
     * sha256 and detached proof both match. A rejected download is deleted.
     * A baked name is refused too: the fallback payload only ever comes from the APK.
     */
    public synchronized void commit(File part, String jar, String expectedSha256) throws IOException {
        File proof = new File(part.getPath() + ".proof");
        try {
            if (!safeName(jar) || jar.startsWith(BAKED_PREFIX)) throw new IOException("invalid push name");
            String got = sha256(part);
            if (!got.equals(expectedSha256)) throw new IOException("sha256 mismatch");
            verifyPush(part, proof);
            File dst = new File(dir, jar);
            // Both files are checked again before rotation and on every open.
            // If interrupted between renames, an unmatched pair cannot run.
            Files.move(proof.toPath(), new File(dir, jar + ".proof").toPath(), StandardCopyOption.REPLACE_EXISTING, StandardCopyOption.ATOMIC_MOVE);
            if (!dst.isFile() || !got.equals(sha256(dst))) {
                if (!part.setReadOnly()) throw new IOException("cannot protect payload");
                Files.move(part.toPath(), dst.toPath(), StandardCopyOption.REPLACE_EXISTING, StandardCopyOption.ATOMIC_MOVE);
            }
        } finally {
            part.delete();
            proof.delete();
        }
    }

    // ── plumbing ────────────────────────────────────────────────────────────

    synchronized String recoveryReason() {
        String pending = readPointer("recovery-pending");
        return pending != null ? pending : readPointer("last-recovery");
    }
    boolean recoveryPending() { return new File(dir, "recovery-pending").exists(); }
    synchronized void recordRecovery(String reason) throws IOException {
        writePointer("recovery-pending", reason);
    }

    /** Recovery starts from the APK and must not retain a route back to a fenced payload. */
    synchronized void selectBakedForRecovery(String jar) throws IOException {
        if (!jar.startsWith(BAKED_PREFIX) || !usable(jar)) {
            throw new IOException("missing baked recovery payload: " + jar);
        }
        Files.deleteIfExists(new File(dir, "previous").toPath());
        writePointer("current", jar);
    }
    synchronized void finishRecovery() throws IOException {
        Files.move(new File(dir, "recovery-pending").toPath(), new File(dir, "last-recovery").toPath(),
                StandardCopyOption.REPLACE_EXISTING, StandardCopyOption.ATOMIC_MOVE);
    }

    private File bootsFile(String jar) { return new File(dir, BOOTS_PREFIX + jar); }

    private List<Long> boots(String jar) {
        List<Long> out = new ArrayList<>();
        File f = bootsFile(jar);
        if (!f.isFile()) return out;
        try {
            for (String line : new String(Files.readAllBytes(f.toPath()), StandardCharsets.UTF_8).split("\n")) {
                line = line.trim();
                if (!line.isEmpty()) out.add(Long.parseLong(line));
            }
        } catch (Exception ignored) { }
        return out;
    }

    private String readPointer(String name) {
        File f = new File(dir, name);
        if (!f.isFile()) return null;
        try {
            String s = new String(Files.readAllBytes(f.toPath()), StandardCharsets.UTF_8).trim();
            return s.isEmpty() ? null : s;
        } catch (IOException e) { return null; }
    }

    private void writePointer(String name, String value) throws IOException {
        File tmp = new File(dir, name + ".tmp");
        Files.write(tmp.toPath(), value.getBytes(StandardCharsets.UTF_8));
        Files.move(tmp.toPath(), new File(dir, name).toPath(),
                StandardCopyOption.REPLACE_EXISTING,
                StandardCopyOption.ATOMIC_MOVE);
    }

    private void deletePointer(String name) throws IOException { Files.deleteIfExists(new File(dir, name).toPath()); }
}
