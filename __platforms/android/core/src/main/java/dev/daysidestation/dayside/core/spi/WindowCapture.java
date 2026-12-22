package dev.daysidestation.dayside.core.spi;

/**
 * The screen an operator would see, for GET /debug/screenshot on a device whose front window is
 * not the web kiosk: native-home provides it on the tablet, where the native home, a child's
 * space and the phone app's screens are what is in front. Safe from any thread.
 */
public interface WindowCapture {
    /** Another app is in front: a game (RetroArch) the native home started. */
    String GAME_IN_FRONT = "game_in_front";
    /** None of this app's screens is in front: the screen is off, or another app is open. */
    String NOT_IN_FRONT = "not_in_front";

    /** Null when one of this app's screens is in front and can be drawn; else a fixed word why not. */
    String notCapturable();

    /** This app's screen in front, as PNG. Throws when it cannot be drawn (it left the front meanwhile). */
    byte[] capturePng() throws Exception;
}
