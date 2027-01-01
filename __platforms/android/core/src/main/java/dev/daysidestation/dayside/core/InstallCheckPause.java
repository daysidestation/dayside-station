package dev.daysidestation.dayside.core;

import java.util.function.Consumer;

/**
 * Switches the system's app checker off for this app's own update, and back. On a Portal that checker
 * (`package_verifier_enable`) refuses every app its maker did not sign. Only for an update whose hash was checked, and
 * only where the device sets update.pauseChecker. What the setting was is kept before it is changed, so an app that is
 * replaced or stopped halfway puts it back at its next start. Pure: the Android side is {@link Device}.
 */
final class InstallCheckPause {
    interface Device {
        /** The setting as it is, or null when it was never set (the checker is on). */
        String read();
        /** Throws when this app may not change it. */
        void write(String value);
        /** What was kept, or null. `""` stands for a setting that was never set. */
        String kept();
        /** Kept on disk when this returns. Null forgets it. */
        void keep(String value);
    }

    private static final String OFF = "0";

    private final Device device;
    private final Consumer<String> note;

    InstallCheckPause(Device device, Consumer<String> note) {
        this.device = device;
        this.note = note;
    }

    /** Any thread. A device that refuses is left as it is: the update then fails as it did before. */
    synchronized void pause() {
        try {
            if (device.kept() != null) return;
            String was = device.read();
            if (OFF.equals(was)) return;
            device.keep(was == null ? "" : was);
            device.write(OFF);
            note.accept("app checker off for this update, was " + was);
        } catch (RuntimeException refused) {
            note.accept("app checker not changed: " + refused.getMessage());
            restore();
        }
    }

    /** Any thread, any number of times. What could not be put back stays kept, for the next call. */
    synchronized void restore() {
        try {
            String was = device.kept();
            if (was == null) return;
            String value = was.isEmpty() ? null : was;
            if (!java.util.Objects.equals(device.read(), value)) device.write(value);
            device.keep(null);
            note.accept("app checker as before: " + value);
        } catch (RuntimeException refused) {
            note.accept("app checker NOT put back: " + refused.getMessage());
        }
    }

    /** `on`, `off`, or `paused` during an update. */
    synchronized String state() {
        try { return device.kept() != null ? "paused" : OFF.equals(device.read()) ? "off" : "on"; }
        catch (RuntimeException unreadable) { return "unknown"; }
    }
}
