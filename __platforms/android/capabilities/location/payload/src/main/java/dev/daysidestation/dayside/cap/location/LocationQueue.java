package dev.daysidestation.dayside.cap.location;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.HashSet;
import java.util.List;
import java.util.Locale;
import java.util.Set;

/**
 * The phone's positions waiting to go home, on disk (files/payloads/state/location-queue/).
 * Every change is written before the call returns, so a killed process, a reboot or a
 * payload swap loses nothing, and a batch that was out when the process died is sent
 * again under the same batch id (the backend answers it as a duplicate if it had it).
 *
 *   open.json          the batch being filled
 *   batch-<n>.json     closed batches, sent oldest first, one at a time
 *   parked-<id>.json   what the backend refused for good (kept to look at, never sent again)
 *   meta.json          the batch counter
 *
 * A batch closes at 200 points or when its oldest point is 15 minutes old; a geofence
 * event closes it at once. The queue holds at most 50,000 points: above that the
 * heartbeats go first, then the oldest fixes are thinned to one every 5 minutes.
 * Nothing else is deleted before the backend answered 200 for it.
 *
 * Pure java.io and org.json, no clock of its own: the caller passes the time.
 */
final class LocationQueue {
    static final String DIR = "location-queue";
    static final int BATCH_POINTS = 200;
    static final long BATCH_AGE_MS = 15 * 60_000L;
    static final int CAP = 50_000;
    static final long THIN_MS = 5 * 60_000L;

    /** One closed batch, as it is sent. */
    static final class Batch {
        final String batchId;
        final JSONArray points;
        final JSONArray events;
        final File file;

        Batch(String batchId, JSONArray points, JSONArray events, File file) {
            this.batchId = batchId;
            this.points = points;
            this.events = events;
            this.file = file;
        }

        int size() { return points.length() + events.length(); }
    }

    private final File dir;
    private final String install;
    private final int cap;
    private JSONObject open;
    private long seq;

    LocationQueue(File dir, String install) { this(dir, install, CAP); }

    LocationQueue(File dir, String install, int cap) {
        this.dir = dir;
        this.install = install;
        this.cap = cap;
        dir.mkdirs();
        open = read(new File(dir, "open.json"));
        if (open == null || !open.has("points")) open = emptyOpen();
        JSONObject meta = read(new File(dir, "meta.json"));
        seq = meta == null ? 0 : meta.optLong("seq", 0);
        // A batch file is never numbered below the counter: the counter is the larger of the two.
        for (String name : batchNames()) seq = Math.max(seq, number(name));
    }

    private static JSONObject emptyOpen() {
        try { return new JSONObject().put("points", new JSONArray()).put("events", new JSONArray()).put("openedAtMs", 0L); }
        catch (JSONException impossible) { throw new IllegalStateException(impossible); }
    }

    /**
     * Adds spooled lines (fixes, heartbeats, geofence events) to the open batch, skipping
     * an id it already holds. Closes the batch when it is full or an event arrived.
     * Answers how many were added.
     */
    synchronized int add(List<JSONObject> lines, long nowMs) {
        if (lines.isEmpty()) return 0;
        JSONArray points = open.optJSONArray("points");
        JSONArray events = open.optJSONArray("events");
        Set<String> have = ids(points);
        have.addAll(ids(events));
        int added = 0;
        boolean event = false;
        for (JSONObject line : lines) {
            String id = line.optString("id", "");
            if (id.isEmpty() || !have.add(id)) continue;
            if ("geofence".equals(line.optString("kind"))) { events.put(line); event = true; }
            else points.put(line);
            added++;
        }
        if (added == 0) return 0;
        try { if (open.optLong("openedAtMs", 0) == 0) open.put("openedAtMs", nowMs); }
        catch (JSONException impossible) { throw new IllegalStateException(impossible); }
        saveOpen();
        if (event || points.length() >= BATCH_POINTS) close();
        enforceCap();
        return added;
    }

    /** Closes the open batch when its oldest point is 15 minutes old. True when it closed one. */
    synchronized boolean closeIfDue(long nowMs) {
        if (openSize() == 0) return false;
        long oldest = open.optLong("openedAtMs", nowMs);
        JSONArray points = open.optJSONArray("points");
        for (int i = 0; i < points.length(); i++) {
            long at = points.optJSONObject(i).optLong("atMs", oldest);
            if (at > 0) oldest = Math.min(oldest, at);
        }
        if (nowMs - oldest < BATCH_AGE_MS) return false;
        close();
        return true;
    }

