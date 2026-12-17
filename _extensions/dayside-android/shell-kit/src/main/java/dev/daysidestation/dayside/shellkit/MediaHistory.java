package dev.daysidestation.dayside.shellkit;

import android.content.Context;
import android.content.SharedPreferences;
import dev.daysidestation.dayside.api.MediaPartition;

/**
 * Capture once when the screen or service starts. Delayed callbacks must never resolve
 * a new owner's files. Only history uses these names, leaving device settings shared.
 */
public final class MediaHistory {
    private final String suffix;
    private final long generation;

    public MediaHistory() {
        synchronized (MediaPartition.class) {
            generation = MediaPartition.generation();
            // An expired lease can precede the shell's main-thread expiry callback.
            suffix = MediaPartition.active() ? MediaPartition.suffix() : "_unbound_" + java.util.UUID.randomUUID();
        }
    }

    public boolean current() {
        return MediaPartition.active() && generation == MediaPartition.generation();
    }

    /** Process caches last only for this binding, even if the same owner later pairs again. */
    public String memoryKey(String key) {
        return current() ? generation + "|" + key : "blocked|" + suffix + "|" + key;
    }

    public SharedPreferences home(Context context) {
        return context.getSharedPreferences("dayside.home" + suffix, Context.MODE_PRIVATE);
    }

    public SharedPreferences browse(Context context) {
        return context.getSharedPreferences("dayside.browse" + suffix, Context.MODE_PRIVATE);
    }

    SharedPreferences resume(Context context) {
        return context.getSharedPreferences(DrivingRadioSettings.PLAYLIST_PREFS + suffix, Context.MODE_PRIVATE);
    }
}
