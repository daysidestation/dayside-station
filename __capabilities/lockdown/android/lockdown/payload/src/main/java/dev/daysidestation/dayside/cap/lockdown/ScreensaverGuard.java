package dev.daysidestation.dayside.cap.lockdown;

import android.content.Context;
import android.provider.Settings;

import java.util.LinkedHashMap;
import java.util.Map;

/**
 * Keeps Android's screensaver off and this app's empty one chosen. Both are needed on a
 * Portal: it starts the chosen screensaver at every sleep whatever the switches say.
 */
final class ScreensaverGuard {
    /** The shell's empty screensaver. */
    static final String NAME = "dev.daysidestation.dayside.cap.lockdown.shell.NoScreensaver";

    /** Settings.Secure, or a map in a JVM test. A write needs WRITE_SECURE_SETTINGS. */
    interface Store {
        String get(String key);
        boolean put(String key, String value);
    }

    static Store secure(Context context) {
        return new Store() {
            @Override public String get(String key) { return Settings.Secure.getString(context.getContentResolver(), key); }
            @Override public boolean put(String key, String value) {
                return Settings.Secure.putString(context.getContentResolver(), key, value);
            }
        };
    }

    private final Store store;
    private final Map<String, String> wanted = new LinkedHashMap<>();

    ScreensaverGuard(Store store, String ownPackage) {
        this.store = store;
        // The empty one first: from here on nothing else can start.
        wanted.put("screensaver_components", ownPackage + "/" + NAME);
        wanted.put("screensaver_enabled", "0");
        wanted.put("screensaver_activate_on_sleep", "0");
        wanted.put("screensaver_activate_on_dock", "0");
    }

    /** Puts back what differs. Null when nothing had to change, otherwise what was done, for the log. */
    String enforce() {
        StringBuilder done = new StringBuilder();
        for (Map.Entry<String, String> w : wanted.entrySet()) {
            String result;
            try {
                String now = store.get(w.getKey());
                if (w.getValue().equals(now)) continue;
                result = " was " + now + (store.put(w.getKey(), w.getValue()) ? ", put back" : ", write refused");
            } catch (Throwable t) {
                result = " not set: " + t.getMessage();
            }
            if (done.length() > 0) done.append("; ");
            done.append(w.getKey()).append(result);
        }
        return done.length() == 0 ? null : done.toString();
    }
}
