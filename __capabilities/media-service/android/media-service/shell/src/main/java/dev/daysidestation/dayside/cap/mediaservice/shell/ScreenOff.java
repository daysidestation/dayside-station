package dev.daysidestation.dayside.cap.mediaservice.shell;

import dev.daysidestation.dayside.shellkit.ShowContext;

/**
 * A screen that reports it is off (after "Turn off Office Screen", or otherwise), Now playing's off state:
 * the context block stays, and in place of the transport two actions, <b>Resume on this phone</b> (the item
 * here, at the screen's last reported place; its speed is the course's remembered one, never the screen's,
 * so a screen that declined 2x cannot save 1x over it) and <b>Choose device</b> (the target picker). Only when
 * what was last on that screen is known ({@link Place}, kept while it played); otherwise the start panel's
 * off rows stand. Pure.
 */
final class ScreenOff {
    static final String RESUME = "Resume on this phone";
    static final String CHOOSE = "Choose device";

    private ScreenOff() { }

    /** What a screen last reported playing: kept while it plays, read when it is off. */
    static final class Place {
        final String target, contentId, title, art, textKind;
        final boolean video, longForm;
        /** -1 when the screen never said: the item resumes at its saved place. */
        final long positionMs;

        Place(String target, String contentId, String title, String art, boolean video, boolean longForm, String textKind,
              long positionMs) {
            this.target = target == null ? "" : target;
            this.contentId = contentId == null ? "" : contentId;
            this.title = title == null ? "" : title;
            this.art = art == null ? "" : art;
            this.video = video;
            this.longForm = longForm;
            this.textKind = textKind == null ? "" : textKind;
            this.positionMs = Math.max(-1, positionMs);
        }

        /** The play request for this phone: the item's own (a text item under its canonical leaf, as the hand-back). */
        String playId() {
            String hand = TextStage.Rules.handBackId(contentId, textKind);
            return hand != null ? hand : "p:" + contentId;
        }
    }

    /**
     * Whether Resume on this phone asks for the item as video: the screen said it was one, or it names its show (a
     * course at Audio only may report no video format). Asked otherwise, home's audio-only profile answers an episode
     * as its mp3 rendition, which plays with music's face and no way back to the picture (phone 361).
     */
    static boolean resumesAsVideo(Place place, ShowContext context) {
        if (place == null) return false;
        return place.video || (place.textKind.isEmpty() && context != null && context.hasShow());
    }

    static boolean off(String reach) { return "OFF".equals(reach) || "NOT_ON".equals(reach); }

    /** The two actions show: a screen target that reports off, and what was last on that screen is known. */
    static boolean showsActions(boolean remote, String reach, Place last, String target) {
        return remote && off(reach) && last != null && !last.contentId.isEmpty() && last.target.equals(target);
    }

    /** The status line in that state. */
    static String line(String screen) { return screen + " is off"; }
}
