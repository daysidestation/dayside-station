package dev.daysidestation.dayside.cap.mediaservice.shell;

/**
 * The quality badge (playback context plan 2, Task 18): says when a video plays below the best it announced, and
 * says nothing when it plays at its best. "240p"; "Audio only"; "480p ↓" after an automatic step down; "720p ·
 * cellular" when the network's ceiling holds it there. Pure.
 */
final class QualityBadge {
    private QualityBadge() { }

    /** The ladder's frame boxes, high to low (shared/contracts/media/playbackQuality.mjs QUALITY_RUNGS). */
    private static final String[] IDS = { "2160", "1440", "1080", "720", "480", "360", "240" };
    private static final int[] WIDTHS = { 3840, 2560, 1920, 1280, 854, 640, 426 };
    private static final int[] HEIGHTS = { 2160, 1440, 1080, 720, 480, 360, 240 };

    /** The smallest rung whose box holds the frame (8 px slack for codec padding); null for no frame. The twin of rungOfFrame. */
    static String rungOfFrame(int width, int height) {
        int longer = Math.max(width, height), shorter = Math.min(width, height);
        if (longer <= 0 || shorter <= 0) return null;
        for (int i = IDS.length - 1; i >= 0; i--) {
            if (longer <= WIDTHS[i] + 8 && shorter <= HEIGHTS[i] + 8) return IDS[i];
        }
        return IDS[0];
    }

    private static int height(String id) {
        try { return Integer.parseInt(id); } catch (NumberFormatException notARung) { return -1; }
    }

    /**
     * @param delivered what plays: a rung ("480"), "audio", or null/"" when it is not known yet
     * @param best      the best rung the item announced ("" when none)
     * @param stepped   an automatic step down is in force for this play
     * @param capped    the network's ceiling holds the item's quality
     */
    static String text(String delivered, String best, boolean stepped, boolean capped) {
        if (delivered == null || delivered.isEmpty()) return "";
        if (ContextQuality.AUDIO.equals(delivered)) return "Audio only";
        int d = height(delivered), b = height(best);
        if (d <= 0 || b <= 0 || d >= b) return "";
        if (stepped) return delivered + "p ↓";
        if (capped) return delivered + "p · cellular";
        return delivered + "p";
    }

    /** What plays: Audio only by its tag, else the decoded frame's rung, else the tag when it is a rung. */
    static String delivered(String tag, int width, int height) {
        String q = ContextQuality.qualityId(tag);
        if (ContextQuality.AUDIO.equals(q)) return ContextQuality.AUDIO;
        String frame = rungOfFrame(width, height);
        if (frame != null) return frame;
        return q == null || ContextQuality.AUTO.equals(q) ? "" : q;
    }

    /** A queue row's mark: the quality a video is set to when it is below the best it announced ("240p"), else "". */
    static String queueMark(String tag, java.util.List<String> options) {
        String q = ContextQuality.qualityId(tag);
        if (q == null || ContextQuality.AUTO.equals(q)) return "";
        return text(q, ContextQuality.Answer.bestOf(options == null ? java.util.Collections.<String>emptyList() : options), false, false);
    }
}