    /** Closes the open batch now, whatever its age (the trail turned off, a test). */
    synchronized void close() {
        if (openSize() == 0) return;
        JSONArray points = open.optJSONArray("points");
        JSONArray events = open.optJSONArray("events");
        // Never more than the backend takes in one request.
        for (int from = 0; from < Math.max(points.length(), 1); from += 500) {
            JSONArray slice = new JSONArray();
            for (int i = from; i < Math.min(points.length(), from + 500); i++) slice.put(points.opt(i));
            writeBatch(slice, from == 0 ? events : new JSONArray());
        }
        open = emptyOpen();
        saveOpen();
    }

    private void writeBatch(JSONArray points, JSONArray events) {
        seq++;
        String batchId = "b-" + install + "-" + seq;
        try {
            JSONObject b = new JSONObject().put("batchId", batchId).put("points", points).put("events", events);
            write(new File(dir, String.format(Locale.ROOT, "batch-%012d.json", seq)), b);
            write(new File(dir, "meta.json"), new JSONObject().put("seq", seq));
        } catch (JSONException impossible) {
            throw new IllegalStateException(impossible);
        }
    }

    /** The oldest closed batch, or null. */
    synchronized Batch next() {
        for (String name : batchNames()) {
            File f = new File(dir, name);
            JSONObject b = read(f);
            if (b == null) { f.delete(); continue; }
            return new Batch(b.optString("batchId"), arr(b, "points"), arr(b, "events"), f);
        }
        return null;
    }

    /** The backend has it (200): gone. */
    synchronized void done(String batchId) {
        Batch b = find(batchId);
        if (b != null) b.file.delete();
    }

    /** Refused for good (400): kept aside, never sent again. */
    synchronized void park(String batchId, String reason) {
        Batch b = find(batchId);
        if (b == null) return;
        parkAside(batchId, reason, b.points, b.events);
        b.file.delete();
    }

    /**
     * Some points or events refused, the rest stored (422): the refused ones are kept
     * aside, the batch is gone.
     */
    synchronized void parkSome(String batchId, Set<String> refused, String reason) {
        Batch b = find(batchId);
        if (b == null) return;
        JSONArray points = new JSONArray(), events = new JSONArray();
        for (int i = 0; i < b.points.length(); i++) if (refused.contains(b.points.optJSONObject(i).optString("id"))) points.put(b.points.opt(i));
        for (int i = 0; i < b.events.length(); i++) if (refused.contains(b.events.optJSONObject(i).optString("id"))) events.put(b.events.opt(i));
        if (points.length() + events.length() > 0) parkAside(batchId, reason, points, events);
        b.file.delete();
    }

    /** Too large for the backend (413): two batches of half each, under new ids. */
    synchronized void split(String batchId) {
        Batch b = find(batchId);
        if (b == null) return;
        int half = Math.max(1, b.points.length() / 2);
        JSONArray first = new JSONArray(), second = new JSONArray();
        for (int i = 0; i < b.points.length(); i++) (i < half ? first : second).put(b.points.opt(i));
        JSONArray e1 = new JSONArray(), e2 = new JSONArray();
        for (int i = 0; i < b.events.length(); i++) (i < Math.max(1, b.events.length() / 2) ? e1 : e2).put(b.events.opt(i));
        // Written before the original is removed: a crash in between sends some twice, never none.
        writeBatch(first, e1);
        if (second.length() + e2.length() > 0) writeBatch(second, e2);
        b.file.delete();
    }

    private void parkAside(String batchId, String reason, JSONArray points, JSONArray events) {
        try {
            write(new File(dir, "parked-" + batchId + ".json"), new JSONObject().put("batchId", batchId)
                    .put("reason", reason == null ? "" : reason).put("points", points).put("events", events));
        } catch (JSONException impossible) {
            throw new IllegalStateException(impossible);
        }
    }

