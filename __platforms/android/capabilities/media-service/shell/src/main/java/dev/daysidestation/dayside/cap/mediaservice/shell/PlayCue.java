package dev.daysidestation.dayside.cap.mediaservice.shell;

/** The play/pause button's cue: a spinner ring while a play or pause gap is open (its words come from PlayerIntents.playPause). Pure. */
final class PlayCue {
    private PlayCue() { }

    /**
     * Whether the big button is between play and pause, where it shows the ring and neither glyph:
     * a play or pause gap a screen reports, a tapped item that has not landed, or this player
     * asked to play and still loading.
     */
    static boolean between(String line, boolean starting, boolean bufferingToPlay) {
        return spins(line) || starting || bufferingToPlay;
    }

    static boolean spins(String line) { return "Starting\u2026".equals(line) || "Pausing\u2026".equals(line); }
}
