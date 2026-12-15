package dev.daysidestation.dayside.cap.mediaservice.shell;

import dev.daysidestation.dayside.shellkit.Lexicon;

/**
 * A season's or an episode's row swiped sideways (phone 370): left drills down to the row's own page, right drills
 * up to the page's parent. A drag that starts on a row is the row's; the header and anywhere off the rows page to
 * the neighbours (BrowseActivity's page swipe). Pure.
 */
final class RowSwipe {
    private RowSwipe() { }

    enum Drill { NONE, DOWN, UP }

    enum Owner { NONE, ROW, PAGE }

    /** A drag is horizontal when it runs at least this many times its rise (about 32° from flat). */
    static final float FLAT = 1.6f;
    /** Past this share of the row's width, a release commits. */
    static final float COMMIT = 0.3f;

    /** The row takes the drag once it is past the slop and mostly sideways. */
    static boolean claims(float dx, float dy, int slop) {
        return Math.abs(dx) > slop && Math.abs(dx) >= FLAT * Math.abs(dy);
    }

    /** The release: past 30 % of the width, or a fling its way faster than {@code flingMin}; else it springs back. */
    static Drill decide(float dx, float width, float vx, float flingMin) {
        boolean far = Math.abs(dx) >= COMMIT * width;
        boolean flung = Math.abs(vx) >= flingMin && Math.signum(vx) == Math.signum(dx);
        if (dx == 0 || !(far || flung)) return Drill.NONE;
        return dx < 0 ? Drill.DOWN : Drill.UP;
    }

    /** The page a row drills down to: its season's or its episode's. */
    static String downKind(boolean seasonRow) { return seasonRow ? "season" : "episode"; }

    /** Where up goes: back (the parent opened this page, or none is known), else the parent's page by its route. */
    static final class Up {
        final boolean back;
        final String id, kind, title;

        private Up(boolean back, String id, String kind, String title) {
            this.back = back;
            this.id = id;
            this.kind = kind;
            this.title = title;
        }
    }

    /**
     * @param cameFrom the page that opened this one ("" when none: a Continue card, Now playing, a widget)
     * @param parentId this page's parent page ("" when not known)
     */
    static Up up(String pageKind, String cameFrom, String parentId, String parentKind, String parentTitle) {
        if (parentId == null || parentId.isEmpty()) return new Up(true, null, null, null);
        if (parentId.equals(cameFrom)) return new Up(true, parentId, parentKind, parentTitle);
        return new Up(false, parentId, parentKind, parentTitle == null ? "" : parentTitle);
    }

    /** "Open ›" dragging left, "‹ Up to course" dragging right. */
    static String hint(Drill d, Lexicon.Words parent) {
        if (d == Drill.DOWN) return "Open ›";
        if (d == Drill.UP) return "‹ " + upAction(parent);
        return "";
    }

    /** TalkBack's action and the hint's words: "Up to course". */
    static String upAction(Lexicon.Words parent) {
        String noun = parent == null || parent.collection.isEmpty() ? "" : parent.collection;
        return noun.isEmpty() ? "Up" : "Up to " + noun;
    }

    /** Who a drag belongs to: one on a list row is the row's; elsewhere the page's when it has neighbours. */
    static Owner owner(boolean onRow, boolean pageHasNeighbours) {
        if (onRow) return Owner.ROW;
        return pageHasNeighbours ? Owner.PAGE : Owner.NONE;
    }
}
