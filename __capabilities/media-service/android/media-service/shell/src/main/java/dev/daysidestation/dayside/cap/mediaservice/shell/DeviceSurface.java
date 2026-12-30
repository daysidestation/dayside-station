package dev.daysidestation.dayside.cap.mediaservice.shell;

import dev.daysidestation.dayside.shellkit.TargetPicker;
import dev.daysidestation.dayside.shellkit.ScreenSnapshot;

import java.util.Arrays;
import java.util.Collections;
import java.util.List;

/**
 * Now playing as the device surface (ops spec 2026-12-07, phone device surface): one target at a
 * time, named in the header with what it is doing, a Switch chip, and under the deck the
 * device's own controls. The rules are here, apart from the views, so they can be tested.
 *
 * <p>Under the names and the status line: the control zone (the player face, or for a screen
 * the D-pad face in the same box). A screen's D-pad toggle is in the header, in search's place;
 * Vol − / Vol + sit under the context block while the pad is up (NowPlayingFrame). Power is ⋮'s.
 */
final class DeviceSurface {
    private DeviceSurface() { }

    /** What the target is: this phone, a screen (takes D-pad input), or a speaker (no input). */
    enum Kind { PHONE, SCREEN, SPEAKER }

    /**
     * The target's kind. {@code padOffered} is NowPlayingActivity.padOffered (a remote target that does not
     * lock "input"); {@code speaker} is NowPlayingActivity.speakerTarget (its registry type, or its id prefix).
     */
    static Kind kind(boolean remote, boolean padOffered, boolean speaker) {
        if (!remote) return Kind.PHONE;
        return padOffered && !speaker ? Kind.SCREEN : Kind.SPEAKER;
    }

    /**
     * Where a target's Vol + / Vol − go: nowhere, home's hardware step (a screen), its session (a speaker), or the
     * screen's sound-mix Master (a screen whose mix says {@code phoneVolume: master}; audio-mix §5h).
     */
    enum VolumePath { NONE, HOME_STEP, SESSION, MIX_MASTER }

    /**
     * The device's own controls. {@code pad}: the control zone has a D-pad face and the switch is drawn
     * under the rail; {@code power}: the rail's power button (home toggles it); {@code volume}: the rail's
     * Vol − / Vol +, sent by {@code volumePath}; {@code volumeKeys}: the hardware volume keys set the target's
     * volume (nothing drawn for them). {@code rail}: the rail is drawn at all.
     */
    static final class Controls {
        final boolean pad, power, volume, volumeKeys, rail;
        final VolumePath volumePath;
        /** The keys of the reading face, drawn while a document is open on the screen ({@link #face}). */
        final ReadingKeys reading;
        Controls(boolean pad, boolean power, VolumePath volumePath, boolean volumeKeys, ReadingKeys reading) {
            this.reading = reading;
            this.pad = pad;
            this.power = power;
            this.volumePath = volumePath;
            this.volume = volumePath != VolumePath.NONE;
            this.volumeKeys = volumeKeys;
            this.rail = power || volume;
        }

        /** The reading keys the open document also says can be done to it now; all of them when it does not say. */
        Controls forDocument(Reading open) {
            return open == null || open.actions == null ? this
                    : new Controls(pad, power, volumePath, volumeKeys, reading.only(open.actions));
        }
    }

    /**
     * The picture controls beside the remote's volume: Fit (fit, zoom, fill) and Fullscreen, each only where home's
     * screen list says the screen takes it. A list that says nothing (an older home) keeps Picture as ⋮'s row.
     */
    static final class Picture {
        final boolean fit, fullscreen, fitInMore;
        Picture(boolean fit, boolean fullscreen, boolean fitInMore) {
            this.fit = fit;
            this.fullscreen = fullscreen;
            this.fitInMore = fitInMore;
        }
    }

    /** {@code said}: home's {@code controls} for the screen as a comma list ("fit,fullscreen"); null when not said. */
    static Picture picture(Kind kind, String said) {
        if (kind != Kind.SCREEN) return new Picture(false, false, false);
        if (said == null) return new Picture(false, false, true);
        java.util.List<String> words = java.util.Arrays.asList(said.split(","));
        return new Picture(words.contains("fit"), words.contains("fullscreen"), false);
    }

