package dev.daysidestation.dayside.cap.onetap;

import static org.junit.Assert.*;

import org.junit.Test;

import java.util.LinkedHashMap;
import java.util.Map;

public class RetroArchRunnerTest {
    @Test public void kioskSettingsWinOverHomesAndLeaveNoWayIntoTheMenu() {
        Map<String, String> home = new LinkedHashMap<>();
        home.put("input_menu_toggle", "f1");
        home.put("kiosk_mode_enable", "false");
        home.put("video_shader_enable", "true");
        home.putAll(RetroArchRunner.INSTANCE.kioskSettings());
        String cfg = RetroArchRunner.INSTANCE.renderConfig(home);
        assertTrue(cfg.contains("kiosk_mode_enable = \"true\"\n"));
        assertTrue(cfg.contains("input_menu_toggle = \"nul\"\n"));
        assertTrue(cfg.contains("input_menu_toggle_gamepad_combo = \"0\"\n"));
        assertTrue(cfg.contains("back_as_menu_toggle_enable = \"false\"\n"));
        assertTrue(cfg.contains("quit_press_twice = \"false\"\n"));
        assertTrue("home's other settings stay", cfg.contains("video_shader_enable = \"true\"\n"));
        assertFalse(cfg.contains("\"f1\""));
    }

    @Test public void everyKioskKeyIsOneRetroArchWouldWrite() {
        for (Map.Entry<String, String> e : RetroArchRunner.INSTANCE.kioskSettings().entrySet()) {
            assertTrue(e.getKey(), RetroArchRunner.INSTANCE.renderConfig(java.util.Collections.singletonMap(e.getKey(), e.getValue()))
                    .contains(e.getKey() + " = "));
        }
    }
}
