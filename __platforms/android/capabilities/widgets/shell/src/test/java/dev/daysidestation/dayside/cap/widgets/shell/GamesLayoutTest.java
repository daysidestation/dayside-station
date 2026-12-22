package dev.daysidestation.dayside.cap.widgets.shell;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import java.util.ArrayList;
import java.util.Arrays;
import java.util.LinkedHashMap;
import java.util.List;

import org.json.JSONObject;
import org.junit.Test;

public class GamesLayoutTest {
    private static JSONObject game(String title, String system, String label) throws Exception {
        return new JSONObject().put("title", title).put("system", system).put("systemLabel", label);
    }

    private static List<JSONObject> library() throws Exception {
        return Arrays.asList(game("Mario World", "snes", "Super Nintendo"), game("Tetris", "gb", "Game Boy"),
                game("Zelda DX", "gbc", "Game Boy Color"), game("Sonic", "genesis", "Sega Genesis"),
                game("Pokemon", "gb", "Game Boy"));
    }

    private static List<String> titles(List<JSONObject> games) {
        List<String> out = new ArrayList<>();
        for (JSONObject g : games) out.add(g.optString("title"));
        return out;
    }

    @Test public void placementSaysTabLibraryOrBoth() {
        assertTrue(GamesLayout.tab("tab"));
        assertTrue(GamesLayout.tab(""));
        assertTrue(GamesLayout.tab("both"));
        assertFalse(GamesLayout.tab("library"));
        assertTrue(GamesLayout.library("library"));
        assertTrue(GamesLayout.library("both"));
        assertFalse(GamesLayout.library("tab"));
        assertFalse(GamesLayout.library(""));
    }

    @Test public void noSpecGroupsBySystemInTheListsOrder() throws Exception {
        LinkedHashMap<String, List<JSONObject>> g = GamesLayout.group(library(), "");
        assertEquals(Arrays.asList("Super Nintendo", "Game Boy", "Game Boy Color", "Sega Genesis"), new ArrayList<>(g.keySet()));
        assertEquals(Arrays.asList("Tetris", "Pokemon"), titles(g.get("Game Boy")));
    }

    @Test public void theSpecsGroupsComeFirstInItsOrderAndTheRestKeepTheirSystem() throws Exception {
        LinkedHashMap<String, List<JSONObject>> g = GamesLayout.group(library(), "Handheld=gb,gbc,gba; Console=nes,snes; Arcade=mame");
        assertEquals(Arrays.asList("Handheld", "Console", "Sega Genesis"), new ArrayList<>(g.keySet()));
        assertEquals(Arrays.asList("Tetris", "Zelda DX", "Pokemon"), titles(g.get("Handheld")));
        assertEquals(Arrays.asList("Mario World"), titles(g.get("Console")));
    }
}
