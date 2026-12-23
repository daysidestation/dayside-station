package dev.daysidestation.dayside.cap.mediaservice.shell;

import dev.daysidestation.dayside.shellkit.PlayWords;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;

import dev.daysidestation.dayside.shellkit.Lexicon;

/**
 * The playback options sheet's rules (phone 370, "poor use of space"): one order row, a notched speed slider, a
 * quality row (an Auto switch over a notched slider of fixed resolutions) and an Audio only switch. Pure; BrowseActivity
 * builds the views.
 */
final class HowSheet {
    private HowSheet() { }

    /** Section heights in dp: title, order, speed, quality (Auto switch row + slider row), audio only. */
    /** Phone 387 tightened the sheet: a 40 dp title, 8 dp between sections; a section's label 20 dp over its scale. */
    static final int TITLE_DP = 40, ROW_DP = 48, GAP_DP = 8, LABEL_DP = 20, STATE_DP = 18, CHIPS_DP = 48;

    /** The speed notches: SpeedSteps' presets. A rate between them sits at the nearest and says its own value. */
    static final float[] SPEEDS = SpeedSteps.PRESETS;

    // ---- order

    static final class Order {
        final boolean toggle;
        final String label, value, reason;

        Order(boolean toggle, String label, String value, String reason) {
            this.toggle = toggle;
            this.label = label;
            this.value = value;
            this.reason = reason;
        }
    }

    /** A shuffleable collection gets a Shuffle switch; one that plays in order says so in one row, with the lexicon's reason.
     * Null for neither: home has not said what the page is, so nothing is known of its order. */
    static Order order(boolean canShuffle, Lexicon.Words words) {
        if (canShuffle) return new Order(true, "Shuffle", "", "");
        if (words == null || !words.said()) return null;
        String note = words.inOrderNote();
        return new Order(false, "Order", "In order", note.isEmpty() ? "Plays in order" : note);
    }

    // ---- speed

    static int speedNotch(float rate) {
        // By ratio on the log track (SpeedScale), not by difference.
        return SpeedScale.nearest(rate);
    }

    static String speedValue(float rate) { return LongForm.speedLabel(rate); }

    static String speedSpoken(float rate) {
        String at = PlayWords.spokenSpeed(rate);
        return at.isEmpty() ? "Speed, normal" : "Speed, " + at.substring("at ".length());
    }

    /** Not 1×: the value carries the play button's non-default marker (ItemPage.speedNote is non-empty). */
    static boolean speedMarked(float rate) { return !PlayWords.speedNote(rate).isEmpty(); }

    // ---- quality

    /** The fixed resolutions the item offers, lowest at the left to highest at the right. Never Auto or Audio only. */
    static List<String> qualityNotches(List<String> offered) {
        List<String> out = new ArrayList<>();
        List<String> ids = new ArrayList<>(ContextQuality.IDS);
        java.util.Collections.reverse(ids);
        for (String id : ids) {
            if (ContextQuality.AUTO.equals(id) || ContextQuality.AUDIO.equals(id)) continue;
            if (offered != null && offered.contains(id)) out.add(id);
        }
        return out;
    }

    static boolean offersAudio(List<String> offered) { return offered != null && offered.contains(ContextQuality.AUDIO); }

    /** The notch nearest the resolution {@code id} (by its line count); -1 when either is unknown. */
    static int nearestNotch(List<String> notches, String id) {
        int want = lines(id);
        if (want <= 0 || notches.isEmpty()) return -1;
        int best = 0;
        for (int i = 1; i < notches.size(); i++) {
            if (Math.abs(lines(notches.get(i)) - want) < Math.abs(lines(notches.get(best)) - want)) best = i;
        }
        return best;
    }

    static int lines(String id) {
        if (id == null) return -1;
        String s = id.endsWith("p") ? id.substring(0, id.length() - 1) : id;
        try { return Integer.parseInt(s); } catch (NumberFormatException e) { return -1; }
    }

