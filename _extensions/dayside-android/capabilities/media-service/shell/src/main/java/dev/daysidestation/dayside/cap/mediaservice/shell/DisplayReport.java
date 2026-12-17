package dev.daysidestation.dayside.cap.mediaservice.shell;

/**
 * A screen's picture as it reports it (snapshot {@code config.fit} and {@code config.fullscreen}), carried from the
 * remote service to Now playing as one session extra: "zoom,1". The fit is "" when the screen does not say; the
 * fullscreen is 1 on, 0 off, -1 not said.
 */
final class DisplayReport {
    final String fit;
    final int fullscreen;

    private DisplayReport(String fit, int fullscreen) {
        this.fit = fit;
        this.fullscreen = fullscreen;
    }

    static String encode(String fit, int fullscreen) {
        return (fit == null ? "" : fit) + "," + fullscreen;
    }

    static DisplayReport decode(String words) {
        String w = words == null ? "" : words;
        int comma = w.indexOf(',');
        String fit = comma < 0 ? "" : w.substring(0, comma);
        int full = -1;
        if (comma >= 0) {
            String f = w.substring(comma + 1);
            full = f.equals("1") ? 1 : f.equals("0") ? 0 : -1;
        }
        boolean known = fit.equals("fit") || fit.equals("zoom") || fit.equals("fill");
        return new DisplayReport(known ? fit : "", full);
    }
}
