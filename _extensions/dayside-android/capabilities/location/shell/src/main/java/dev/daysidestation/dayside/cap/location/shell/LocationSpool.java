package dev.daysidestation.dayside.cap.location.shell;

import org.json.JSONException;
import org.json.JSONObject;

import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.security.SecureRandom;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;

/**
 * Where the receivers leave what Android delivered, with no payload loaded: one JSON
 * object a line, appended and flushed before the receiver returns. The payload takes
 * the lines into its queue (LocationQueue) and only then deletes them.
 *
 * Also the small files the two halves share in the same folder: the request table the
 * payload decides (requests.json, read by the receivers to re-request updates and to
 * put the fences back after a reboot), the last activity a transition reported, and
 * this install's id, which every point and event id carries.
 *
 * Plain java.io, so it runs in JVM tests. One process writes and reads it; the lock
 * is this class's.
 */
public final class LocationSpool {
    /** Under the app's files directory. */
    public static final String DIR = "location";
    static final String SPOOL = "spool.jsonl";
    /** The spool being taken: renamed from SPOOL, deleted once the payload queued its lines. */
    static final String TAKING = "spool.taking";
    public static final String REQUESTS = "requests.json";
    static final String ACTIVITY = "activity";
    static final String INSTALL = "install-id";
    private static final Object LOCK = new Object();
    /** A spool this large is not grown further: the payload has not run for days. */
    static final long MAX_BYTES = 8L * 1024 * 1024;

    private LocationSpool() { }

    public static File dir(File filesDir) {
        File d = new File(filesDir, DIR);
        d.mkdirs();
        return d;
    }

    /** This install's id: 12 hex characters, made once. A reinstall or a cleared app is a new install. */
    public static String installId(File dir) {
        synchronized (LOCK) {
            File f = new File(dir, INSTALL);
            try {
                if (f.isFile()) {
                    String id = new String(Files.readAllBytes(f.toPath()), StandardCharsets.UTF_8).trim();
                    if (id.matches("[0-9a-f]{12}")) return id;
                }
                byte[] b = new byte[6];
                new SecureRandom().nextBytes(b);
                StringBuilder s = new StringBuilder();
                for (byte x : b) s.append(String.format(Locale.ROOT, "%02x", x & 0xff));
                writeAtomically(f, s.toString());
                return s.toString();
            } catch (IOException unwritable) {
                return "000000000000";
            }
        }
    }

    /** A fix as the location API takes it. Unknown readings are null, never 0. */
    public static JSONObject fix(String install, String kind, long atMs, double lat, double lng,
                                 Float accuracyM, Double altitudeM, Float speedMps, Float bearing, Float battery) {
        try {
            JSONObject o = new JSONObject();
            o.put("id", (("heartbeat".equals(kind)) ? "h-" : "p-") + install + "-" + atMs);
            o.put("kind", kind);
            o.put("at", iso(atMs));
            o.put("atMs", atMs);
            o.put("lat", lat);
            o.put("lng", lng);
            o.put("accuracyM", accuracyM == null ? JSONObject.NULL : (Object) (double) accuracyM);
            o.put("altitudeM", altitudeM == null ? JSONObject.NULL : (Object) altitudeM);
            o.put("speedMps", speedMps == null ? JSONObject.NULL : (Object) (double) speedMps);
            o.put("bearing", bearing == null ? JSONObject.NULL : (Object) (double) bearing);
            o.put("battery", battery == null ? JSONObject.NULL : (Object) (double) battery);
            return o;
        } catch (JSONException impossible) {
            throw new IllegalStateException(impossible);
        }
    }

    /** A geofence transition as the location API takes it. */
    public static JSONObject geofence(String install, String placeId, String transition, long atMs,
                                      Double lat, Double lng, Float accuracyM) {
        try {
            JSONObject o = new JSONObject();
            o.put("id", "e-" + install + "-" + atMs + "-" + placeId + "-" + transition);
            o.put("kind", "geofence");
            o.put("placeId", placeId);
            o.put("transition", transition);
            o.put("at", iso(atMs));
            o.put("atMs", atMs);
            if (lat != null && lng != null) { o.put("lat", lat); o.put("lng", lng); }
            o.put("accuracyM", accuracyM == null ? JSONObject.NULL : (Object) (double) accuracyM);
            return o;
        } catch (JSONException impossible) {
            throw new IllegalStateException(impossible);
        }
    }

    static String iso(long ms) {
        java.text.SimpleDateFormat f = new java.text.SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss.SSS'Z'", Locale.ROOT);
        f.setTimeZone(java.util.TimeZone.getTimeZone("UTC"));
        return f.format(new java.util.Date(ms));
    }

