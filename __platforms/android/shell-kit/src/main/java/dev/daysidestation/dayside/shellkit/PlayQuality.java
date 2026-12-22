package dev.daysidestation.dayside.shellkit;

import java.util.Arrays;
import java.util.Collections;
import java.util.List;
import java.util.Locale;

/** The quality ids the play button names (the ladder's, with auto and audio); pure. ContextQuality (media-service) builds on it. */
public final class PlayQuality {
    private PlayQuality() { }

    public static final String AUTO = "auto";
    public static final String AUDIO = "audio";
    /** The ladder's ids (shared/contracts/media/playbackQuality.mjs QUALITY_IDS), with auto. */
    public static final List<String> IDS = Collections.unmodifiableList(Arrays.asList(
            AUTO, "2160", "1440", "1080", "720", "480", "360", "240", AUDIO));

    /** A quality id ("240p" is "240"), or null when it is not one. */
    public static String id(String value) {
        if (value == null) return null;
        String s = value.trim().toLowerCase(Locale.ROOT);
        if (s.endsWith("p")) s = s.substring(0, s.length() - 1);
        return IDS.contains(s) ? s : null;
    }

    /** "720p", "Audio only", "Auto". */
    public static String label(String id) {
        if (AUDIO.equals(id)) return "Audio only";
        if (AUTO.equals(id) || id == null || id.isEmpty()) return "Auto";
        return id + "p";
    }
}
