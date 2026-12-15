package dev.daysidestation.dayside.api;

/**
 * Implemented by the shell's native home Activity (native-home). Published as the shell
 * component {@link #COMPONENT} while the Activity exists.
 */
public interface HomeHost {
    String COMPONENT = "home-activity";

    /**
     * The disabled activity-alias that carries the HOME filter. On a build with native-home
     * it targets the native home Activity; the name is the one lockdown has always switched
     * (it keeps "lockdown" in its package for that reason), so one alias name holds on
     * every build.
     */
    String HOME_ALIAS = "dev.daysidestation.dayside.cap.lockdown.shell.KioskHome";

    /** The Activity's class, for an explicit start from the service context. */
    String ACTIVITY = "dev.daysidestation.dayside.cap.nativehome.shell.HomeActivity";

    /** The android.app.Activity. */
    Object activity();

    /**
     * Show this controller's screen, or the fallback screen with null. Safe from any
     * thread; the work happens on the main thread.
     */
    void attach(HomeController controller);

    /**
     * Detach {@code expected} if it is still the attached controller, and do nothing
     * otherwise. A payload that is stopping calls this, never attach(null): its stop() can
     * land after the next payload's controller has attached.
     */
    void detach(HomeController expected);

    boolean resumed();

    /**
     * startLockTask (true) or stopLockTask (false) on the home, on the main thread. Lock task
     * starts only where this package is on the owner's lock-task list. Returns at once.
     */
    void setLockTask(boolean on);

    /** Whether the device is in lock task now (ActivityManager.getLockTaskModeState). */
    boolean lockTaskActive();

    /**
     * Keep the screen on while the home is in front (true, the locked home), or let it sleep
     * on the system's timeout (false: open for an adult, so that sleep can lock it). Safe from
     * any thread.
     */
    void setKeepScreenOn(boolean on);
}
