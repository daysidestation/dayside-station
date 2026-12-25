package dev.daysidestation.dayside.cap.audiorecorder;

import org.json.JSONException;
import org.json.JSONObject;

import java.io.BufferedOutputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.RandomAccessFile;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.StandardCopyOption;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * One recording on disk: a folder with recording.json and numbered pieces. The piece being
 * written is {@code <n>.part}; it becomes {@code <n>.aac} when it is whole. Sent pieces are
 * deleted, so the next number and the length so far are kept in recording.json.
 */
final class Recording {
    static final Pattern ID = Pattern.compile("[0-9]{8}-[0-9]{6}-[a-z0-9]{4}");
    private static final Pattern PIECE = Pattern.compile("([0-9]{5})\\.aac");
    private static final String META = "recording.json";

    private final File dir;
    private final JSONObject meta;
    private FileOutputStream file;
    private BufferedOutputStream out;
    private long openFrames;

    private Recording(File dir, JSONObject meta) { this.dir = dir; this.meta = meta; }

    static Recording create(File root, String id, long startedAt, int sampleRate, int channels) throws IOException {
        if (!ID.matcher(id).matches()) throw new IllegalArgumentException("bad id");
        File dir = new File(root, id);
        if (!dir.mkdirs()) throw new IOException("the recording folder could not be made");
        Recording r = new Recording(dir, new JSONObject());
        r.put("startedAt", startedAt);
        r.put("sampleRate", sampleRate);
        r.put("channels", channels);
        r.put("next", 0);
        r.put("frames", 0L);
        r.save();
        return r;
    }

    /** Every recording still on this device, oldest first. A torn piece is mended and kept. */
    static List<Recording> all(File root) {
        List<Recording> found = new ArrayList<>();
        File[] dirs = root.listFiles();
        if (dirs == null) return found;
        Arrays.sort(dirs);
        for (File dir : dirs) {
            if (!ID.matcher(dir.getName()).matches()) continue;
            try {
                String text = new String(Files.readAllBytes(new File(dir, META).toPath()), StandardCharsets.UTF_8);
                Recording r = new Recording(dir, new JSONObject(text));
                r.mend();
                found.add(r);
            } catch (IOException | JSONException unreadable) {
                // Left in place: it may hold audio, and a person can still copy it off.
            }
        }
        return found;
    }

    /** A finished recording's folder, read without touching its files; null for any other. */
    static Recording finishedIn(File dir) {
        try {
            Recording r = new Recording(dir, new JSONObject(new String(Files.readAllBytes(new File(dir, META).toPath()), StandardCharsets.UTF_8)));
            return r.finished() ? r : null;
        } catch (IOException | JSONException unreadable) {
            return null;
        }
    }

    String id() { return dir.getName(); }
    synchronized long startedAt() { return meta.optLong("startedAt"); }
    synchronized int sampleRate() { return meta.optInt("sampleRate"); }
    synchronized int channels() { return meta.optInt("channels"); }
    synchronized int pieces() { return meta.optInt("next"); }
    synchronized boolean finished() { return meta.has("endedAt"); }
    synchronized long endedAt() { return meta.optLong("endedAt"); }
    synchronized String reason() { return meta.optString("reason", ""); }

    /** Audio kept so far, in milliseconds, with the piece being written. */
    synchronized long durationMs() {
        return (meta.optLong("frames") + openFrames) * Adts.SAMPLES_PER_FRAME * 1000L / Math.max(1, sampleRate());
    }

    /** When this recording last wrote anything. */
    long lastWrite() {
        long last = 0;
        File[] files = dir.listFiles();
        if (files != null) for (File f : files) last = Math.max(last, f.lastModified());
        return last;
    }

    synchronized void frame(byte[] aac, int length) throws IOException {
        if (out == null) {
            file = new FileOutputStream(part());
            out = new BufferedOutputStream(file, 16384);
            openFrames = 0;
        }
        out.write(Adts.header(length, sampleRate(), channels()));
        out.write(aac, 0, length);
        openFrames++;
    }

    /** On the disk itself, so that a power cut costs only what came after this. */
    synchronized void sync() throws IOException {
        if (out == null) return;
        out.flush();
        file.getFD().sync();
    }

    synchronized long openMs() { return openFrames * Adts.SAMPLES_PER_FRAME * 1000L / Math.max(1, sampleRate()); }

    /** End the piece being written; the next frame starts another. */
    synchronized void cut() throws IOException {
        if (out == null) return;
        sync();
        out.close();
        out = null;
        file = null;
        keep(openFrames);
        openFrames = 0;
    }

    synchronized void finish(long endedAt, String reason) throws IOException {
        if (finished()) return;
        try {
            cut();
        } finally {
            put("endedAt", endedAt);
            put("reason", reason);
            save();
        }
    }

    /** Whole pieces waiting to be sent, in order. */
    List<File> waiting() {
        List<File> files = new ArrayList<>();
        File[] all = dir.listFiles((d, name) -> PIECE.matcher(name).matches());
        if (all != null) { Arrays.sort(all); files.addAll(Arrays.asList(all)); }
        return files;
    }

    static int number(File piece) {
        Matcher m = PIECE.matcher(piece.getName());
        if (!m.matches()) throw new IllegalArgumentException("not a piece");
        return Integer.parseInt(m.group(1));
    }

    /** The station has all of it. */
    void delete() {
        File[] files = dir.listFiles();
        if (files != null) for (File f : files) f.delete();
        dir.delete();
    }

    private File part() { return new File(dir, name(pieces()) + ".part"); }
    private static String name(int n) { return String.format(java.util.Locale.ROOT, "%05d", n); }

    private void keep(long frames) throws IOException {
        int n = pieces();
        Files.move(part().toPath(), new File(dir, name(n) + ".aac").toPath(), StandardCopyOption.ATOMIC_MOVE);
        put("next", n + 1);
        put("frames", meta.optLong("frames") + frames);
        save();
    }

    /** After a crash: the piece that was being written is cut after its last whole frame and kept. */
    private void mend() throws IOException {
        // Renamed, and stopped before the count was saved: count it now.
        File counted = new File(dir, name(pieces()) + ".aac");
        if (counted.isFile()) {
            long[] scan;
            try (RandomAccessFile f = new RandomAccessFile(counted, "r")) { scan = Adts.scan(f); }
            put("next", pieces() + 1);
            put("frames", meta.optLong("frames") + scan[0]);
            save();
        }
        File part = part();
        if (!part.isFile()) return;
        long[] scan;
        try (RandomAccessFile f = new RandomAccessFile(part, "rw")) {
            scan = Adts.scan(f);
            f.setLength(scan[1]);
        }
        if (scan[0] == 0) part.delete();
        else keep(scan[0]);
    }

    private void put(String key, Object value) {
        try { meta.put(key, value); } catch (JSONException impossible) { throw new IllegalStateException(impossible); }
    }

    private void save() throws IOException {
        File tmp = new File(dir, META + ".tmp");
        try (FileOutputStream o = new FileOutputStream(tmp)) {
            o.write(meta.toString().getBytes(StandardCharsets.UTF_8));
            o.getFD().sync();
        }
        Files.move(tmp.toPath(), new File(dir, META).toPath(), StandardCopyOption.ATOMIC_MOVE, StandardCopyOption.REPLACE_EXISTING);
    }
}
