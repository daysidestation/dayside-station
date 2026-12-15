package dev.daysidestation.dayside.cap.mediaservice.shell;

/**
 * Where Now playing's shuffle button sits and whether a tap works. Pure, so the rule is read in a test.
 *
 * <ul>
 *   <li>Music on any target: shuffle in its own slot of the icon row.</li>
 *   <li>A long item or a video on this phone or a speaker: no shuffle (speed takes its slot).</li>
 *   <li>A screen playing a video or a long item: shuffle beside speed, in lyrics' slot (a video has no
 *       lyrics), so a show's queue on the TV can be shuffled from the phone.</li>
 *   <li>On a screen the button is always there while something is loaded. With one item queued it is
 *       dimmed and a tap says there is nothing to shuffle (never a missing or a dead control).</li>
 *   <li>A target that refuses shuffle (a hub speaker's {@code config.locked}) keeps it dimmed, and a tap
 *       says why.</li>
 *   <li>An episode (an item with a show or series context: a course, a show) is watched in order: no
 *       shuffle at all, on this phone or a screen. A queue shuffled by mistake loses the course's order.</li>
 * </ul>
 */
final class ShuffleControl {
    enum Slot { SHUFFLE, BESIDE_SPEED, NONE }

    /** Why a shown button does not shuffle: NONE when it does (or nothing is loaded). */
    enum Why { NONE, ONE_ITEM, LOCKED }

    final Slot slot;
    final boolean works;
    final Why why;

    private ShuffleControl(Slot slot, boolean works, Why why) {
        this.slot = slot;
        this.works = works;
        this.why = why;
    }

    /**
     * @param episode   the item has a show or series context (ContextBlock.episode): it is never shuffled
     * @param screen    the target is a screen (a TV), not this phone or a speaker
     * @param jumps     the item seeks and has speed (a video, a book, a talk: MediaKind.controls)
     * @param hasItem   something is loaded
     * @param items     the queue's length as the target reports it
     * @param locked    the target refuses shuffle (config.locked)
     * @param available the player offers the shuffle command
     */
    static ShuffleControl of(boolean episode, boolean screen, boolean jumps, boolean hasItem, int items, boolean locked, boolean available) {
        Slot slot = episode ? Slot.NONE : !jumps ? Slot.SHUFFLE : screen ? Slot.BESIDE_SPEED : Slot.NONE;
        if (slot == Slot.NONE || !hasItem) return new ShuffleControl(slot, false, Why.NONE);
        if (locked) return new ShuffleControl(slot, false, Why.LOCKED);
        if (screen && items <= 1) return new ShuffleControl(slot, false, Why.ONE_ITEM);
        return new ShuffleControl(slot, available, Why.NONE);
    }

    /** The button's words for TalkBack. */
    String description(boolean on, String targetName) {
        switch (why) {
            case LOCKED: return "Shuffle, not available on " + targetName;
            case ONE_ITEM: return "Shuffle, not available: one item on " + targetName;
            default: return on ? "Shuffle, on" : "Shuffle, off";
        }
    }

    /** What a tap on a dimmed button says on the status line; "" when a tap shuffles. */
    String refusal(String targetName) {
        switch (why) {
            case LOCKED: return "Shuffle can’t change on " + targetName + " while it plays. Start the playlist again with Shuffle.";
            case ONE_ITEM: return "Only one item is playing on " + targetName + ": nothing to shuffle. Start a season or show with Shuffle.";
            default: return "";
        }
    }
}
