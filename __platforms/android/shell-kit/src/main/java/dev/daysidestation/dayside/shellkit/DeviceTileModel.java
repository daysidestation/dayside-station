package dev.daysidestation.dayside.shellkit;

/**
 * What a device tile shows (DeviceTile draws it). Pure. The one pattern for every list of devices with their
 * status: Move to…, "Show what's playing on", the Devices tab, Send to.
 *
 * <ul>
 * <li>Nothing to say (idle, ready): the icon and the name, no second line.</li>
 * <li>A status to say ("Off", "Status unavailable"): the icon, the name, the status.</li>
 * <li>Playing or paused: the item's thumbnail in the icon's box, the name, a hairline progress bar when the
 *     duration is known (none otherwise: never a made-up bar), and the title (" · paused" when paused).</li>
 * <li>Something that neither plays nor pauses (a document, a game): its picture and title, with a bar and its place
 *     ("104\u2013105") as they were last said, when it has a measure.</li>
 * <li>A document open: the same, with the page before the title ("Page 91 · August 2010").</li>
 * </ul>
 *
 * <p>Screens and speakers send the same fleet session shape (home's HubFleetBridge maps a hub lane into it):
 * {@code state}, {@code position} in seconds, {@code currentItem.duration}, {@code title}, {@code thumbnail}. The
 * snapshot carries no sample time, so the phone stamps when it received it, and the position moves on from there
 * only while the state is playing.</p>
 */
public final class DeviceTileModel {
    /** What is playing on the device, as one answer said it. */
    public static final class NowPlaying {
        public final String thumbnail, title;
        /** -1 when unknown. */
        public final long positionMs, durationMs;
        public final boolean playing;
        /** When the phone received the answer (any clock; {@link #fraction} is asked on the same one). */
        public final long receivedAtMs;
        /** The playback rate; 1 when unknown. */
        public final float rate;
        /** The page shown when the item is a document, which neither plays nor pauses; 0 for anything else. */
        public int page;

        public NowPlaying(String thumbnail, String title, long positionMs, long durationMs, boolean playing, long receivedAtMs, float rate) {
            this.thumbnail = thumbnail == null ? "" : thumbnail;
            this.title = title == null ? "" : title.trim();
            this.positionMs = positionMs;
            this.durationMs = durationMs;
            this.playing = playing;
            this.receivedAtMs = receivedAtMs;
            this.rate = rate > 0 && !Float.isNaN(rate) && !Float.isInfinite(rate) ? rate : 1f;
        }

        /** It neither plays nor pauses. */
        boolean still;
        /** How far it is, 0..1, and its place in few characters; -1 and "" with no measure. */
        float done = -1f;
        String place = "";

        /** Something that does not move on by itself: where it is, as last said. */
        public NowPlaying still(float done, String place) {
            still = true;
            this.done = done;
            this.place = place == null ? "" : place;
            return this;
        }

        public NowPlaying onPage(int page) {
            this.page = Math.max(0, page);
            return this;
        }
    }

    public final String name;
    /** The second line when nothing plays: "" for none. */
    public final String status;
    /** Null when nothing plays. */
    public final NowPlaying now;

    private DeviceTileModel(String name, String status, NowPlaying now) {
        this.name = name == null ? "" : name;
        this.status = status == null ? "" : status.trim();
        this.now = now;
    }

    /** Nothing to say: the icon and the name, vertically centred. */
    public static DeviceTileModel idle(String name) { return new DeviceTileModel(name, "", null); }

    /** A status to say ("Off"); "" is the same as {@link #idle}. */
    public static DeviceTileModel status(String name, String status) { return new DeviceTileModel(name, status, null); }

    public static DeviceTileModel playing(String name, NowPlaying now) { return new DeviceTileModel(name, "", now); }

    public boolean hasSecondLine() { return !secondLine().isEmpty(); }

    /** The title playing (" · paused" when paused; "Playing" or "Paused" with no title), else the status, else "". */
    public String secondLine() {
        if (now == null) return status;
        if (now.page > 0) return "Page " + now.page + (now.title.isEmpty() ? "" : " · " + now.title);
        if (now.still) return now.title;
        if (now.title.isEmpty()) return now.playing ? "Playing" : "Paused";
        return now.playing ? now.title : now.title + " · paused";
    }

    /** The thumbnail replaces the icon: only while something plays and it has one. */
    public boolean showsThumbnail() { return now != null && !now.thumbnail.isEmpty(); }

    /** A bar only with a real duration and position, or a measure of its own. */
    public boolean hasBar() { return timed() || now != null && now.done >= 0; }

    private boolean timed() { return now != null && !now.still && now.durationMs > 0 && now.positionMs >= 0; }

    /** Where playback is at {@code atMs}: moved on from the answer only while playing; -1 with no bar. */
    public long positionAt(long atMs) {
        if (!timed()) return -1;
        long p = now.positionMs;
        if (now.playing && atMs > now.receivedAtMs) p += Math.round((atMs - now.receivedAtMs) * (double) now.rate);
        return Math.max(0, Math.min(now.durationMs, p));
    }

    /** The played part of the bar at {@code atMs}, 0..1; -1 for no bar. */
    public float fraction(long atMs) {
        if (!hasBar()) return -1f;
        if (!timed()) return Math.min(1f, now.done);
        float f = positionAt(atMs) / (float) now.durationMs;
        return Math.max(0f, Math.min(1f, f));
    }

    /** The trailing time or place on the name's line ("12:04" elapsed, "104\u2013105"), "" with no bar. */
    public String trailing(long atMs) {
        return timed() ? clock(positionAt(atMs)) : hasBar() ? now.place : "";
    }

    /** "4:05", "1:02:09". */
    public static String clock(long ms) {
        long s = Math.max(0, ms) / 1000;
        long h = s / 3600, m = (s % 3600) / 60, sec = s % 60;
        return h > 0 ? String.format(java.util.Locale.ROOT, "%d:%02d:%02d", h, m, sec)
                : String.format(java.util.Locale.ROOT, "%d:%02d", m, sec);
    }

    /** What a reader hears: the name, then the second line. */
    public String spoken() {
        String line = secondLine();
        return line.isEmpty() ? name : name + ", " + line;
    }

    /**
     * The device's kind as its icon: the registry's type ({@code shield-tv}, {@code linux-pc}, {@code speaker}…)
     * and, for a speaker, its name (a headset). The one map of device kinds to icons.
     */
    public static Kind kind(String type, String name) {
        String t = type == null ? "" : type.toLowerCase(java.util.Locale.ROOT);
        String n = name == null ? "" : name.toLowerCase(java.util.Locale.ROOT);
        if (t.equals("phone")) return Kind.PHONE;
        if (t.equals("speaker") || t.equals("hub")) return n.matches(".*head(set|band|phone).*") ? Kind.HEADPHONES : Kind.SPEAKER;
        if (t.contains("tablet") || t.equals("display")) return Kind.TABLET;
        if (t.equals("browser") || t.equals("linux-pc") || t.equals("server")) return Kind.DESKTOP;
        return Kind.TV;
    }

    public enum Kind { TV, DESKTOP, TABLET, PHONE, SPEAKER, HEADPHONES }
}
