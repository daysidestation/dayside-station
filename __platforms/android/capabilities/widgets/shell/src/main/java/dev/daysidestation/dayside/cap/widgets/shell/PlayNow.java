package dev.daysidestation.dayside.cap.widgets.shell;

import dev.daysidestation.dayside.shellkit.DrivingRadioSettings;

import java.util.ArrayList;
import java.util.List;

/**
 * The Play tab's Play now (owner, 2026-12-16): today's Driving Radio pick (the day's rule, else the default) when it
 * is one of Your playlists, shown first among them. The rules are set under Setup; the button is on the page. Pure.
 */
final class PlayNow {
    private PlayNow() { }

    /** Today's pick among {@code mine}: the first of {@code today} that is starred; "" when none is. */
    static String pick(List<DrivingRadioSettings.Staple> mine, List<String> today) {
        if (mine == null || today == null) return "";
        for (String id : today) {
            for (DrivingRadioSettings.Staple s : mine) if (s.id.equals(id)) return id;
        }
        return "";
    }

    /** {@code mine} with the pick moved to the front, the rest in their order; unchanged when there is no pick. */
    static List<DrivingRadioSettings.Staple> first(List<DrivingRadioSettings.Staple> mine, String pick) {
        List<DrivingRadioSettings.Staple> out = new ArrayList<>(mine);
        if (pick == null || pick.isEmpty()) return out;
        for (int i = 0; i < out.size(); i++) {
            if (out.get(i).id.equals(pick)) { out.add(0, out.remove(i)); break; }
        }
        return out;
    }
}