    private Batch find(String batchId) {
        for (String name : batchNames()) {
            File f = new File(dir, name);
            JSONObject b = read(f);
            if (b != null && batchId.equals(b.optString("batchId"))) return new Batch(batchId, arr(b, "points"), arr(b, "events"), f);
        }
        return null;
    }

    /** Points and events waiting: the open batch and the closed ones, not what is parked. */
    synchronized int depth() {
        int n = openSize();
        for (String name : batchNames()) {
            JSONObject b = read(new File(dir, name));
            if (b != null) n += arr(b, "points").length() + arr(b, "events").length();
        }
        return n;
    }

    synchronized int batches() { return batchNames().size(); }

    synchronized int parked() {
        String[] names = dir.list();
        int n = 0;
        if (names != null) for (String name : names) if (name.startsWith("parked-")) n++;
        return n;
    }

    synchronized int openSize() { return open.optJSONArray("points").length() + open.optJSONArray("events").length(); }

    /**
     * Above the cap: heartbeats go first, oldest batch first; then the oldest fixes are
     * thinned to one every 5 minutes. Events are never dropped.
     */
    synchronized void enforceCap() {
        int depth = depth();
        if (depth <= cap) return;
        for (String kind : new String[] { "heartbeat", "fix" }) {
            for (String name : batchNames()) {
                if (depth <= cap) return;
                File f = new File(dir, name);
                JSONObject b = read(f);
                if (b == null) continue;
                JSONArray points = arr(b, "points");
                JSONArray kept = new JSONArray();
                long lastKeptMs = Long.MIN_VALUE;
                for (int i = 0; i < points.length(); i++) {
                    JSONObject p = points.optJSONObject(i);
                    boolean drop;
                    if (depth <= cap || !kind.equals(p.optString("kind", "fix"))) drop = false;
                    else if ("heartbeat".equals(kind)) drop = true;
                    else {
                        long at = p.optLong("atMs", 0);
                        drop = lastKeptMs != Long.MIN_VALUE && at - lastKeptMs < THIN_MS;
                        if (!drop) lastKeptMs = at;
                    }
                    if (drop) depth--; else kept.put(p);
                }
                if (kept.length() == points.length()) continue;
                try {
                    if (kept.length() + arr(b, "events").length() == 0) f.delete();
                    else write(f, b.put("points", kept));
                } catch (JSONException impossible) {
                    throw new IllegalStateException(impossible);
                }
            }
        }
    }

    // ── files ─────────────────────────────────────────────────────────────────

    private List<String> batchNames() {
        String[] names = dir.list();
        List<String> out = new ArrayList<>();
        if (names == null) return out;
        Arrays.sort(names);
        for (String name : names) if (name.startsWith("batch-") && name.endsWith(".json")) out.add(name);
        return out;
    }

    private static long number(String name) {
        try { return Long.parseLong(name.substring("batch-".length(), name.length() - ".json".length())); }
        catch (RuntimeException notOurs) { return 0; }
    }

    private void saveOpen() { write(new File(dir, "open.json"), open); }

    private static JSONArray arr(JSONObject o, String key) {
        JSONArray a = o.optJSONArray(key);
        return a == null ? new JSONArray() : a;
    }

    private static Set<String> ids(JSONArray a) {
        Set<String> out = new HashSet<>();
        for (int i = 0; i < a.length(); i++) {
            JSONObject o = a.optJSONObject(i);
            if (o != null) out.add(o.optString("id"));
        }
        return out;
    }

    private static JSONObject read(File f) {
        if (!f.isFile()) return null;
        try { return new JSONObject(new String(Files.readAllBytes(f.toPath()), StandardCharsets.UTF_8)); }
        catch (IOException | JSONException unreadable) { return null; }
    }

    /** Written to a part file, synced, then renamed over the old one: a crash leaves one or the other whole. */
    private static void write(File f, JSONObject o) {
        File part = new File(f.getPath() + ".part");
        try {
            try (FileOutputStream out = new FileOutputStream(part)) {
                out.write(o.toString().getBytes(StandardCharsets.UTF_8));
                out.getFD().sync();
            }
            if (!part.renameTo(f)) {
                f.delete();
                if (!part.renameTo(f)) throw new IOException("rename failed");
            }
        } catch (IOException e) {
            throw new IllegalStateException("location queue not written: " + e.getClass().getSimpleName(), e);
        }
    }
}
