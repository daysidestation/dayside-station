package dev.daysidestation.dayside.cap.webviewhost;

import dev.daysidestation.dayside.core.backend.DeviceLost;
import java.util.function.Consumer;
import java.util.function.LongSupplier;

/**
 * What this app does while the household has it marked lost: nobody is signed in, one plain
 * page covers every window, and nothing shown before stays readable. Home is asked whether
 * the device was found at each start, and whenever somebody opens the app. Pure Java.
 */
final class LostDevice {
    /** Opening the app asks home at most this often. */
    static final long ASK_EVERY_MS = 30_000;

    interface App {
        /** Signs out and clears what is on screen. Each may be repeated. */
        void signOut();
        void cover(boolean lost);
        /** Opens the page again after the device was found. */
        void resume();
        /** Asks home, on a thread of its own, and calls DeviceLost.found() when it is. */
        void ask();
    }

    private final App app;
    private final LongSupplier clock;
    private final Consumer<Boolean> onChange = this::changed;
    private long askedAt = Long.MIN_VALUE;

    LostDevice(App app, LongSupplier clock) { this.app = app; this.clock = clock; }

    void start() {
        DeviceLost.watch(onChange);
        if (!DeviceLost.lost()) return;
        changed(true);
        opened();
    }

    void stop() { DeviceLost.unwatch(onChange); }

    /** One of the app's windows came on screen. */
    synchronized void opened() {
        long now = clock.getAsLong();
        if (!DeviceLost.lost() || (askedAt != Long.MIN_VALUE && now - askedAt < ASK_EVERY_MS)) return;
        askedAt = now;
        app.ask();
    }

    private void changed(boolean lost) {
        app.cover(lost);
        if (lost) app.signOut();
        else app.resume();
    }
}
