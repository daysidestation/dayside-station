package dev.daysidestation.dayside.shellkit;


import java.util.ArrayList;
import java.util.List;
import java.util.function.Function;

/**
 * The device pickers' order ("Show what's playing on" and "Move to…"), decided before the sheet draws, from the last
 * fleet snapshot each device left (ScreenMemory): the device in view first, then devices with content (playing, then
 * paused), then the inactive, each group in the configured order. The sheet draws once in this order; a fresher
 * answer while it is open changes a tile's contents, never its place (the owner's "dance" on open). Pure.
 */
public final class PickerOrder {
    private PickerOrder() { }

    /** What a device is doing, as far as its last snapshot says. */
    public enum Activity { PLAYING, PAUSED, IDLE, OFF }

    /** A snapshot's activity; none (never seen, or too old) is idle. */
    public static Activity of(ScreenSnapshot snap) {
        if (snap == null || snap.failed()) return Activity.IDLE;
        switch (snap.reach) {
            case OFF: case NOT_ON: return Activity.OFF;
            case PLAYING_OR_PAUSED: return "paused".equals(snap.state) ? Activity.PAUSED : Activity.PLAYING;
            default: return Activity.IDLE;
        }
    }

    /**
     * {@code items} in the pickers' order: {@code current} first, then playing, then paused, then idle and off, each
     * group in the order given (the configured order). Stable: equal items keep their order.
     */
    static <T> List<T> sort(List<T> items, Function<T, String> id, Function<T, Activity> activity, String current) {
        List<T> out = new ArrayList<>(items.size());
        for (T t : items) if (current != null && current.equals(id.apply(t))) out.add(t);
        for (Activity a : new Activity[] { Activity.PLAYING, Activity.PAUSED })
            for (T t : items) if (!out.contains(t) && activity.apply(t) == a) out.add(t);
        for (T t : items) if (!out.contains(t)) out.add(t);
        return out;
    }
}
