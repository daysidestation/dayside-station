package dev.daysidestation.dayside.api;

import java.io.File;
import java.util.concurrent.CopyOnWriteArrayList;

/** The shell changes the binding on the main thread. Workers pin a generation before starting. */
public final class MediaPartition {
    private MediaPartition() {}
    private static volatile String partition = "";
    private static volatile long expires = Long.MAX_VALUE;
    private static volatile long generation;
    private static final CopyOnWriteArrayList<Runnable> listeners = new CopyOnWriteArrayList<>();

    public static void onChange(Runnable listener) { listeners.addIfAbsent(listener); }
    public static long generation() { return generation; }

    /** Execute on the manager looper, where binding changes are serialized too. */
    public static synchronized boolean dispatch(long expectedGeneration, Runnable command) {
        if (!active() || generation != expectedGeneration) return false;
        command.run();
        return true;
    }

    /** Apply the phone's local store policy. Returns true when the partition changes. */
    public static boolean applyPhoneBinding(boolean required, boolean hasCredential, String owner, long until) {
        if (hasCredential) return pinPhone(owner, until);
        return required ? pinPhone("", 0) : unenrolled();
    }

    public static boolean pinPhone(String owner, long until) {
        boolean valid = owner != null && owner.matches("[a-f0-9]{64}") && until > System.currentTimeMillis();
        synchronized (MediaPartition.class) {
            if (valid && matches(owner)) { expires = until; return false; }
            if (!valid && partition.startsWith("unbound_")) return false;
            expires = 0;
            generation++;
            partition = valid ? owner : "unbound_" + java.util.UUID.randomUUID().toString().replace("-", "");
            if (valid) expires = until;
        }
        for (Runnable listener : listeners) listener.run();
        return true;
    }

    /**
     * A phone never given a credential: the household's one unpartitioned store, as before per-owner binding, until a
     * credential is paired. Only a server running scoped authentication can issue one; without this, a phone on a
     * household that has not turned that on could send nothing to home at all. True when it changed the binding.
     */
    public static boolean unenrolled() {
        synchronized (MediaPartition.class) {
            if (partition.isEmpty() && expires == Long.MAX_VALUE) return false;
            expires = 0;
            generation++;
            partition = "";
            expires = Long.MAX_VALUE;
        }
        for (Runnable listener : listeners) listener.run();
        return true;
    }

    public static boolean matches(String owner) {
        return !partition.isEmpty() && partition.equals(owner) && active();
    }
    /** The household's one store: a phone with nothing paired (its built-in sign-in, or none), when that is allowed. */
    public static synchronized boolean shared() { return partition.isEmpty() && active(); }
    public static boolean active() { return System.currentTimeMillis() < expires; }
    public static String suffix() { return partition.isEmpty() ? "" : "_" + partition; }
    public static File files(File root) {
        if (partition.isEmpty()) return root;
        File dir = new File(root, "media-" + partition);
        if (!dir.isDirectory() && !dir.mkdirs() && !dir.isDirectory()) throw new IllegalStateException("Media storage unavailable");
        return dir;
    }
}
