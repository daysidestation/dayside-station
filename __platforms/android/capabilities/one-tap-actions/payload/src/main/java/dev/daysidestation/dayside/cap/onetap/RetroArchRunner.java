package dev.daysidestation.dayside.cap.onetap;

import java.util.List;
import java.util.Map;
import java.util.TreeMap;
import java.util.regex.Pattern;

/**
 * RetroArch as the Games tab's runner. Its config is a retroarch.cfg of `key = "value"`
 * lines: the device writes it in the games folder (Download/Dayside from Android 11) and
 * the game start passes it as CONFIGFILE, so RetroArch's own config is never edited and no
 * adb is needed. RetroArch's defaults fill every key home does not set. Pure.
 */
final class RetroArchRunner implements EmulatorRunner {
    static final RetroArchRunner INSTANCE = new RetroArchRunner();
    static final String CONFIG_FILE = "retroarch.cfg";

    private static final Pattern KEY = Pattern.compile("[a-z0-9_]{1,64}");
    private static final Pattern VALUE = Pattern.compile("[^\"\\r\\n\\x00]{0,512}");

    private RetroArchRunner() { }

    @Override public String id() { return "retroarch"; }

    @Override public String label() { return "RetroArch"; }

    @Override public List<String> packages() { return RetroArchGame.PACKAGES; }

    @Override public boolean supports(String system) { return RetroArchGame.supported(system); }

    @Override public String configFile() { return CONFIG_FILE; }

    /**
     * RetroArch with nothing of its own to reach: kiosk mode hides every settings screen,
     * the menu has no key, no gamepad combination and no touch-overlay button, Back does
     * not open it, and one quit ends RetroArch at once, which leaves lock task on the
     * Dayside home beneath it. Saves stay automatic.
     */
    static final Map<String, String> KIOSK;
    static {
        Map<String, String> m = new java.util.LinkedHashMap<>();
        m.put("kiosk_mode_enable", "true");
        m.put("menu_show_core_updater", "false");
        m.put("menu_show_online_updater", "false");
        m.put("input_menu_toggle", "nul");
        m.put("input_menu_toggle_btn", "nul");
        m.put("input_menu_toggle_axis", "nul");
        m.put("input_menu_toggle_gamepad_combo", "0");
        m.put("back_as_menu_toggle_enable", "false");
        m.put("input_overlay_hide_in_menu", "true");
        m.put("quit_press_twice", "false");
        m.put("pause_nonactive", "false");
        m.put("savestate_auto_save", "true");
        m.put("savestate_auto_load", "true");
        KIOSK = java.util.Collections.unmodifiableMap(m);
    }

    @Override public Map<String, String> kioskSettings() { return KIOSK; }

    @Override public String renderConfig(Map<String, String> settings) {
        StringBuilder out = new StringBuilder("# Written by Dayside from home's handheld setup; edits here are replaced.\n");
        for (Map.Entry<String, String> e : new TreeMap<>(settings).entrySet()) {
            String v = e.getValue() == null ? "" : e.getValue();
            if (!KEY.matcher(e.getKey()).matches() || !VALUE.matcher(v).matches()) continue;
            out.append(e.getKey()).append(" = \"").append(v).append("\"\n");
        }
        return out.toString();
    }
}