    /** The status line after a Fullscreen press: what the screen did, or why not. */
    static String fullscreenLine(String name, boolean accepted, boolean on, String error) {
        if (accepted) return name + ": " + (on ? "fullscreen" : "fullscreen off");
        return error == null || error.isEmpty() ? name + " did not take it" : error;
    }

    /**
     * What a target offers. {@code power} is home's screen list's ("device", "screen", or empty for none);
     * {@code homeVolume}: that list says its hardware level steps. A screen: the D-pad, and the rail's
     * buttons only where home said so. A speaker: no D-pad and no power; its volume is the playback hub's,
     * always there, through its session (the same path as the volume keys). This phone: none of it.
     */
    static Controls controls(Kind kind, String power, boolean homeVolume) {
        return controls(kind, power, homeVolume, null);
    }

    /**
     * As above, with the screen's sound-mix advertisement ({@code mix}, null when it has none or it was not read).
     * A screen whose mix says {@code phoneVolume: master}: Vol − / Vol + step its mix's Master. One that says
     * {@code output} (hardware is its real volume), or has no mix: as today, home's hardware step where home said so.
     */
    static Controls controls(Kind kind, String power, boolean homeVolume, MixAdvert mix) {
        return controls(kind, power, homeVolume, mix, null);
    }

    /**
     * What a screen's command handler said it takes ({@code caps}, from home's screen list; null when it said none:
     * an older receiver, or none mounted). A screen that advertises no input at all has no D-pad face, and the
     * reading face has only the keys it advertised. Everything else is as the guess above: the capabilities narrow what is drawn, they never add a control the type did not.
     */
    static Controls controls(Kind kind, String power, boolean homeVolume, MixAdvert mix, Capabilities caps) {
        Controls guess = guessedControls(kind, power, homeVolume, mix);
        if (kind != Kind.SCREEN || caps == null) return guess;
        boolean pad = caps.has(INPUT, "navigate") || caps.has(INPUT, "select") || caps.has(INPUT, "escape") || caps.has(INPUT, "home");
        return new Controls(pad, guess.power, guess.volumePath, guess.volumeKeys, ReadingKeys.advertised(caps));
    }

    private static Controls guessedControls(Kind kind, String power, boolean homeVolume, MixAdvert mix) {
        if (kind == Kind.SCREEN && mix != null && MixAdvert.MASTER.equals(mix.phoneVolume)) {
            return new Controls(true, powerKnown(power), VolumePath.MIX_MASTER, true, ReadingKeys.ALL);
        }
        switch (kind) {
            case SCREEN: return new Controls(true, powerKnown(power), homeVolume ? VolumePath.HOME_STEP : VolumePath.NONE, true, ReadingKeys.ALL);
            case SPEAKER: return new Controls(false, false, VolumePath.SESSION, true, ReadingKeys.NONE);
            default: return new Controls(false, false, VolumePath.NONE, false, ReadingKeys.NONE);
        }
    }

    static final String INPUT = "input", READING = "reading";

    /**
     * What a screen's command handler says it takes (home's screen list {@code capabilities}: six lists of words,
     * transport, queue, config, input, load, reading; shared/contracts/media/capabilities.mjs). Null from {@link #parse} means
     * unknown (nothing said): the phone then draws what the device type suggests.
     */
    static final class Capabilities {
        private final org.json.JSONObject lists;
        private Capabilities(org.json.JSONObject lists) { this.lists = lists; }

        /** The screen list's JSON for one screen; null for none, junk, or lists that are all empty (never an empty set). */
        static Capabilities parse(String json) {
            if (json == null || json.isEmpty()) return null;
            try {
                org.json.JSONObject o = new org.json.JSONObject(json);
                for (String group : new String[] { "transport", "queue", "config", "input", "load", "reading" }) {
                    org.json.JSONArray list = o.optJSONArray(group);
                    if (list != null && list.length() > 0) return new Capabilities(o);
                }
                return null;
            } catch (Exception unreadable) {
                return null;
            }
        }

        boolean has(String group, String word) {
            org.json.JSONArray list = lists.optJSONArray(group);
            for (int i = 0; list != null && i < list.length(); i++) if (word.equals(list.optString(i, ""))) return true;
            return false;
        }
    }

