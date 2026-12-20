package dev.daysidestation.dayside.cap.nativehome;

/**
 * What native-home changes on the device to be its HOME: the disabled alias, and as device
 * owner the persistent preferred HOME. A port so the JVM tests can stand in for Android.
 */
interface HomePolicy {
    /** enabled, disabled, or unknown. */
    String aliasState();

    /** Null when the alias is now in that state, else why not. */
    String setAlias(boolean enabled);

    /** Make the alias the persistent preferred HOME. Device owner only. Null when done, else why not. */
    String preferHome();

    /** Remove every persistent preferred activity this app set. Null when done, else why not. */
    String clearPreferred();

    /** Open the system launcher with an independent way back to the home activity. */
    boolean launchSystemHome();
    default void dismissReturnNotification() { }
}
