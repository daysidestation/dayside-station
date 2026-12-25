package dev.daysidestation.dayside.core.backend;

import java.io.File;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.util.List;
import java.util.concurrent.CopyOnWriteArrayList;
import java.util.function.Consumer;
import org.json.JSONException;
import org.json.JSONObject;

/**
 * Whether the household marked this device lost (__docs/reference/devices/ownership.md). Home
 * says so to the device's own right token only: 403 {"code":"device_lost"} on a request, or
 * push.refused on the push link. Any other refusal changes nothing here.
 *
 * While lost, BackendHttp sends nothing, so what waits to be uploaded stays where it is and
 * goes out once the device is found. Copies of the household's data that an owner registered
 * with {@link #forget} are deleted; keys and anything not yet sent are not. It holds across
 * restarts, until home answers the device normally again (webview-host's LostDevice asks).
 * One state for the process, because every capability has a client of its own.
 */
public final class DeviceLost {
    public static final String CODE = "device_lost";
    static final String FILE = "device-lost";

    private static volatile boolean lost;
    private static File mark;
    private static final List<File> copies = new CopyOnWriteArrayList<>();
    private static final List<Consumer<Boolean>> watchers = new CopyOnWriteArrayList<>();

    private DeviceLost() { }

    /** Reads what an earlier process left. Before any capability starts. */
    public static synchronized void open(File stateDir) {
        mark = new File(stateDir, FILE);
        lost = mark.exists();
    }

    public static boolean lost() { return lost; }

    public static boolean means(int status, String body) {
        if (status != 403 || body == null || !body.contains(CODE)) return false;
        try { return CODE.equals(new JSONObject(body).opt("code")); }
        catch (JSONException notJson) { return false; }
    }

    /** Home said this device is lost. */
    public static void report() { set(true); }

    /** Home answered this device normally again. */
    public static void found() { set(false); }

    /** Any thread. Called with each change; not with the state now. */
    public static void watch(Consumer<Boolean> watcher) { watchers.add(watcher); }

    public static void unwatch(Consumer<Boolean> watcher) { watchers.remove(watcher); }

    /** A file or folder that is only a copy of what home has, emptied when the device is lost. */
    public static void forget(File copy) {
        if (!copies.contains(copy)) copies.add(copy);
        if (lost) empty(copy);
    }

    /** For a client that is not BackendHttp. */
    public static void check() throws IOException {
        if (lost) throw new IOException("this device was signed out at home");
    }

    private static void set(boolean now) {
        synchronized (DeviceLost.class) {
            if (lost == now) return;
            lost = now;
            if (mark != null) {
                try {
                    if (now) Files.write(mark.toPath(), CODE.getBytes(StandardCharsets.UTF_8));
                    else Files.deleteIfExists(mark.toPath());
                } catch (IOException unwritable) { /* It holds for this process; home says it again to the next. */ }
            }
        }
        if (now) for (File copy : copies) empty(copy);
        for (Consumer<Boolean> w : watchers) {
            try { w.accept(now); } catch (RuntimeException | LinkageError ignored) { }
        }
    }

    /** A folder itself stays: its owner may write there again. */
    private static void empty(File f) {
        File[] inside = f.listFiles();
        if (inside == null) { f.delete(); return; }
        for (File each : inside) {
            empty(each);
            each.delete();
        }
    }
}
