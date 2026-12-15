package dev.daysidestation.dayside.core.spi;

/**
 * The window a device keeps in front: what lock task is rooted in, and what a locked
 * device returns to. {@link KioskSurface} (webview-host, the kiosks) is one;
 * native-home's HomeActivity is the other (the tablet, where the kiosk window opens over
 * the home only for a cast). Safe from any thread.
 */
public interface FrontSurface {
    /** The window is resumed. */
    boolean inForeground();

    /** Start the window from the service context. May be refused in the background on API 29+. */
    boolean bringToFront();

    /** startLockTask / stopLockTask on the window. */
    void setLockTask(boolean on);
}
