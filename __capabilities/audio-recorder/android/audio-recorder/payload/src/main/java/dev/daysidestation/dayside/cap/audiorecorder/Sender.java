package dev.daysidestation.dayside.cap.audiorecorder;

import dev.daysidestation.dayside.core.backend.Http;

import org.json.JSONException;
import org.json.JSONObject;

import java.io.File;
import java.io.FileInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.Collections;
import java.util.List;
import java.util.function.Function;

/**
 * Sends pieces to the station, oldest first, and deletes each one only when the station says
 * it is stored. Sending the same piece twice is safe there. Nothing is ever given up: with no
 * network, or a station that refuses, the pieces wait here.
 */
final class Sender {
    static final String PATH = "/api/v1/piano/room-recordings/";
    private static final long FIRST_WAIT_MS = 5_000;
    private static final long LAST_WAIT_MS = 5 * 60_000;

    private final File root;
    private final RoomRecorder recorder;
    private final Http http;
    private final Function<String, String> url;
    private final RoomRecorder.Events events;
    private final Object wake = new Object();
    private volatile boolean stopped;
    private boolean asked;
    private long wait = FIRST_WAIT_MS;
    private volatile String error;
    private Thread thread;

    Sender(File root, RoomRecorder recorder, Http http, Function<String, String> url, RoomRecorder.Events events) {
        this.root = root;
        this.recorder = recorder;
        this.http = http;
        this.url = url;
        this.events = events;
    }

    synchronized void start() {
        if (thread != null) return;
        thread = new Thread(this::run, "room-recorder-send");
        thread.setDaemon(true);
        thread.start();
    }

    void stop() {
        stopped = true;
        ask();
    }

    /** Something new to send. */
    void ask() {
        synchronized (wake) { asked = true; wake.notifyAll(); }
    }

    /** Pieces here that the station does not have yet, and what the last try met. */
    void report(JSONObject into) throws JSONException {
        int waiting = 0;
        for (File dir : folders()) {
            File[] pieces = dir.listFiles((d, name) -> name.endsWith(".aac"));
            waiting += pieces == null ? 0 : pieces.length;
        }
        into.put("waiting", waiting).put("sendError", error == null ? JSONObject.NULL : error);
    }

    private File[] folders() {
        File[] dirs = root.listFiles((d, name) -> Recording.ID.matcher(name).matches());
        return dirs == null ? new File[0] : dirs;
    }

    private void run() {
        while (!stopped) {
            boolean done = sendAll();
            wait = done ? FIRST_WAIT_MS : Math.min(LAST_WAIT_MS, wait * 2);
            synchronized (wake) {
                // After a failure the wait is kept even when a new piece asks: the reason stands.
                long until = System.nanoTime() / 1_000_000 + wait;
                while (!stopped && !(done && asked)) {
                    long left = until - System.nanoTime() / 1_000_000;
                    if (!done && left <= 0) break;
                    try { if (done) wake.wait(); else wake.wait(left); } catch (InterruptedException end) { return; }
                }
                asked = false;
            }
        }
    }

    /** One pass over everything here. False when something could not be sent. */
    boolean sendAll() {
        String failed = null;
        for (Recording r : recordings()) {
            if (stopped) return true;
            // One the station refuses must not hold back the others.
            try { send(r); }
            catch (IOException | JSONException | RuntimeException e) {
                failed = e.getMessage() == null ? e.getClass().getSimpleName() : e.getMessage();
            }
        }
        if (failed != null && !failed.equals(error)) {
            try { events.say("recorder.send-failed", "warn", new JSONObject().put("error", failed)); }
            catch (JSONException impossible) { throw new IllegalStateException(impossible); }
        }
        error = failed;
        return failed == null;
    }

    private void send(Recording r) throws IOException, JSONException {
        // Asked before the pieces are listed: once it is finished, no piece can be added.
        boolean finished = r.finished();
        for (File piece : r.waiting()) {
            if (stopped) return;
            check(http.postFile(url.apply(PATH + r.id() + "/pieces/" + Recording.number(piece)), "audio/aac", piece,
                    Collections.singletonMap("X-Dayside-Sha256", sha256(piece))));
            if (!piece.delete()) throw new IOException("a sent piece could not be deleted");
        }
        if (!finished) return;
        check(http.postJson(url.apply(PATH + r.id() + "/finish"), new JSONObject()
                .put("startedAt", r.startedAt()).put("endedAt", r.endedAt()).put("reason", r.reason())
                .put("pieces", r.pieces()).put("durationMs", r.durationMs()).toString()));
        r.delete();
        events.say("recorder.sent", "info", new JSONObject().put("id", r.id()).put("pieces", r.pieces()));
    }

    /** The one being recorded is the recorder's own object: reading it again would mend its open piece. */
    private List<Recording> recordings() {
        List<Recording> all = new java.util.ArrayList<>();
        Recording live = recorder.current();
        for (File dir : folders()) {
            if (live != null && dir.getName().equals(live.id())) { all.add(live); continue; }
            Recording r = Recording.finishedIn(dir);
            if (r != null) all.add(r);
        }
        return all;
    }

    private static void check(Http.Reply reply) throws IOException {
        if (!reply.ok()) throw new IOException("the station answered " + reply.status);
    }

    static String sha256(File file) throws IOException {
        try (InputStream in = new FileInputStream(file)) {
            MessageDigest digest = MessageDigest.getInstance("SHA-256");
            byte[] buffer = new byte[65536];
            int n;
            while ((n = in.read(buffer)) > 0) digest.update(buffer, 0, n);
            StringBuilder hex = new StringBuilder();
            for (byte b : digest.digest()) hex.append(String.format("%02x", b));
            return hex.toString();
        } catch (NoSuchAlgorithmException impossible) {
            throw new IllegalStateException(impossible);
        }
    }
}
