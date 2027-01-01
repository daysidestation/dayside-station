package dev.daysidestation.dayside.cap.webviewhost;

import android.os.Handler;

/** A {@link PageHold} as it acts on the page's window: its flags at both ends, and the way back when something covers it. */
final class HeldWindow {
    interface Window {
        /** Covered by something else, with the screen on and nobody having closed it. */
        boolean away();
        /** A hold began or ended. Main thread. */
        void changed();
        void bringBack();
    }

    private final PageHold hold = new PageHold();
    private final Handler ui;
    private final java.util.function.Consumer<String> note;
    private final Window window;
    private final Runnable over, comeBack;

    HeldWindow(Handler ui, java.util.function.Consumer<String> note, Window window) {
        this.ui = ui;
        this.note = note;
        this.window = window;
        over = window::changed;
        comeBack = () -> {
            if (!on() || !window.away()) return;
            note.accept("held page brought back");
            window.bringBack();
        };
    }

    /** Any thread. */
    void set(int seconds) {
        hold.set(System.currentTimeMillis(), seconds);
        note.accept("page hold " + seconds + " s");
        ui.post(window::changed);
        ui.removeCallbacks(over);
        if (seconds > 0) ui.postDelayed(over, seconds * 1000L + 50);
    }

    void end() { hold.end(); }

    boolean on() { return hold.on(System.currentTimeMillis()); }

    int secondsLeft() { return hold.secondsLeft(System.currentTimeMillis()); }

    /** The page left the front. */
    void left() {
        if (!on()) return;
        ui.removeCallbacks(comeBack);
        ui.postDelayed(comeBack, PageHold.RETURN_MS);
    }
}
