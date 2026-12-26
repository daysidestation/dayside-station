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
        Controls(boolean pad, boolean power, VolumePath volumePath, boolean volumeKeys) {
            this.pad = pad;
            this.power = power;
            this.volumePath = volumePath;
            this.volume = volumePath != VolumePath.NONE;
            this.volumeKeys = volumeKeys;
            this.rail = power || volume;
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
     * an older receiver, or none mounted). A screen that advertises no input at all has no D-pad face. Everything
     * else is as the guess above: the capabilities narrow what is drawn, they never add a control the type did not.
     */
    static Controls controls(Kind kind, String power, boolean homeVolume, MixAdvert mix, Capabilities caps) {
        Controls guess = guessedControls(kind, power, homeVolume, mix);
        if (kind != Kind.SCREEN || caps == null || caps.has(INPUT, "navigate") || caps.has(INPUT, "select")
                || caps.has(INPUT, "escape") || caps.has(INPUT, "home")) return guess;
        return new Controls(false, guess.power, guess.volumePath, guess.volumeKeys);
    }

    private static Controls guessedControls(Kind kind, String power, boolean homeVolume, MixAdvert mix) {
        if (kind == Kind.SCREEN && mix != null && MixAdvert.MASTER.equals(mix.phoneVolume)) {
            return new Controls(true, powerKnown(power), VolumePath.MIX_MASTER, true);
        }
        switch (kind) {
            case SCREEN: return new Controls(true, powerKnown(power), homeVolume ? VolumePath.HOME_STEP : VolumePath.NONE, true);
            case SPEAKER: return new Controls(false, false, VolumePath.SESSION, true);
            default: return new Controls(false, false, VolumePath.NONE, false);
        }
    }

    static final String INPUT = "input";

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
        if (kind == Kind.SCREEN && mix != null) {
            if (MixAdvert.MASTER.equals(mix.phoneVolume)) return VolumePath.MIX_MASTER;
            return homeVolume ? VolumePath.HOME_STEP : VolumePath.NONE;
        }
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

    /**
     * Which faces the control zone holds, as View visibilities {player, pad}. With a D-pad the face that is
     * not up is INVISIBLE, never GONE: it keeps its share of the zone's height, so the zone is as tall as the
     * taller face whichever is up and nothing under it (the rail, the switch) moves. Without one the pad is
     * GONE and the zone is the player face.
     */
    static int[] faces(boolean hasPad, boolean padUp) {
        final int visible = 0, invisible = 4, gone = 8;   // View.VISIBLE, INVISIBLE, GONE
        if (!hasPad) return new int[] { visible, gone };
        return padUp ? new int[] { invisible, visible } : new int[] { visible, invisible };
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
