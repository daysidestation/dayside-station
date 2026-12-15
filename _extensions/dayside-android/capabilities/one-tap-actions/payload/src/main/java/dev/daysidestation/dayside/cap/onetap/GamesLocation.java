package dev.daysidestation.dayside.cap.onetap;

import java.io.File;
import java.util.List;

/**
 * Where downloaded games live, by the games.location setting. Pure.
 *
 * internal (the default): the games folder as before (AndroidSurfaces.gameFilesDir).
 * sdcard: this app's own folder on the removable card (Android/data/<package>/files there),
 * which the app writes without a storage permission. RetroArch (targetSdk 28, storage
 * granted) reads that folder up to Android 10. From Android 11 no other app may read another
 * app's Android/data, on any volume, so sdcard falls back to internal there and says why.
 */
final class GamesLocation {
    static final String SETTING = "games.location";
    static final String INTERNAL = "internal";
    static final String SDCARD = "sdcard";

    static final class Choice {
        final File dir;
        /** Why sdcard was asked for and not used; null when the setting was honoured. */
        final String fallback;

        Choice(File dir, String fallback) { this.dir = dir; this.fallback = fallback; }
    }

    private GamesLocation() {}

    /** A settings validator: null when the value is one of the two. */
    static String problem(Object value) {
        return INTERNAL.equals(value) || SDCARD.equals(value) ? null : "must be internal or sdcard";
    }

    /**
     * @param internal  the folder used without a card (Download/Dayside or the app's own folder)
     * @param cardDirs  this app's files folders on removable volumes, in the system's order
     */
    static Choice resolve(String setting, int sdk, File internal, List<File> cardDirs) {
        if (!SDCARD.equals(setting)) return new Choice(internal, null);
        if (sdk >= 30) {
            return new Choice(internal, "games.location is sdcard, but from Android 11 RetroArch cannot read an app's folder on the card");
        }
        for (File dir : cardDirs) {
            if (dir != null) return new Choice(dir, null);
        }
        return new Choice(internal, "games.location is sdcard, but no SD card is mounted");
    }
}
