package dev.daysidestation.dayside.api;

/**
 * Implemented by the payload (native-home): the screens the native home Activity shows.
 * Every method is called on the main thread. When one throws, the Activity detaches the
 * controller and shows its own fallback screen, and tries the controller again later.
 * A crash on the main thread is a crash of the process, which the shell's payload
 * rollback and crash-loop guard count, so a bad screen is never permanent.
 */
public interface HomeController {
    /** Build the content and return it: an android.view.View. Called once per attach. */
    Object createView(HomeHost host);

    /** The Activity is going away or another controller is taking over. Must not throw. */
    void onDetached();

    void onResumed();

    void onPaused();

    default void onBack() { }
}