    /**
     * Whether Move to… offers a target: not one that said what it takes and left out starting something (the piano
     * tablet plays only what is started on it). One that said nothing is offered, and home answers for it.
     */
    static boolean takesMove(Capabilities caps) { return caps == null || caps.has("load", "play-now"); }

    /** Which keys of the D-pad face are drawn: the four arrows, OK, Back, Home. */
    static final class PadKeys {
        final boolean arrows, ok, back, home;
        PadKeys(boolean arrows, boolean ok, boolean back, boolean home) {
            this.arrows = arrows; this.ok = ok; this.back = back; this.home = home;
        }
    }

    /**
     * The D-pad's keys for a target. A screen that advertised its input draws only those: arrows for
     * {@code navigate}, OK for {@code select}, Back for {@code escape}, Home for {@code home} (a garage-style
     * receiver that takes Home and Back only shows those two). No capabilities: every key, as before.
     */
    static PadKeys padKeys(Kind kind, Capabilities caps) {
        if (kind != Kind.SCREEN) return new PadKeys(false, false, false, false);
        if (caps == null) return new PadKeys(true, true, true, true);
        return new PadKeys(caps.has(INPUT, "navigate"), caps.has(INPUT, "select"), caps.has(INPUT, "escape"), caps.has(INPUT, "home"));
    }

    /**
     * Where the phone's own volume keys go while a target is shown (audio-mix §5h). A screen whose mix says
     * {@code output}: its hardware, home's hardware step (HOME_STEP), exactly as the rail's Vol ± there; NONE (the
     * keys stay the phone's) when home offers no step. Never Master: Master on such a screen is only in the Sound
     * sheet. A screen whose mix says {@code master}: its Master (MIX_MASTER). Anything else, a screen with no mix
     * included: the target's session volume, as before.
     */
    static VolumePath keyVolumePath(Kind kind, boolean homeVolume, MixAdvert mix) {
        return keyVolumePath(kind, homeVolume, mix, false);
    }

    /** As above; {@code unread}: the session's level was not read, so no level is worked out from it, only the screen's own step. */
    static VolumePath keyVolumePath(Kind kind, boolean homeVolume, MixAdvert mix, boolean unread) {
        if (kind == Kind.SCREEN && mix != null) {
            if (MixAdvert.MASTER.equals(mix.phoneVolume)) return VolumePath.MIX_MASTER;
            return homeVolume ? VolumePath.HOME_STEP : VolumePath.NONE;
        }
        if (unread) return kind == Kind.SCREEN && homeVolume ? VolumePath.HOME_STEP : VolumePath.NONE;
        return VolumePath.SESSION;
    }

    /**
     * Whether a long press on the volume control opens the Sound sheet (the screen's channels): only for a screen
     * with a sound mix. There is no button or ⋮ row for it; a tap on the control stays its step.
     */
    static boolean soundOnHold(Kind kind, MixAdvert mix) {
        return kind == Kind.SCREEN && mix != null;
    }

    /** The mix channels, in the shared contract's order (shared/contracts/audio-mix/channels.mjs), and their labels. */
    static final List<String> MIX_CHANNELS = Collections.unmodifiableList(Arrays.asList(
            "master", "video", "music", "background", "effects", "games", "instrument", "voice"));
    private static final List<String> MIX_LABELS = Collections.unmodifiableList(Arrays.asList(
            "Master", "Video", "Music", "Background", "Effects", "Games", "Instrument", "Voice"));

    /** A channel's label ("Background"); null for an id that is no channel. */
    static String mixRowLabel(String channel) {
        int i = MIX_CHANNELS.indexOf(channel);
        return i < 0 ? null : MIX_LABELS.get(i);
    }

    /**
     * What a screen says of its sound mix (audio-mix §6c): the channels it has (known ids only, each once, Master
     * first), its step on the 0-100 grid, the channels locked on it, and where the phone's one volume control goes
     * ({@code master}: the mix's Master; {@code output}: the hardware volume, as before).
     */
    static final class MixAdvert {
        static final String MASTER = "master", OUTPUT = "output";
        final List<String> channels;
        final int step;
        final List<String> locks;
        final String phoneVolume;
        MixAdvert(List<String> channels, int step, List<String> locks, String phoneVolume) {
            this.channels = Collections.unmodifiableList(channels);
            this.step = step;
            this.locks = Collections.unmodifiableList(locks);
            this.phoneVolume = phoneVolume;
        }
    }

