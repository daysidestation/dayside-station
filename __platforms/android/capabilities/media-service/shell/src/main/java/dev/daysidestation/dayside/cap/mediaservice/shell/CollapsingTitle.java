package dev.daysidestation.dayside.cap.mediaservice.shell;

/**
 * The bar's title on a browse page (phone 387, the owner: "Ambient" showed twice, small in the bar and big beside
 * the cover). The standard collapsing title: while the page's big title is on screen the bar shows none; once the
 * big one has scrolled off (its bottom above the content's top), the bar's fades in, and out again on the way back.
 * A page with no big title keeps its bar title. Pure.
 */
final class CollapsingTitle {
    private CollapsingTitle() { }

    /** The fade, in ms. */
    static final long FADE_MS = 150;

    /**
     * Whether the bar shows the title: no big title on the page, or the big one has scrolled off.
     *
     * @param bigBottom  the big title's bottom on screen (px)
     * @param contentTop the top of the page's content under the bar, on screen (px)
     */
    static boolean barShows(boolean hasBig, int bigBottom, int contentTop) {
        return !hasBig || bigBottom <= contentTop;
    }
}
