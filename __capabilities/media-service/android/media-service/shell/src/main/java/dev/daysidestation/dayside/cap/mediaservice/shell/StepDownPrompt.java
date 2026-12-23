package dev.daysidestation.dayside.cap.mediaservice.shell;

/**
 * The short message Now playing shows when an automatic step down happens (the frame of 2026-12-11):
 * "Auto switched to 480p" with the action "Keep 720p", for {@link #SHOW_MS}. After that the amber chip says it
 * and the quality sheet still offers Keep. Once per step: a step is the item and how many steps this play has
 * taken. A step older than {@link #SHOW_MS} (Now playing opened later) is not news. Pure; main thread.
 */
final class StepDownPrompt {
    static final long SHOW_MS = dev.daysidestation.dayside.shellkit.NoticeRules.SHOW_MS;

    static final class Shown {
        final String words, action;
        Shown(String words, String action) {
            this.words = words;
            this.action = action;
        }
    }

    private String shown = "";

    /**
     * @param steppedDown an automatic step down is in force and playing (ContextQuality.steppedDown)
     * @param steps       the steps this play has taken
     * @param agoMs       how long ago the last step was taken
     * @param to          the rung it stepped to ("480")
     * @param keep        what Keep goes back to ("720"; ContextQuality.keepLabelQuality)
     * @return what to show now, or null
     */
    Shown check(String mediaId, boolean steppedDown, int steps, long agoMs, String to, String keep) {
        if (!steppedDown || steps <= 0 || agoMs > SHOW_MS || to == null || to.isEmpty() || keep == null || keep.isEmpty()) return null;
        String key = mediaId + "#" + steps;
        if (key.equals(shown)) return null;
        shown = key;
        return new Shown("Auto switched to " + QualityRows.label(to), "Keep " + QualityRows.label(keep));
    }
}
