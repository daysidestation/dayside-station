package dev.daylightstation.daylight.cap.webviewhost;

/**
 * POST /kiosk/foreground: bring the kiosk to the front, repairing the states that keep
 * it from there. Pure Java over {@link Ops}.
 *
 * Wake the display first (an Activity started under a dark display is never resumed,
 * and the keep-screen-on flag lives on the kiosk window, which may be gone). Then, when
 * no kiosk Activity is attached, start one and wait for it. Then recall it to the front
 * as before. Success is an attached kiosk that is in front, or attached behind a display
 * that could not be woken: that is as far as the device can go, and screenOn says so.
 */
final class KioskForeground {
    static final long WAKE_WAIT_MS = 2_000;
    static final long ATTACH_WAIT_MS = 8_000;
    static final long RECALL_WAIT_MS = 5_000;

    interface Ops {
        /** The display's state; null when this device cannot say. */
        Boolean screenOn();
        /** Turn the display on and wait; returns whether it is on. */
        boolean wake(long waitMs);
        /** A kiosk Activity hosts the page. */
        boolean attached();
        /** Start the kiosk Activity at the page it was on. False when it could not even be asked. */
        boolean relaunch();
        boolean waitAttached(long waitMs);
        /** The kiosk Activity is resumed. */
        boolean inForeground();
        /** Bring an attached kiosk to the front and wait; true when it is resumed. */
        boolean recall(long waitMs);
    }

    static final class Outcome {
        boolean ok, attached, inFront, relaunched;
        /** Null when unknown. */
        Boolean screenOn;
        /** no_kiosk_activity or not_in_foreground; null when ok. */
        String error;
    }

    private KioskForeground() { }

    static Outcome run(Ops ops) {
        Outcome o = new Outcome();
        Boolean on = ops.screenOn();
        if (Boolean.FALSE.equals(on)) on = ops.wake(WAKE_WAIT_MS);
        if (!ops.attached() && ops.relaunch()) {
            o.relaunched = true;
            ops.waitAttached(ATTACH_WAIT_MS);
        }
        o.attached = ops.attached();
        o.inFront = ops.inForeground();
        // Over a dark display a recall cannot resume anything; it would only wait.
        if (o.attached && !o.inFront && !Boolean.FALSE.equals(on)) o.inFront = ops.recall(RECALL_WAIT_MS);
        o.screenOn = on;
        o.ok = o.attached && (o.inFront || Boolean.FALSE.equals(on));
        if (!o.ok) o.error = o.attached ? "not_in_foreground" : "no_kiosk_activity";
        return o;
    }
}
