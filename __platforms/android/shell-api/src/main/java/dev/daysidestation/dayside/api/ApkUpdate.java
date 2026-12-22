package dev.daysidestation.dayside.api;

import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.security.MessageDigest;
import java.util.regex.Pattern;

/**
 * Installing a new APK of this app from an address the caller names: fetch, check the
 * hash, check what the APK is, and only then hand it to the system installer.
 *
 * One flow for both doors: the payload's POST /update and the lifeline's POST /update,
 * which is there for a payload that cannot serve. The APK comes over plain HTTP, so
 * nothing about it is taken on trust: it must be this app, not older than what is
 * installed, and, when the caller says what it hashes to, exactly that file.
 *
 * Pure Java. The Android side (reading the archive, the install session) is
 * {@link Installer}, which the shell implements and hands to the payload through
 * {@link ShellServices#apkInstaller()}.
 */
public final class ApkUpdate {
    /** The largest APK accepted. The shell APK with its native libraries is well under it. */
    public static final long MAX_BYTES = 256L * 1024 * 1024;

    private static final Pattern SHA256 = Pattern.compile("[0-9a-fA-F]{64}");

    private ApkUpdate() { }

    /** A refusal the caller caused or can read: reported as the route's error text. */
    public static final class Refused extends Exception {
        public Refused(String why) { super(why); }
    }

    /** What an APK file says it is. */
    public static final class ApkInfo {
        public final String packageName;
        public final long versionCode;
        public ApkInfo(String packageName, long versionCode) { this.packageName = packageName; this.versionCode = versionCode; }
    }

    public interface Fetcher { long fetch(String url, File dest) throws Exception; }

    /** The Android side of an install. */
    public interface Installer {
        /** Null when the file is not a readable APK. */
        ApkInfo inspect(File apk);
        String ownPackage();
        /** 0 when it cannot be read: nothing is refused on version grounds, and the platform still refuses a downgrade. */
        long installedVersionCode();
        /** Stream the APK into an install session and commit it. Returns the session id. */
        int commit(File apk) throws Exception;
        /**
         * True where the system installs this app's own update with no confirmation: the app
         * is device owner. Otherwise the commit puts a confirmation dialog on the screen.
         */
        boolean installsSilently();
    }

    /** A download that passed every check and was handed to the installer. */
    public static final class Committed {
        public final long bytes;
        public final int sessionId;
        public final boolean silent;
        Committed(long bytes, int sessionId, boolean silent) { this.bytes = bytes; this.sessionId = sessionId; this.silent = silent; }
    }

    /**
     * @param sha256   what the caller says the APK hashes to, already checked with
     *                 {@link #wellFormedSha256}, or null
     * @param verified run once the download passed every check, just before it is handed
     *                 to the installer. Never run for a download that failed or was refused.
     * The staged file is deleted on every path: once committed its bytes are in the install
     * session, and a refused download has no reason to stay on disk.
     */
    public static Committed run(String url, String sha256, File staged, Fetcher fetcher, Installer installer, Runnable verified)
            throws Exception {
        try {
            long bytes = fetcher.fetch(url, staged);
            String refusal = shaRefusal(sha256, sha256 == null ? null : sha256Of(staged));
            if (refusal == null) {
                ApkInfo apk = installer.inspect(staged);
                refusal = apkRefusal(apk == null ? null : apk.packageName, apk == null ? 0 : apk.versionCode,
                        installer.ownPackage(), installer.installedVersionCode());
            }
            if (refusal != null) throw new Refused(refusal);
            verified.run();
            boolean silent = installer.installsSilently();
            int sessionId = installer.commit(staged);
            return new Committed(bytes, sessionId, silent);
        } finally {
            staged.delete();
        }
    }

    public static boolean wellFormedSha256(String sha256) { return sha256 != null && SHA256.matcher(sha256).matches(); }

    /**
     * Null when the download may go on, otherwise why it is refused.
     * @param expected what the caller said the APK hashes to, or null when it said nothing
     * @param actual   the sha256 of what was downloaded
     */
    public static String shaRefusal(String expected, String actual) {
        if (expected == null) return null;
        if (actual != null && expected.equalsIgnoreCase(actual)) return null;
        return "sha256_mismatch: expected " + expected.toLowerCase(java.util.Locale.ROOT) + ", the download is " + actual;
    }

    /**
     * Null when the staged APK may be installed, otherwise why it is refused.
     * @param apkPackage the package the APK declares, or null when it could not be read as an APK
     */
    public static String apkRefusal(String apkPackage, long apkVersionCode, String ownPackage, long installedVersionCode) {
        if (apkPackage == null) return "not_an_apk: the download could not be read as an Android package";
        if (!apkPackage.equals(ownPackage)) {
            return "wrong_package: the APK is " + apkPackage + ", this app is " + ownPackage;
        }
        if (apkVersionCode < installedVersionCode) {
            return "older_version: the APK is versionCode " + apkVersionCode + ", installed is " + installedVersionCode;
        }
        return null;
    }

    public static String sha256Of(File f) throws Exception {
        MessageDigest md = MessageDigest.getInstance("SHA-256");
        try (InputStream in = new FileInputStream(f)) {
            byte[] buf = new byte[65536];
            int n;
            while ((n = in.read(buf)) > 0) md.update(buf, 0, n);
        }
        StringBuilder hex = new StringBuilder();
        for (byte b : md.digest()) hex.append(String.format("%02x", b));
        return hex.toString();
    }

    /**
     * Download a URL to a file, following redirects, giving up past the limit.
     * Returns the byte count. `what` names the download in the error.
     */
    public static long download(String url, File dest, long limit, String what) throws IOException {
        HttpURLConnection c = (HttpURLConnection) new URL(url).openConnection();
        c.setConnectTimeout(10000);
        c.setReadTimeout(30000);
        c.setInstanceFollowRedirects(true);
        try (InputStream in = c.getInputStream(); FileOutputStream out = new FileOutputStream(dest)) {
            CappedCopy.checkDeclaredLength(c.getContentLengthLong(), limit, what);
            long total = CappedCopy.copy(in, out, limit, what);
            out.flush();
            return total;
        } finally {
            c.disconnect();
        }
    }
}