    /**
     * The advertisement in {@code mixView}: GET /api/v1/device/<id>/mix's whole view (its {@code advertisement}),
     * or the advertisement alone (the screen list's {@code mix}). Null when there is none or it does not say where
     * the phone's volume goes.
     */
    static MixAdvert mixAdvert(org.json.JSONObject mixView) {
        if (mixView == null) return null;
        org.json.JSONObject a = mixView.optJSONObject("advertisement");
        if (a == null) a = mixView;
        String phoneVolume = a.optString("phoneVolume", "");
        if (!MixAdvert.MASTER.equals(phoneVolume) && !MixAdvert.OUTPUT.equals(phoneVolume)) return null;
        java.util.List<String> channels = known(a.optJSONArray("channels"));
        if (!channels.contains("master")) channels.add(0, "master");
        else { channels.remove("master"); channels.add(0, "master"); }
        int step = a.optInt("step", 5);
        if (step < 1 || step > 50 || 100 % step != 0) step = 5;
        return new MixAdvert(channels, step, known(a.optJSONArray("locks")), phoneVolume);
    }

    private static java.util.List<String> known(org.json.JSONArray list) {
        java.util.List<String> out = new java.util.ArrayList<>();
        for (int i = 0; list != null && i < list.length(); i++) {
            String id = list.optString(i, "");
            if (MIX_CHANNELS.contains(id) && !out.contains(id)) out.add(id);
        }
        return out;
    }

    /** The Sound sheet's channel rows: the advertised channels, Master first (none without an advertisement). */
    static List<String> mixRows(MixAdvert mix) {
        return mix == null ? Collections.<String>emptyList() : mix.channels;
    }

    /** A refusal's plain words (the web phone's, mixCommands.js), never the bare code. */
    static String mixRefusalWords(String code) {
        if (code == null) return null;
        switch (code) {
            case "UNSUPPORTED": return "This screen has no sound mix";
            case "UNKNOWN_CHANNEL": return "No such sound channel";
            case "CHANNEL_NOT_DECLARED": return "This screen does not have that channel";
            case "MIX_LOCKED": return "Locked on this screen";
            case "INVALID_VALUE": return "Not a valid sound change";
            case "DEVICE_NOT_FOUND": return "This screen has no sound mix";
            case "DEVICE_OFFLINE": return "Not sent \u2014 the screen is off";
            default: return null;
        }
    }

    /**
     * The status line after a mix press: the level the channel landed on ("Master 55 on Screen A"), that it
     * is muted, or why it did not change, in words.
     */
    static String mixLine(String name, String channel, boolean accepted, int level, boolean muted, String code, String error) {
        String label = mixRowLabel(channel);
        if (label == null) label = "Sound";
        if (accepted) {
            if (muted) return label + " muted on " + name;
            return level >= 0 ? label + " " + level + " on " + name : label + " changed on " + name;
        }
        if ("no_answer".equals(code) || "DEVICE_REFUSED".equals(code) || "TIMEOUT".equals(code)) return label + ": " + name + " did not answer";
        String words = mixRefusalWords(code);
        if (words != null) return label + ": " + words;
        String why = error == null ? "" : error.trim();
        return why.isEmpty() ? label + ": Couldn't change the sound on " + name : label + ": Couldn't change the sound on " + name + ": " + why;
    }

    /** The power kinds home names; anything else is no power button. */
    static boolean powerKnown(String power) {
        return "device".equals(power) || "screen".equals(power);
    }

    /** The control zone's faces: the player, the D-pad, and the reading face for a document open on the screen. */
    enum Face { PLAYER, PAD, READING }

    /**
     * The face that is up. A document open on the screen ({@code reading}, null for none) takes the zone from
     * either of the others, and gives it back when it closes. Without one, or on a screen that takes no reading
     * command, it is the pad when that is chosen and the target has one, else the player.
     */
    static Face face(Controls controls, boolean padUp, Reading reading) {
        // One that says what can be done to it is shown with no keys too: a person who may not work the screen sees the page.
        if (reading != null && (controls.reading.any() || reading.actions != null)) return Face.READING;
        return controls.pad && padUp ? Face.PAD : Face.PLAYER;
    }

