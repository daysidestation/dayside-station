package dev.daysidestation.dayside.cap.mediaservice.shell;

/**
 * The speed control's scale (phone 386, the owner: "1× should not be the bottom … go down to half speed, so 1× is
 * about in the middle, 2× higher, and up to 3×. Labels on the notches"). Stops from 0.5× to 3× on a log track: equal
 * steps along it are equal ratios, so 1× sits at about 39 %, with room on both sides. Pure.
 */
final class SpeedScale {
    private SpeedScale() { }

    /** The stops. */
    static final float[] STOPS = { 0.5f, 0.75f, 1f, 1.25f, 1.5f, 1.75f, 2f, 2.5f, 3f };
    static final float MIN = 0.5f, MAX = 3f;
    /** The stops with a label under the track; the rest are smaller dots. */
    static final float[] LABELLED = { 0.5f, 1f, 1.5f, 2f, 3f };

    /** Where {@code rate} sits along the track, 0..1: log(rate / 0.5) / log(6). */
    static float fraction(float rate) {
        float r = Math.max(MIN, Math.min(MAX, rate));
        return (float) (Math.log(r / MIN) / Math.log(MAX / MIN));
    }

    /** The rate at {@code fraction} along the track. */
    static float rateAt(float fraction) {
        float f = Math.max(0f, Math.min(1f, fraction));
        return (float) (MIN * Math.pow(MAX / MIN, f));
    }

    /** The stop nearest {@code rate} on the track (by ratio, not difference). */
    static int nearest(float rate) {
        float at = fraction(rate);
        int best = 0;
        for (int i = 1; i < STOPS.length; i++) if (Math.abs(fraction(STOPS[i]) - at) < Math.abs(fraction(STOPS[best]) - at)) best = i;
        return best;
    }

    /** Every stop's place along the track. */
    static float[] positions() {
        float[] out = new float[STOPS.length];
        for (int i = 0; i < out.length; i++) out[i] = fraction(STOPS[i]);
        return out;
    }

    /** The labels under the track: "0.5×", "1×", "1.5×", "2×", "3×"; null for an unlabelled stop. */
    static String[] labels() {
        String[] out = new String[STOPS.length];
        for (int i = 0; i < out.length; i++)
            for (float l : LABELLED) if (Math.abs(STOPS[i] - l) < 0.001f) out[i] = LongForm.speedLabel(STOPS[i]);
        return out;
    }

    /** The heavier tick: 1×, normal. */
    static int normal() { return nearest(1f); }
}
