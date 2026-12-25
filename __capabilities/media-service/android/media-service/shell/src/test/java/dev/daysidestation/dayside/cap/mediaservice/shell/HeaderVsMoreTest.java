package dev.daysidestation.dayside.cap.mediaservice.shell;

import dev.daysidestation.dayside.shellkit.TargetPicker;

import static org.junit.Assert.*;

import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Paths;

import org.junit.Test;

/**
 * Phone 381, header vs ⋮: the header "<Device> ▾" opens the device list and only switches the view; ⋮ holds every
 * action for the device shown; each action has one place.
 */
public class HeaderVsMoreTest {
    private static String np() throws Exception {
        return new String(Files.readAllBytes(Paths.get("src/main/java/dev/daysidestation/dayside/cap/mediaservice/shell/NowPlayingActivity.java")),
                StandardCharsets.UTF_8);
    }

    private static String body(String src, String signature) {
        int at = src.indexOf(signature);
        assertTrue("missing: " + signature, at >= 0);
        int end = src.indexOf("\n    private ", at + signature.length());
        return src.substring(at, end < 0 ? src.length() : end);
    }

    private static int count(String src, String what) {
        int n = 0;
        for (int i = src.indexOf(what); i >= 0; i = src.indexOf(what, i + what.length())) n++;
        return n;
    }

    @Test public void theHeaderOpensTheDeviceListNeverActions() throws Exception {
        String src = np();
        assertTrue(src.contains("viewChip.root.setOnClickListener(v -> openTargets());"));
        assertFalse("the header's device sheet is gone", src.contains("openDeviceSheet"));
        String list = body(src, "private void openTargets()");
        assertTrue("a view-only pick", list.contains("DeviceSurface.Picker.VIEW"));
        assertTrue(list.contains("switchTo(id, label, snapshot)"));
        for (String action : new String[] { "ItemSheet", "goHome(", "powerTapped(", "volumeTapped(", "beginMove(", "startHandOff(", "moveTo()" })
            assertFalse("the header never acts: " + action, list.contains(action));
    }

    @Test public void moreNeverSwitchesDevices() throws Exception {
        String more = body(np(), "private void openMore()");
        for (String sw : new String[] { "switchTo(", "openTargets", "moveTo", "TargetPicker.show" })
            assertFalse("⋮ never switches or moves: " + sw, more.contains(sw));
    }

    @Test public void eachActionHasOnePlace() throws Exception {
        String src = np();
        assertEquals("Stop and go home row", 1, count(src, "NowPlayingFrame.stopHomeRow("));
        assertEquals("power row", 1, count(src, "DeviceSurface.powerRow("));
        assertEquals("Clear queue", 1, count(src, "\"Clear queue\""));
        assertEquals("search row", 1, count(src, "this::openSearch"));
        assertEquals("captions row", 1, count(src, "this::toggleCaptions"));
        // Volume rows: ⋮ only (the D-pad face's − 🔊 + pill is the remote's own face, shown only with the pad up).
        assertEquals("volume rows", 2, count(src, "() -> volumeTapped(null, "));
        assertTrue(body(src, "private void openMore()").contains("() -> volumeTapped(null, true)"));
        // Two things are held on Now playing, the owner's calls: Next to stop after this (2026-12-15), and
        // either volume button for the screen's Sound sheet (2026-12-17). No other.
        assertEquals("only Next and the volume pair are held", 3, count(src, "setOnLongClickListener"));
        assertTrue(src.contains("next.setOnLongClickListener(v -> nextHeld());"));
        for (String button : new String[] { "volumeDownButton", "volumeUpButton" })
            assertTrue(src.contains(button + ".setOnLongClickListener(this::volumeHeld);"));
    }

    /** The device list: the same picker and order as Move, the device in view checked. */
    @Test public void theDeviceListIsMovesPicker() throws Exception {
        String src = np();
        assertTrue(body(src, "private void openTargets()").contains("TargetPicker.show(this, base, new TargetPicker.Purpose(NowPlayingFrame.VIEW_HEADING"));
        assertTrue(body(src, "private void moveTo()").contains("TargetPicker.show("));
    }
}