    /**
     * Which faces the control zone holds, as View visibilities {player, pad, reading}. A face the target has that
     * is not up is INVISIBLE, never GONE: it keeps its share of the zone's height, so the zone is as tall as the
     * tallest face whichever is up and nothing around it moves. A face the target does not have is GONE.
     */
    static int[] faces(boolean hasPad, boolean padUp, boolean hasReading, boolean readingUp) {
        final int visible = 0, invisible = 4, gone = 8;   // View.VISIBLE, INVISIBLE, GONE
        boolean reading = hasReading && readingUp, pad = !reading && hasPad && padUp;
        return new int[] { reading || pad ? invisible : visible,
                pad ? visible : hasPad ? invisible : gone,
                reading ? visible : hasReading ? invisible : gone };
    }

    /** Which keys of the reading face are drawn: Previous and Next page, the zoom pair, Fit, the ring's pan, Close. */
    static final class ReadingKeys {
        static final ReadingKeys ALL = new ReadingKeys(true, true, true, true, true);
        static final ReadingKeys NONE = new ReadingKeys(false, false, false, false, false);
        final boolean turn, zoom, fit, pan, close;
        private ReadingKeys(boolean turn, boolean zoom, boolean fit, boolean pan, boolean close) {
            this.turn = turn; this.zoom = zoom; this.fit = fit; this.pan = pan; this.close = close;
        }

        private static ReadingKeys advertised(Capabilities caps) {
            return new ReadingKeys(caps.has(READING, "turn"), caps.has(READING, "zoom"), caps.has(READING, "fit"),
                    caps.has(READING, "pan"), caps.has(READING, "close"));
        }

        private ReadingKeys only(List<String> words) {
            return new ReadingKeys(turn && words.contains("turn"), zoom && words.contains("zoom"), fit && words.contains("fit"),
                    pan && words.contains("pan"), close && words.contains("close"));
        }

        boolean any() { return turn || zoom || fit || pan || close; }
    }

    /**
     * The document open on a screen (its session's {@code reading}; shared/contracts/media/shapes.mjs): the page it
     * shows, how many there are (0 when not said), its zoom (1 is the whole fit) and its fit ("page", "width", "").
     * {@code actions}: what it says can be done to it now (READING_ACTIONS); null when it does not say.
     */
    static final class Reading {
        /** {@code to}: the last page showing, the same as {@code page} when it shows one. */
        final int page, to, pageCount;
        final float zoom;
        final String fit;
        final List<String> actions;
        /** The point of the pages at the middle of the screen, from 0 to 1; the middle when it does not say. */
        final float x, y;
        /** "single", "double", or "" when not said; and which document it is. */
        final String layout, contentId;

        private Reading(int page, int to, int pageCount, float zoom, String fit, List<String> actions, float x, float y, String layout, String contentId) {
            this.actions = actions;
            this.x = x;
            this.y = y;
            this.layout = layout;
            this.contentId = contentId;
            this.page = page;
            this.to = Math.max(page, to);
            this.pageCount = pageCount;
            this.zoom = zoom;
            this.fit = fit;
        }

        /** The document in a session snapshot; null when none is open. */
        static Reading of(org.json.JSONObject snapshot) {
            return parse(snapshot == null ? null : snapshot.optJSONObject("reading"));
        }

        private static Reading parse(org.json.JSONObject o) {
            int page = o == null ? 0 : o.optInt("page", 0);
            if (page < 1) return null;
            double zoom = o.optDouble("zoom", 1);
            String fit = o.optString("fit", "");
            return new Reading(page, o.optInt("to", 0), Math.max(0, o.optInt("pageCount", 0)),
                    zoom > 0 && !Double.isInfinite(zoom) ? (float) zoom : 1f,
                    fit.equals("page") || fit.equals("width") ? fit : "", words(o.optJSONArray("actions")), share(o, "x"), share(o, "y"), o.optString("layout", ""), o.optString("contentId", ""));
        }

        private static float share(org.json.JSONObject o, String key) {
            double at = o.optDouble(key, 0.5);
            return at >= 0 && at <= 1 ? (float) at : 0.5f;
        }

        /** Two pages share the screen where there are two to show. */
        boolean pairs() { return layout.equals("double") || to > page; }