    /** Appends lines to the spool. False when it could not be written (full disk, or the spool is at its limit). */
    public static boolean append(File dir, List<JSONObject> lines) {
        if (lines.isEmpty()) return true;
        StringBuilder text = new StringBuilder();
        for (JSONObject line : lines) text.append(line.toString()).append('\n');
        synchronized (LOCK) {
            File f = new File(dir, SPOOL);
            if (f.length() > MAX_BYTES) return false;
            try (FileOutputStream out = new FileOutputStream(f, true)) {
                out.write(text.toString().getBytes(StandardCharsets.UTF_8));
                out.getFD().sync();
                return true;
            } catch (IOException unwritable) {
                return false;
            }
        }
    }

    /**
     * The lines waiting, oldest first: those of a take that was not finished, then the
     * spool. The spool is renamed aside first, so a receiver appends to a new one while
     * the payload queues these. Call {@link #taken} once they are on disk in the queue.
     */
    public static List<JSONObject> take(File dir) {
        synchronized (LOCK) {
            File taking = new File(dir, TAKING);
            File spool = new File(dir, SPOOL);
            List<JSONObject> out = new ArrayList<>(read(taking));
            if (spool.isFile() && spool.length() > 0) {
                List<JSONObject> fresh = read(spool);
                if (!taking.exists()) {
                    if (!spool.renameTo(taking)) return out;
                } else {
                    // A take that was never finished: fold the spool into it.
                    try (FileOutputStream w = new FileOutputStream(taking, true)) {
                        for (JSONObject line : fresh) w.write((line.toString() + "\n").getBytes(StandardCharsets.UTF_8));
                        w.getFD().sync();
                    } catch (IOException unwritable) {
                        return out;
                    }
                    spool.delete();
                }
                out.addAll(fresh);
            }
            return out;
        }
    }

    /** The lines returned by {@link #take} are in the queue: forget them. */
    public static void taken(File dir) {
        synchronized (LOCK) { new File(dir, TAKING).delete(); }
    }

    /** Whether anything waits in the spool. */
    public static boolean waiting(File dir) {
        return new File(dir, SPOOL).length() > 0 || new File(dir, TAKING).length() > 0;
    }

    private static List<JSONObject> read(File f) {
        List<JSONObject> out = new ArrayList<>();
        if (!f.isFile()) return out;
        try {
            for (String line : new String(Files.readAllBytes(f.toPath()), StandardCharsets.UTF_8).split("\n")) {
                if (line.trim().isEmpty()) continue;
                try { out.add(new JSONObject(line)); } catch (JSONException torn) { /* a line cut off by a crash */ }
            }
        } catch (IOException unreadable) {
            // Nothing to take this time.
        }
        return out;
    }

    /** The last activity a transition reported ("still", "walking", "on_bicycle", "running", "in_vehicle"), or "unknown". */
    public static String activity(File dir) {
        File f = new File(dir, ACTIVITY);
        try {
            String a = f.isFile() ? new String(Files.readAllBytes(f.toPath()), StandardCharsets.UTF_8).trim() : "";
            return a.matches("[a-z_]{1,20}") ? a : "unknown";
        } catch (IOException unreadable) {
            return "unknown";
        }
    }

    static void setActivity(File dir, String activity) {
        synchronized (LOCK) {
            try { writeAtomically(new File(dir, ACTIVITY), activity); } catch (IOException ignored) { }
        }
    }

    /** The request table the payload last wrote; an empty object when there is none. */
    public static JSONObject requests(File dir) {
        File f = new File(dir, REQUESTS);
        try {
            return f.isFile() ? new JSONObject(new String(Files.readAllBytes(f.toPath()), StandardCharsets.UTF_8)) : new JSONObject();
        } catch (IOException | JSONException unreadable) {
            return new JSONObject();
        }
    }

    /** Written by the payload. */
    public static void writeRequests(File dir, JSONObject table) throws IOException {
        synchronized (LOCK) { writeAtomically(new File(dir, REQUESTS), table.toString()); }
    }

    static void writeAtomically(File f, String text) throws IOException {
        File part = new File(f.getPath() + ".part");
        try (FileOutputStream out = new FileOutputStream(part)) {
            out.write(text.getBytes(StandardCharsets.UTF_8));
            out.getFD().sync();
        }
        if (!part.renameTo(f)) {
            f.delete();
            if (!part.renameTo(f)) throw new IOException("rename failed");
        }
    }
}
