package dev.daysidestation.dayside.cap.mediaservice.shell;

import java.util.ArrayList;
import java.util.List;

/**
 * The quality control's scale (phone 387, the owner: the sheet said "Quality" twice and "Auto" twice, one setting
 * over two rows). One notched row: Auto first, then the item's own rungs low to high ("Auto · 480p · 720p · 1080p"),
 * every stop labelled under the track as the speed scale's are; one line of state under it. Audio only is a chip
 * beside it, not a stop. Pure.
 */
final class QualityScale {
    private QualityScale() { }

    /** "auto" and the item's fixed rungs, low to high; empty when it offers no fixed rung (no control). */
    static List<String> stops(List<String> offered) {
        List<String> rungs = HowSheet.qualityNotches(offered);
        List<String> out = new ArrayList<>();
        if (rungs.isEmpty()) return out;
        out.add(ContextQuality.AUTO);
        out.addAll(rungs);
        return out;
    }

    /** The labels under the stops: "Auto", "480p", "720p", "1080p". */
    static String[] labels(List<String> stops) {
        String[] out = new String[stops.size()];
        for (int i = 0; i < out.length; i++) out[i] = QualityRows.label(stops.get(i));
        return out;
    }

    /** The thumb's stop: Auto while Auto is on, else the fixed rung (the nearest the item has). */
    static int index(List<String> stops, HowSheet.Quality q) {
        if (stops.isEmpty() || q.auto) return 0;
        int i = HowSheet.nearestNotch(stops.subList(1, stops.size()), q.fixed);
        return i < 0 ? stops.size() - 1 : i + 1;
    }

    /** A stop picked: Auto, or that rung fixed. Nothing while audio only is on (the scale is dimmed). */
    static void pick(HowSheet.Quality q, List<String> stops, int i) {
        if (q.audioOnly || i < 0 || i >= stops.size()) return;
        if (i == 0) q.auto(true, null);
        else q.pick(stops.get(i));
    }

    /**
     * The one line of state, never a stop's own label again (phone 387: the line said "Auto" under "Auto"):
     * "Auto · playing 480p now" while the player says, else "Auto · up to 720p" (the item's top rung);
     * a fixed rung "Stays at this quality"; audio only "No picture, sound only".
     */
    static String state(HowSheet.Quality q, String live, List<String> stops) {
        if (q.audioOnly) return "No picture, sound only";
        if (!q.auto) return "Stays at this quality";
        if (HowSheet.lines(live) > 0) return "Auto · playing " + HowSheet.lines(live) + "p now";
        String top = stops == null || stops.size() < 2 ? "" : QualityRows.label(stops.get(stops.size() - 1));
        return top.isEmpty() ? "Picks the quality for the connection" : "Auto · up to " + top;
    }

    /** What TalkBack says for stop {@code i}. */
    static String spoken(List<String> stops, int i, HowSheet.Quality q, String live) {
        if (i == 0) return q.auto ? q.spoken(live) : "Quality, Auto";
        return "Quality, " + QualityRows.label(stops.get(i));
    }
}
