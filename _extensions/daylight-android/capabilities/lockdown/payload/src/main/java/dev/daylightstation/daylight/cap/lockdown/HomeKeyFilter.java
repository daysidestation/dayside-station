package dev.daylightstation.daylight.cap.lockdown;

import android.view.KeyEvent;

import dev.daylightstation.daylight.core.AccessibilityHub;

import java.util.function.BooleanSupplier;

/**
 * Keeps the Home key from Android while the locked kiosk is in front, and does what the
 * kiosk's own Home press does instead.
 *
 * Android acts on Home before the kiosk hears of it: on the Shield the window policy has
 * Home double-tap set to Recents, so two quick presses showed the system's Recents before
 * the HOME intent brought the kiosk back. An accessibility key filter sees the key before
 * the policy does, and a key it consumes never reaches the policy.
 *
 * One press is decided on its first ACTION_DOWN: its repeats (a held key, a long press)
 * and its ACTION_UP follow that decision, so Android never gets half a press. The press
 * acts once, on its ACTION_UP. A key event that is not Home always passes.
 *
 * Runs on the accessibility service's main thread. {@code applies} must answer from
 * memory, and {@code onPress} must not wait on anything: the caller posts the work.
 */
final class HomeKeyFilter implements AccessibilityHub.KeyFilter {
    private final BooleanSupplier applies;
    private final Runnable onPress;
    /** The press in progress is being kept from Android. */
    private boolean consuming;
    /** Written on the main thread only; read by GET /lockdown. */
    private volatile int consumed;

    HomeKeyFilter(BooleanSupplier applies, Runnable onPress) {
        this.applies = applies;
        this.onPress = onPress;
    }

    @Override public boolean onKeyEvent(KeyEvent event) {
        int action = event.getAction();
        if (action != KeyEvent.ACTION_DOWN && action != KeyEvent.ACTION_UP) return false;
        return onKey(event.getKeyCode(), action == KeyEvent.ACTION_DOWN, event.getRepeatCount());
    }

    /** The filter itself, on plain values: a KeyEvent cannot be built in a JVM test. True consumes. */
    boolean onKey(int code, boolean down, int repeatCount) {
        if (code != KeyEvent.KEYCODE_HOME) return false;
        if (down) {
            // A repeat with no first press seen (the filter was added mid-press) passes, as the press did.
            if (repeatCount == 0) consuming = applies.getAsBoolean();
            return consuming;
        }
        boolean wasConsuming = consuming;
        consuming = false;
        if (wasConsuming) {
            consumed++;
            onPress.run();
        }
        return wasConsuming;
    }

    /** Presses kept from Android since the filter was made. */
    int consumed() { return consumed; }
}
