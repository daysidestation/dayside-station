package dev.daysidestation.dayside.cap.mediaservice.shell;

/**
 * The presentation resolver (the owner's MECE table): Now playing's one decision of what its stage is, from the art's
 * shape, whether a moving picture plays here, and the place (this phone or a screen). Every layout path asks it; none
 * picks a layout of its own (PresentationGuardTest). Pure.
 *
 * <ul>
 *   <li>LANDSCAPE (episode, clip, a moving picture here): a full-bleed box, the block under it, the description in
 *       the leftover.</li>
 *   <li>POSTER (film, show poster): a centred 2:3 box as tall as the deck allows, then a centred block of title,
 *       year · rating and the description. Never cropped to 16:9.</li>
 *   <li>COVER (music, podcast, spoken word): the audio stack.</li>
 *   <li>VERTICAL (portrait clip): a 9:16 box capped at the deck's height.</li>
 *   <li>SHELF (nothing playing): the history stacked from the top over the remote, the stage filling the rest.</li>
 * </ul>
 * No art: the kind's own shape with its glyph in the box.
 */
final class Presentation {
    enum Place { PHONE, SCREEN }

    enum Layout { LANDSCAPE, POSTER, COVER, VERTICAL, SHELF }

    final Layout layout;
    final MediaShape.Shape shape;
    final Place place;
    final boolean idle;
    /** No picture: the kind's glyph in the box for its shape. */
    final boolean glyph;

    private Presentation(Layout layout, MediaShape.Shape shape, Place place, boolean idle, boolean glyph) {
        this.layout = layout;
        this.shape = shape;
        this.place = place;
        this.idle = idle;
        this.glyph = glyph;
    }

    /**
     * The case. {@code art}: the picture's shape (a moving picture here: its own; else its art's, measured, or the
     * server's), NONE before any is known; {@code kind}: the item's own shape, for no art.
     */
    static Presentation of(MediaShape.Shape art, MediaShape.Shape kind, Place place, boolean idle) {
        MediaShape.Shape shape = art != MediaShape.Shape.NONE ? art : kind;
        boolean glyph = art == MediaShape.Shape.NONE;
        if (idle) return new Presentation(Layout.SHELF, shape, place, true, glyph);
        Layout l;
        switch (shape) {
            case LANDSCAPE: l = Layout.LANDSCAPE; break;
            case TALL: l = Layout.POSTER; break;
            case VERTICAL: l = Layout.VERTICAL; break;
            default: l = Layout.COVER;
        }
        return new Presentation(l, shape, place, false, glyph);
    }

    /** A layout's case as such (the table tests'). */
    static Presentation ofLayout(Layout l, Place place) {
        MediaShape.Shape s = l == Layout.LANDSCAPE ? MediaShape.Shape.LANDSCAPE : l == Layout.POSTER ? MediaShape.Shape.TALL
                : l == Layout.VERTICAL ? MediaShape.Shape.VERTICAL : l == Layout.COVER ? MediaShape.Shape.SQUARE : MediaShape.Shape.NONE;
        return new Presentation(l, s, place, l == Layout.SHELF, false);
    }

    /** Full bleed: the window's width, square corners. Landscape's alone. */
    boolean bleed() { return layout == Layout.LANDSCAPE; }

    /** The leftover under the block (the description's room): landscape's. */
    boolean leftoverUnder() { return layout == Layout.LANDSCAPE; }

    /** A fixed, centred stack sized from the deck's real height: poster, cover and vertical. */
    boolean stacked() { return layout == Layout.POSTER || layout == Layout.COVER || layout == Layout.VERTICAL; }

    /** Nothing playing: the stage fills what the remote leaves and scrolls; the deck wraps the remote. */
    boolean stageFills() { return layout == Layout.SHELF; }

    /** The box's height over its width; {@code pictureWh} (width over height, 0 unknown) only shapes landscape. */
    float boxRatio(float pictureWh) {
        switch (layout) {
            case LANDSCAPE: return MediaShape.boxRatio(MediaShape.Shape.LANDSCAPE, pictureWh);
            case POSTER: return 1.5f;
            case VERTICAL: return 16f / 9f;
            default: return 1f;
        }
    }

    /**
     * The box {width, height}, in any one unit. Landscape: the full width at its shape (a screen's no taller than its
     * art rail, cropped). Stacked: as tall as the player leaves under the deck and the gap under the header, no wider
     * than the width inside the margins; its shape kept.
     */
    int[] box(int width, int inset, int playerHeight, int deckHeight, int gapUnderHeader, float pictureWh) {
        return box(width, inset, playerHeight, deckHeight, gapUnderHeader, pictureWh, 1f);
    }

    /** As above in px: {@code density} scales a screen's art rail ({@link NowPlayingFrame#REMOTE_ART_MAX_DP}). */
    int[] box(int width, int inset, int playerHeight, int deckHeight, int gapUnderHeader, float pictureWh, float density) {
        float r = boxRatio(pictureWh);
        if (bleed()) {
            int h = Math.round(width * r);
            if (place == Place.SCREEN) h = Math.min(h, Math.round(NowPlayingFrame.REMOTE_ART_MAX_DP * density));
            return new int[] { width, Math.max(0, h) };
        }
        if (!stacked()) return new int[] { 0, 0 };
        int h = stackHeight(width, inset, playerHeight, deckHeight, gapUnderHeader, r);
        return new int[] { Math.round(h / r), h };
    }

    /** A stacked box's height: what the deck leaves, capped by the width inside the margins at the box's shape. */
    static int stackHeight(int width, int inset, int playerHeight, int deckHeight, int gapUnderHeader, float ratio) {
        int byWidth = Math.round((width - 2 * inset) * ratio);
        return Math.max(0, Math.min(byWidth, playerHeight - deckHeight - gapUnderHeader));
    }

    /** "layout=POSTER shape=TALL place=screen state=playing": np.frame's case. */
    String describe() {
        return "layout=" + layout + " shape=" + shape + " place=" + place.name().toLowerCase(java.util.Locale.ROOT)
                + " state=" + (idle ? "idle" : "playing");
    }

    // ── nothing playing: the history over the remote ──

    /** An idle view's history area: the rails at their natural heights, scrolled when they overflow. */
    static final class Idle {
        final boolean historyShown, scrolls, volumeInCluster;
        final int historyHeight, clipped;
        final int[] railHeights;

        Idle(boolean historyShown, boolean scrolls, int historyHeight, int clipped, int[] railHeights) {
            this.historyShown = historyShown;
            this.scrolls = scrolls;
            this.historyHeight = historyHeight;
            this.clipped = clipped;
            this.railHeights = railHeights;
            this.volumeInCluster = true;
        }
    }

    /**
     * The history fills the player's height over the remote cluster (its volume pill, the D-pad, Back and Home); each
     * rail its whole natural height, never cut to fit; the area scrolls when they overflow. No rails: nothing shows,
     * and the space is the remote's.
     */
    static Idle idle(int playerHeight, int clusterHeight, int[] rails) {
        int[] laid = rails.clone();
        if (laid.length == 0) return new Idle(false, false, 0, 0, laid);
        int area = Math.max(0, playerHeight - clusterHeight), sum = 0;
        for (int r : laid) sum += r;
        return new Idle(true, sum > area, area, 0, laid);
    }
}
