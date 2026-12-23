package dev.daysidestation.dayside.cap.mediaservice.shell;

/**
 * Now playing's quality chip, beside speed in the bottom row (the frame of 2026-12-11): "Auto", a fixed
 * rung ("480p"), "Audio only", or amber "480p ↓" after an automatic step down. A tap opens the quality sheet
 * (ContextQuality's rows). A target that does not report its quality (a screen today), or a video that
 * announced nothing to choose, has no chip at all ({@link #shown} false): the row's other controls share
 * its width, and there is no disabled ghost. Pure.
 */
final class QualityChip {
    final String label;
    final boolean enabled;
    /** The chip is in the row: only when it can be pressed (a ghost that does nothing is not drawn). */
    final boolean shown;
    /** An automatic step down is in force: amber. */
    final boolean warn;
    final String description;

    private QualityChip(String label, boolean enabled, boolean warn, String description) {
        this.label = label;
        this.enabled = enabled;
        this.shown = enabled;
        this.warn = warn;
        this.description = description;
    }

    /**
     * @param reported   the target reports its quality (this phone does; a screen does not)
     * @param choosable  the item announced rungs or audio only
     * @param decided    the quality in force: "auto", a rung ("480") or "audio"
     * @param delivered  what plays: a rung, "audio", or "" when not known yet
     * @param stepped    an automatic step down is in force
     */
    static QualityChip of(boolean reported, boolean choosable, String decided, String delivered, boolean stepped, String target) {
        if (!reported) return new QualityChip("Auto", false, false, "Quality, " + target + " doesn’t report it");
        String d = decided == null ? "" : decided, got = delivered == null ? "" : delivered;
        String label;
        boolean warn = false;
        if (ContextQuality.AUDIO.equals(d) || ContextQuality.AUDIO.equals(got)) label = "Audio only";
        else if (stepped && !got.isEmpty()) { label = got + "p ↓"; warn = true; }
        else if (d.isEmpty() || ContextQuality.AUTO.equals(d)) label = "Auto";
        else label = d + "p";
        String said = "Quality " + label.replace(" ↓", "") + (warn ? ", stepped down automatically" : "");
        return new QualityChip(label, choosable, warn, choosable ? said + ". Change quality" : said);
    }
}