        /** The phone may show the pages itself and have the screen follow (reading.mjs, "view"). */
        boolean follows() { return !contentId.isEmpty() && actions != null && actions.contains("view") && actions.contains("goTo"); }

        /** The same part of the pages, whatever page it is. */
        boolean sameView(Reading other) {
            return Math.abs(zoom - other.zoom) < 0.01f && Math.abs(x - other.x) < 0.011f && Math.abs(y - other.y) < 0.011f;
        }

        private static List<String> words(org.json.JSONArray list) {
            if (list == null) return null;
            List<String> out = new java.util.ArrayList<>();
            for (int i = 0; i < list.length(); i++) out.add(list.optString(i, ""));
            return Collections.unmodifiableList(out);
        }

        /** The document as one session extra, "" for none ({@link #decode} reads it back). */
        static String encode(Reading reading) { return reading == null ? "" : reading.encode(); }

        String encode() {
            return "{\"page\":" + page + ",\"to\":" + to + ",\"pageCount\":" + pageCount + ",\"zoom\":" + zoom + ",\"fit\":\"" + fit + "\""
                    + ",\"x\":" + x + ",\"y\":" + y + (layout.isEmpty() ? "" : ",\"layout\":" + org.json.JSONObject.quote(layout))
                    + (contentId.isEmpty() ? "" : ",\"contentId\":" + org.json.JSONObject.quote(contentId))
                    + (actions == null ? "" : ",\"actions\":" + new org.json.JSONArray(actions)) + "}";
        }

        static Reading decode(String words) {
            if (words == null || words.isEmpty()) return null;
            try { return parse(new org.json.JSONObject(words)); } catch (Exception unreadable) { return null; }
        }

        private String pages() { return to > page ? page + "\u2013" + to : String.valueOf(page); }

        /** "126 / 128", "28\u201329 / 100" for two pages; no count when the screen did not say how many there are. */
        String pageLine() { return pageCount > 0 ? pages() + " / " + pageCount : pages(); }

        /** The same for TalkBack: "Page 126 of 128", "Pages 28\u201329 of 100". */
        String pageSaid() { return (to > page ? "Pages " : "Page ") + pages() + (pageCount > 0 ? " of " + pageCount : ""); }

        /** Zoomed in: the page is larger than its fit, so there is something to pan to on every side. */
        boolean zoomed() { return zoom > 1.001f; }

        /** "150%". */
        String zoomLine() { return Math.round(zoom * 100) + "%"; }

        /** The fit the Fit key asks for: the other one. */
        String nextFit() { return fit.equals("width") ? "page" : "width"; }

        /** What the Fit key says to TalkBack. */
        String fitSaid() { return "Fit to " + nextFit(); }
    }

    /** One thing the app on a screen offers to have done to it, in its own words. {@code confirm}: ask first. */
    static final class AppControl {
        final String activityId, id, label;
        final boolean confirm;
        private final boolean saves;
        private final String warning;
        private AppControl(String activityId, org.json.JSONObject c) throws org.json.JSONException {
            this.activityId = activityId;
            id = c.getString("id");
            label = c.getString("label");
            confirm = c.optBoolean("confirm");
            saves = c.optBoolean("saves");
            warning = c.optString("warning", "");
        }

        /** What a control that asks first asks, with what is lost, in the app's words. */
        String question(String screen) { return label + " on " + screen + "?" + (warning.isEmpty() ? "" : " " + warning); }

        /** How long its answer may take: home waits 12 seconds for one that saves first. */
        long waitMs() { return saves ? 15_000 : 4_000; }

        /** What can be done now, in the app's order; what it says cannot be done now is left out. */
        static List<AppControl> decode(String words) {
            List<AppControl> out = new java.util.ArrayList<>();
            if (words == null || words.isEmpty()) return out;
            try {
                org.json.JSONObject o = new org.json.JSONObject(words);
                org.json.JSONArray items = o.getJSONArray("items");
                for (int i = 0; i < items.length(); i++) {
                    org.json.JSONObject c = items.getJSONObject(i);
                    if (c.optBoolean("available", true)) out.add(new AppControl(o.getString("activityId"), c));
                }
            } catch (org.json.JSONException unreadable) { out.clear(); }
            return out;
        }

