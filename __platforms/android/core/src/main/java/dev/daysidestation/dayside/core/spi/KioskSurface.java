package dev.daysidestation.dayside.core.spi;

import android.content.Intent;

/**
 * Provided by `webview-host`: the kiosk window and its page. Safe from any thread unless
 * stated. The front-window part (foreground, bring to front, lock task) is
 * {@link FrontSurface}, which the native home provides too.
 */
public interface KioskSurface extends FrontSurface {
    /** An Activity is hosting the page. */
    boolean attached();


    String currentUrl();

    /** The intent that brings the kiosk Activity to the front. */
    Intent kioskIntent();


    /**
     * The caller is about to press Home itself (lockdown's recall, through the
     * accessibility service) to bring the kiosk back. The HOME intent that follows is
     * not a person's press, so webview.homeButton does not act on it.
     */
    default void syntheticHomeAhead() { }

    /**
     * The Home announced by {@link #syntheticHomeAhead()} was not sent (the accessibility
     * press failed). The next HOME intent is a person's again.
     */
    default void syntheticHomeCancelled() { }

    /**
     * A person pressed Home and lockdown's accessibility filter kept the key from Android
     * (so no HOME intent follows). Do what a Home press delivered as a HOME intent does:
     * webview.homeButton, with the same debounce. Main thread.
     */
    default void homeKeyPressed() { }

    /** Start another activity, from the kiosk Activity when it is resumed. */
    boolean startActivity(Intent intent);

    /** Raw evaluateJavascript result (a JSON value as text). Throws TimeoutException. */
    String evaluate(String js, long timeoutMs) throws Exception;

    /** PNG of the WebView's own drawing. */
    byte[] capturePng() throws Exception;

    void setKeepScreenOn(boolean on);

    /** The page is being held up (POST /kiosk/hold), so nothing but a person turns the screen off. */
    default boolean held() { return false; }

    void setImmersive(boolean on);

}