    /**
     * The quality as the sheet holds it: {audioOnly, auto, fixed}. Stored as before: "audio" is audioOnly, "auto" is
     * auto, "720" is a fixed 720. Audio only keeps the Auto switch and the fixed resolution under it.
     */
    static final class Quality {
        boolean audioOnly, auto;
        String fixed;

        private Quality(boolean audioOnly, boolean auto, String fixed) {
            this.audioOnly = audioOnly;
            this.auto = auto;
            this.fixed = fixed;
        }

        static Quality from(String stored) {
            String id = ContextQuality.qualityId(stored);
            if (ContextQuality.AUDIO.equals(id)) return new Quality(true, true, null);
            if (id == null || ContextQuality.AUTO.equals(id)) return new Quality(false, true, null);
            return new Quality(false, false, id);
        }

        String stored() {
            if (audioOnly) return ContextQuality.AUDIO;
            if (auto || fixed == null) return ContextQuality.AUTO;
            return fixed;
        }

        boolean autoEnabled() { return !audioOnly; }
        boolean sliderEnabled() { return !audioOnly && !auto; }

        Quality audio(boolean on) { audioOnly = on; return this; }

        /** Auto on or off; off starts at what Auto plays ({@code live}) so nothing jumps. */
        Quality auto(boolean on, String live) { return auto(on, live, null); }

        /** As {@link #auto(boolean, String)}; with nothing live, off takes the top of {@code notches}. */
        Quality auto(boolean on, String live, List<String> notches) {
            if (audioOnly) return this;
            auto = on;
            if (!on) {
                String at = lines(live) > 0 ? ContextQuality.qualityId(live) : null;
                if (notches != null && !notches.isEmpty()) {
                    int i = nearestNotch(notches, at);
                    at = notches.get(i < 0 ? notches.size() - 1 : i);
                }
                if (at != null) fixed = at;
            }
            return this;
        }

        /** A notch picked: Auto goes off and the notch is the fixed choice. Nothing while audio only is on. */
        Quality pick(String id) {
            if (audioOnly) return this;
            auto = false;
            fixed = id;
            return this;
        }

        /** The thumb: what Auto plays while Auto is on (the top notch when unknown), else the fixed choice. */
        int thumb(List<String> notches, String live) {
            int i = nearestNotch(notches, auto ? live : fixed);
            return i < 0 ? notches.size() - 1 : i;
        }

        /** "Auto · 720", "Auto", "720p". */
        String value(String live) {
            if (auto) return lines(live) > 0 ? "Auto · " + lines(live) : "Auto";
            return QualityRows.label(fixed);
        }

        String spoken(String live) {
            if (auto) return lines(live) > 0 ? "Quality, Auto, " + lines(live) + "p" : "Quality, Auto";
            return "Quality, " + QualityRows.label(fixed);
        }
    }

    // ---- size

    /**
     * Each section's height, as sheet.frame logs them (phone 387): the title; Speed over its scale; Quality over its
     * scale and its state line (when the item has rungs); the chips (Shuffle or the order's note, Audio only).
     */
    static List<Integer> sectionsDp(boolean quality, boolean audio) {
        List<Integer> out = new ArrayList<>(Arrays.asList(TITLE_DP, LABEL_DP + dev.daysidestation.dayside.shellkit.NotchSlider.SCALE_DP));
        if (quality) out.add(LABEL_DP + dev.daysidestation.dayside.shellkit.NotchSlider.SCALE_LOW_DP + STATE_DP);
        out.add(CHIPS_DP);
        return out;
    }

    /** The sheet's content height: its sections and a 12 dp gap between each. */
    static int contentDp(boolean quality, boolean audio) {
        List<Integer> s = sectionsDp(quality, audio);
        int sum = 0;
        for (int h : s) sum += h;
        return sum + (s.size() - 1) * GAP_DP;
    }
}
