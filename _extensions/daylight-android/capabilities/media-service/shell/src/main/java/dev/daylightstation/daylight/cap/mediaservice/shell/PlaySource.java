package dev.daylightstation.daylight.cap.mediaservice.shell;

/**
 * Who asked this phone's player to play (phone 391: Godzilla started 17 s after the queue was restored,
 * paused, with no tap; the video retry after home repaired the file played it). Each place that plays
 * marks itself just before; the player's listener takes the mark as it turns to playing and logs
 * {@code player.play {from, pkg, reason}}. A play nobody marked is "unknown", so a new path shows up in
 * the log rather than passing as someone else's. Main thread.
 */
final class PlaySource {
    private PlaySource() { }

    static final String UI = "ui", NOTIFICATION = "notification", MEDIA_BUTTON = "media-button", REMOTE = "remote",
            RESTORE = "restore", RECOVERY = "recovery", SHORTCUT = "shortcut", WIDGET = "widget", CAR = "car",
            UNKNOWN = "unknown";

    private static String from = UNKNOWN, pkg = "";

    static void mark(String source, String packageName) { from = source; pkg = packageName == null ? "" : packageName; }

    static void mark(String source) { mark(source, ""); }

    /** The mark for this play, then cleared: {from, pkg}. */
    static String[] take() {
        String[] out = { from, pkg };
        from = UNKNOWN;
        pkg = "";
        return out;
    }

    /**
     * A session controller's play by its package: this app's own screens are "ui"; the system UI (the
     * notification and the lock screen's player) "notification"; Bluetooth and the media-button route
     * "media-button"; a car's "car"; anything else names its package.
     */
    static String ofController(String packageName, String ownPackage, boolean car) {
        if (car) return CAR;
        if (packageName == null || packageName.isEmpty()) return UNKNOWN;
        if (packageName.equals(ownPackage)) return UI;
        if (packageName.equals("com.android.systemui")) return NOTIFICATION;
        if (packageName.equals("com.android.bluetooth") || packageName.equals("android.media.session.MediaController")
                || packageName.equals("android")) return MEDIA_BUTTON;
        return "other";
    }

    /**
     * A video retry after an error (DaylightMediaService.retryVideoNow) prepares the item again and leaves
     * play-when-ready as it was: a paused item (a restored queue) stays paused; a playing one plays on.
     */
    static boolean retryPlays(boolean wasPlayWhenReady) { return wasPlayWhenReady; }
}
