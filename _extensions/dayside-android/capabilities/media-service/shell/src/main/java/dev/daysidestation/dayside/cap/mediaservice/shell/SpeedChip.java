package dev.daysidestation.dayside.cap.mediaservice.shell;

/**
 * Now playing's speed chip (the frame of 2026-12-11). It always says the rate the target
 * ACTUALLY plays at ("2×"), in the bottom row's one quiet style, never tinted from the cover. When that
 * rate differs from the one that should apply, the chip turns amber and a line under the times says
 * so, with a retry that sends the wanted rate again:
 *
 * <ul>
 *   <li>the wanted rate is the one this phone asked the target for on this item, else the one home
 *       remembers for the course;</li>
 *   <li>while a change is on its way (its intent still open) the target has not had its say: no amber;</li>
 *   <li>a target that has not reported a rate shows a dash, and nothing is claimed about it.</li>
 * </ul>
 * Pure.
 */
final class SpeedChip {
    private static final float SAME = 0.01f;

    /** "2×", or a dash when the rate is not reported. */
    final String label;
    /** The actual rate differs from the wanted one: amber chip, the line, the retry. */
    final boolean warn;
    /** "Office Screen is playing at 1×. 2× is saved for this course."; "" when not warning. */
    final String line;
    /** "Retry 2×", or null when not warning. */
    final String retry;
    /** The rate a retry sends. */
    final float retryRate;
    /** What TalkBack reads for the chip. */
    final String description;

    private SpeedChip(String label, boolean warn, String line, String retry, float retryRate, String description) {
        this.label = label;
        this.warn = warn;
        this.line = line;
        this.retry = retry;
        this.retryRate = retryRate;
        this.description = description;
    }

    /** A screen's rate report as a session extra: "actual;asked;pending" (RemoteControlService.EXTRA_RATE). */
    static String encode(float actual, float asked, boolean pending) {
        return actual + ";" + asked + ";" + (pending ? 1 : 0);
    }

    /** {actual, asked, pending (1 or 0)}; {-1, -1, 0} for none or anything unreadable. */
    static float[] decode(String words) {
        float[] none = { -1f, -1f, 0f };
        if (words == null || words.isEmpty()) return none;
        String[] p = words.split(";");
        if (p.length != 3) return none;
        try {
            return new float[] { Float.parseFloat(p[0]), Float.parseFloat(p[1]), Float.parseFloat(p[2]) };
        } catch (NumberFormatException unreadable) {
            return none;
        }
    }

    /**
     * @param actual     the rate the target reports (this phone's player for this phone); 0 or less when unreported
     * @param asked      the rate this phone asked the target for on this item; 0 or less for none
     * @param remembered the rate home remembers for the item's course; 0 or less for none
     * @param pending    a speed change is still open (sent, not yet confirmed or refused)
     * @param target     the target's name
     */
    static SpeedChip of(float actual, float asked, float remembered, boolean pending, String target, dev.daysidestation.dayside.shellkit.Lexicon.Words words) {
        dev.daysidestation.dayside.shellkit.Lexicon.Words w = words == null ? dev.daysidestation.dayside.shellkit.Lexicon.of(dev.daysidestation.dayside.shellkit.Lexicon.Kind.UNKNOWN) : words;
        if (actual <= 0) return new SpeedChip("—", false, "", null, 0f, "Speed, " + target + " hasn’t reported it");
        String label = LongForm.speedLabel(actual);
        float wanted = asked > 0 ? asked : remembered;
        boolean warn = !pending && wanted > 0 && Math.abs(actual - wanted) >= SAME;
        if (!warn) return new SpeedChip(label, false, "", null, 0f, "Speed " + label);
        String want = LongForm.speedLabel(wanted);
        String line = target + " is playing at " + label + ". "
                + (asked > 0 ? "You asked for " + want + "." : want + " is saved for " + w.thisCollection() + ".");
        return new SpeedChip(label, true, line, "Retry " + want, wanted, "Speed " + label + ". " + line);
    }
}
