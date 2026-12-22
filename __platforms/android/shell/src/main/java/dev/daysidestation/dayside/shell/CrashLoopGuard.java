package dev.daysidestation.dayside.shell;

import org.json.JSONObject;

import java.io.File;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;

/**
 * Counts the process's starts in a row that never reached a healthy run, so a build whose
 * home screen or service dies over and over cannot keep a device-owner device behind a
 * HOME it cannot leave.
 *
 * Each process start is counted once (the shell service's creation). After
 * {@link #HEALTHY_AFTER_MS} of the process being up, the count is cleared: that run was
 * healthy. At {@link #LIMIT} starts with no healthy run between them, the shell runs the
 * same release as the lifeline's POST /owner/release (the persistent HOME, the HOME alias,
 * lock task, the status bar and, except on the native home, the keyguard), sets the owner hold so no payload applies
 * the policy again, and starts counting from zero. The payload's own crash counting (3
 * starts in 10 minutes on one payload rolls it back) runs first; this is for a death the
 * rollback did not end.
 *
 * The count is a small file in the app's files directory, outside the payload store, so
 * neither a payload swap nor the lifeline's settings reset clears it.
 */
final class CrashLoopGuard {
    static final int LIMIT = 5;
    static final long HEALTHY_AFTER_MS = 120_000L;

    private final File file;
    private String recovery;

    CrashLoopGuard(File filesDir) { this.file = new File(filesDir, "shell-starts.json"); }

    /** Record one process start. Returns the number of starts in a row with no healthy run, this one included. */
    synchronized int recordStart(long nowMs) { return recordStart(nowMs, 0); }

    /**
     * As above. {@code installedAtMs} is when the APK now installed was installed
     * (PackageInfo.lastUpdateTime): the first start of a new install counts as the first in
     * a row, so the restarts of updates sent one after another never add up to a trip.
     */
    synchronized int recordStart(long nowMs, long installedAtMs) {
        JSONObject o = read();
        boolean newInstall = installedAtMs != 0 && o.optLong("installedAtMs", 0) != installedAtMs;
        int starts = newInstall ? 1 : o.optInt("starts", 0) + 1;
        try { o.put("starts", starts).put("lastStartMs", nowMs).put("installedAtMs", installedAtMs); } catch (Exception ignored) { }
        write(o);
        return starts;
    }

    static boolean tripped(int starts) { return starts >= LIMIT; }

    /** The process has been up long enough: the run was healthy. */
    synchronized void markHealthy(long nowMs) {
        JSONObject o = read();
        try { o.put("starts", 0).put("healthyAtMs", nowMs); } catch (Exception ignored) { }
        write(o);
    }

    /** The shell still releases owner policy before requesting verified baked recovery. */
    synchronized String recoveryReason() { return recovery; }

    /** The release ran (or was refused): count from zero again, and keep what happened. */
    synchronized void recordTrip(long nowMs, int starts, String outcome) {
        JSONObject o = read();
        recovery = "shell crash loop after " + starts + " starts";
        try { o.put("starts", 0).put("trippedAtMs", nowMs).put("trippedAfter", starts).put("tripOutcome", outcome); } catch (Exception ignored) { }
        write(o);
    }

    /** For the lifeline's status: the count, the limit, and the last trip. */
    synchronized JSONObject status() {
        JSONObject o = read();
        try { o.put("limit", LIMIT).put("healthyAfterMs", HEALTHY_AFTER_MS); } catch (Exception ignored) { }
        return o;
    }

    private JSONObject read() {
        try {
            if (!file.isFile()) return new JSONObject();
            return new JSONObject(new String(Files.readAllBytes(file.toPath()), StandardCharsets.UTF_8));
        } catch (Exception e) {
            // An unreadable count starts over; it never stops the app from starting.
            return new JSONObject();
        }
    }

    /** Written through a temporary file, so a death in the middle never leaves half a count. */
    private void write(JSONObject o) {
        try {
            File tmp = new File(file.getPath() + ".tmp");
            Files.write(tmp.toPath(), o.toString().getBytes(StandardCharsets.UTF_8));
            Files.move(tmp.toPath(), file.toPath(), java.nio.file.StandardCopyOption.REPLACE_EXISTING,
                    java.nio.file.StandardCopyOption.ATOMIC_MOVE);
        } catch (Exception ignored) { }
    }
}
