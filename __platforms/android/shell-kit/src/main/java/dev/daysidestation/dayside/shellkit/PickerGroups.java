package dev.daysidestation.dayside.shellkit;



/**
 * Where a row of the device picker goes (design sweep D18, speakers apart 2026-12-11): This phone on
 * top; then Screens and then Speakers, each with the ones playing (or paused) first and then the idle
 * ones, a row still being checked staying in its section until it answers; then one collapsed
 * "Unavailable · N" row that opens in place to the off ones. The device in use is never filed under
 * Off. Pure.
 */
public final class PickerGroups {
    public enum Group { LOCAL, PLAYING, IDLE, OFF }

    private PickerGroups() { }

    /** A screen's group from its answer ({@code null}: not answered yet). */
    public static Group of(ScreenSnapshot.Reach reach, boolean current) {
        if (reach == null) return Group.IDLE;
        switch (reach) {
            case OFF: case NOT_ON: return current ? Group.IDLE : Group.OFF;
            case PLAYING_OR_PAUSED: return Group.PLAYING;
            default: return Group.IDLE;
        }
    }

    /** The collapsed row (its ▸ is the row's expand icon): "Unavailable · 7"; "" when none are off. */
    public static String offLabel(int count) { return count <= 0 ? "" : "Unavailable · " + count; }

    /** The sheet's section headings, in order. */
    public static final String THIS_PHONE = "This phone", SCREENS = "Screens", SPEAKERS = "Speakers";

    /** The sheet's sections, in order: this phone, the screens (TVs, tablets, displays), the hub speakers. */
    public enum Section { PHONE, SCREENS, SPEAKERS }

    /** A row's section from its id and registry type (a headset hub is a speaker too). */
    public static Section section(String id, String type) {
        if (TargetPicker.LOCAL.equals(id)) return Section.PHONE;
        return "speaker".equals(type == null ? "" : type.trim()) ? Section.SPEAKERS : Section.SCREENS;
    }

    /** A section's heading. */
    public static String heading(Section s) {
        switch (s) {
            case PHONE: return THIS_PHONE;
            case SPEAKERS: return SPEAKERS;
            default: return SCREENS;
        }
    }
}