        /** The ⋮ row: three dots after one that asks first, as "Turn off …" has. */
        String row() { return confirm ? label + "\u2026" : label; }

        /** The row's picture: a square for one that asks first, a cross for leaving, forward for the next one. */
        int icon() {
            if (confirm) return dev.daysidestation.dayside.shellkit.R.drawable.dayside_ic_stop;
            switch (id) {
                case "close": case "leave": return dev.daysidestation.dayside.shellkit.R.drawable.dayside_ic_close;
                case "next": case "skip": return R.drawable.dayside_np_next;
                default: return dev.daysidestation.dayside.shellkit.R.drawable.dayside_ic_play;
            }
        }
    }

    /**
     * What an arrow of the reading face's ring sends, as {action, key, value}; null when the screen takes nothing
     * for it. Zoomed in, all four pan. At the page's own fit, left and right turn the page, and up and down still
     * pan: a page fitted to its width is taller than the screen. A screen that takes only one of the two gets that.
     */
    static String[] ringPress(String direction, Reading reading, ReadingKeys keys) {
        boolean left = "left".equals(direction), right = "right".equals(direction);
        if (!left && !right && !"up".equals(direction) && !"down".equals(direction)) return null;
        if ((left || right) && keys.turn && !(keys.pan && reading.zoomed())) return new String[] { "turn", "to", left ? "prev" : "next" };
        return keys.pan ? new String[] { "pan", "direction", direction } : null;
    }

    /** What an arrow of that ring says to TalkBack: what its press does now. */
    static String ringSaid(String[] press) {
        if ("pan".equals(press[0])) return "Pan " + press[2];
        return "prev".equals(press[2]) ? "Previous page" : "Next page";
    }

    /**
     * The face the zone turns to by itself, or null to leave it. A screen that becomes off or idle with
     * nothing loaded (the bare deck) opens the D-pad: there is nothing for the player to press. When
     * something loads (idle to playing), the pad goes back to the player, whoever opened it (the owner picked Daniel
     * 3 from the screen's list with the D-pad and wanted the player). Only on a change of bareness, so a person who
     * turns the pad on again keeps it until the next change.
     */
    static Boolean autoFace(Kind kind, boolean wasBare, boolean bare, boolean padUp, boolean padAuto) {
        if (kind != Kind.SCREEN || wasBare == bare) return null;
        if (bare) return padUp ? null : Boolean.TRUE;
        return padUp ? Boolean.FALSE : null;
    }

    /**
     * The ⋮ sheet's power row for a screen (power moved off the bare rail button, 2026-12-10): "Turn on Office
     * Screen" while it is off or not on, else "Turn off Office Screen…", which asks first (see {@link #powerOffAsk}).
     */
    static String powerRow(String name, String reach) {
        return offReach(reach) ? "Turn on " + name : "Turn off " + name + "\u2026";
    }

    /** Turning off asks; turning on does not (nothing stops for anyone). */
    static boolean powerAsks(String reach) { return !offReach(reach); }

    /** The confirmation that names the screen and says what turning it off does. */
    static String powerOffAsk(String name) {
        return "Turn off " + name + "? Playback stops there.";
    }

    private static boolean offReach(String reach) { return "OFF".equals(reach) || "NOT_ON".equals(reach); }

    /** What the status line says while a power press is out. */
    static String powerAsking(String name) {
        return "Switching " + name + "…";
    }

    /**
     * What the status line says when home answered the power button: the state it turned it to, that it is
     * still switching (no answer in time: a TV's power can take a minute to confirm), that a call holds it,
     * or home's own words for the failure.
     */
    static String powerLine(String name, boolean accepted, Boolean on, String code, String error) {
        if ("no_answer".equals(code)) return name + " is still switching";
        if ("DEVICE_BUSY".equals(code)) return name + " is in a call";
        if (!accepted) {
            String why = error == null ? "" : error.trim();
            return why.isEmpty() ? "Couldn't switch " + name : "Couldn't switch " + name + ": " + why;
        }
        if (on == null) return name + " switched";
        return name + (on ? " is on" : " is off");
    }

    /** What the status line says after Vol + / Vol −: the level it landed on, or why it did not. */
    static String volumeLine(String name, boolean accepted, int level, String error) {
        if (accepted && level >= 0) return "Volume " + level + " on " + name;
        if (accepted) return "Volume changed on " + name;
        String why = error == null ? "" : error.trim();
        return why.isEmpty() ? "Couldn't change the volume on " + name : "Couldn't change the volume on " + name + ": " + why;
    }

