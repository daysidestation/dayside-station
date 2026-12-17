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

    /** Where a target's Vol + / Vol − go: nowhere, home's hardware step (a screen), or its session (a speaker). */
    enum VolumePath { NONE, HOME_STEP, SESSION }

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
        switch (kind) {
            case SCREEN: return new Controls(true, powerKnown(power), homeVolume ? VolumePath.HOME_STEP : VolumePath.NONE, true);
            case SPEAKER: return new Controls(false, false, VolumePath.SESSION, true);
            default: return new Controls(false, false, VolumePath.NONE, false);
        }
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
