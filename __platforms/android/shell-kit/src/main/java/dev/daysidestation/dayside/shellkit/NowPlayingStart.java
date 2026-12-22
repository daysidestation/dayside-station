package dev.daysidestation.dayside.shellkit;

import android.content.Context;
import android.content.Intent;

/**
 * The intent that has the media service play one item: its Now playing screen opened with the item starting,
 * on this phone or on a screen ({@code target}: "local" or a screen's id). Now playing starts the item itself
 * on its own controller, so no second screen sits over it (media-service's Starting extras, set by name: that
 * class is another capability's; media-service's StartingTest checks these keys against its constants).
 * The phone home's Play tab, the speaker widgets and the NFC tag admin screen all start playback this way.
 */
public final class NowPlayingStart {
    private NowPlayingStart() { }

    public static final String NOW_PLAYING = MiniPlayer.NOW_PLAYING;
    public static final String EXTRA_TARGET = "target";
    public static final String EXTRA_TARGET_NAME = "targetName";
    public static final String EXTRA_ID = "starting.id";
    public static final String EXTRA_TITLE = "starting.title";
    public static final String EXTRA_SUBTITLE = "starting.subtitle";
    public static final String EXTRA_ART = "starting.art";
    public static final String EXTRA_PLAY = "starting.play";
    public static final String EXTRA_SHUFFLE = "starting.shuffle";
    public static final String EXTRA_LONG = "starting.long";

    /**
     * @param mediaId  what plays ("c:plex:620681": a container plays whole, a book resumes)
     * @param target   {@link TargetPicker#LOCAL} (this phone) or a screen's id
     * @param longItem a book or a talk: Now playing keeps its chapter line's place from the first frame
     */
    public static Intent intent(Context context, String mediaId, String title, String subtitle, String art,
                                String target, String targetName, boolean shuffle, boolean longItem) {
        return new Intent().setClassName(context, NOW_PLAYING)
                .addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP)
                .putExtra(EXTRA_TARGET, target == null || target.isEmpty() ? TargetPicker.LOCAL : target)
                .putExtra(EXTRA_TARGET_NAME, targetName == null ? "" : targetName)
                .putExtra(EXTRA_ID, mediaId)
                .putExtra(EXTRA_TITLE, title == null ? "" : title.trim())
                .putExtra(EXTRA_SUBTITLE, subtitle == null ? "" : subtitle)
                .putExtra(EXTRA_ART, art == null ? "" : art)
                .putExtra(EXTRA_PLAY, true)
                .putExtra(EXTRA_SHUFFLE, shuffle)
                .putExtra(EXTRA_LONG, longItem);
    }

    /** Whether this build has a Now playing to open (a build without media-service has none). */
    public static boolean installed(Context context) {
        return context.getPackageManager().resolveActivity(new Intent().setClassName(context, NOW_PLAYING), 0) != null;
    }
}