    /** What the status line says of a screen when it has no news: what is open on it, else its screens ("TV on, Desk off"). */
    static String aboutLine(boolean hasItem, String doing, String screens) {
        return !hasItem && !doing.isEmpty() ? doing : screens;
    }

    /**
     * The header's state line: what the target is doing. {@code reach} is the remote player's reach (a
     * ScreenSnapshot.Reach name, "" before the first answer); {@code connected}: a controller answers.
     */
    static String reachLine(Kind kind, String reach, boolean connected, boolean hasItem, boolean playing, boolean starting) {
        String r = reach == null ? "" : reach;
        boolean off = "OFF".equals(r) || "NOT_ON".equals(r);
        if (starting) return off ? "Waking…" : "Starting…";
        if (!connected) return "Connecting…";
        if (hasItem) return playing ? "Playing" : "Paused";
        if (kind == Kind.PHONE) return "Idle";
        if (off) return "Off";
        if ("UNREACHABLE".equals(r) || "ERROR".equals(r)) return "Unreachable";
        // The Devices tile's word (DeviceState.READY): it answers and nothing is loaded.
        if ("IDLE".equals(r) || "PLAYING_OR_PAUSED".equals(r)) return "Ready";
        return "Checking…";
    }

    /**
     * The two pickers of Now playing and what a pick in each does (2026-12-11: one entry point per concern, the
     * entry point is the intent). The header's view switcher (VIEW) changes only which device's session this
     * phone shows; it never moves anything and asks nothing. The bottom row's WHERE chip (MOVE, "Move to…")
     * moves the session (its item, place, speed and quality; the source stops) and the view follows it. There is
     * no "Move playback here / Just control it" question anywhere.
     */
    enum Picker { VIEW, MOVE }

    /** What a pick does. */
    enum Act {
        /** Nothing: the device already shown (VIEW) or already hosting the session (MOVE), or nothing to move. */
        NONE,
        /** Show the picked device's session; nothing plays or stops anywhere. */
        SHOW,
        /** This phone's session to a screen or speaker (QueueVerbs.handOff), then show it there. */
        HAND_OFF,
        /** A screen's session to this phone (Resume on this phone: the screen pauses, this phone goes on from its place). */
        PULL,
        /** A screen's session to another screen or speaker (a load there at the place and speed, the source paused). */
        RELAY
    }

    /**
     * @param from      which picker the pick came from
     * @param shownId   the device shown now, which hosts the session shown ({@code LOCAL} for this phone)
     * @param session   the shown device has a session (an item, playing or paused)
     * @param pickedId  the picked device
     */
    static Act act(Picker from, String shownId, boolean session, String pickedId) {
        String shown = shownId == null ? "" : shownId, picked = pickedId == null ? "" : pickedId;
        if (picked.isEmpty() || picked.equals(shown)) return Act.NONE;
        if (from == Picker.VIEW) return Act.SHOW;
        if (!session) return Act.NONE;
        boolean fromPhone = TargetPicker.LOCAL.equals(shown), toPhone = TargetPicker.LOCAL.equals(picked);
        if (fromPhone) return Act.HAND_OFF;
        return toPhone ? Act.PULL : Act.RELAY;
    }

    /**
     * A move asks first only when it would take playback away from a device someone else is using: the existing
     * rule for a hub speaker (SpeakerBusy: anything but a free state is someone's). A screen is never asked about
     * (no rule existed for it, so none is added), and a speaker that could not be checked is not asked about.
     */
    static boolean moveAsks(boolean toSpeaker, SpeakerBusy.Decision destination) {
        return toSpeaker && destination == SpeakerBusy.Decision.OFFER_BUSY;
    }

    /** The question when it asks: "Speaker Blue is already playing" / "Move here anyway". */
    static String moveAsksLine(String name) { return name + " is already playing"; }

    static final String MOVE_ANYWAY = "Move here anyway";

    /** The header's search: scoped to the target (a tapped result plays there), or this phone's own search. */
    static boolean scopedSearch(Kind kind) {
        return kind != Kind.PHONE;
    }
}
