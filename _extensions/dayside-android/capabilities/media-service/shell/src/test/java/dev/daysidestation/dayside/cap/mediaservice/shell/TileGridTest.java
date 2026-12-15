package dev.daysidestation.dayside.cap.mediaservice.shell;

import static org.junit.Assert.*;

import org.junit.Test;

/** The pickers' grid (phone 374): Screens and Speakers in two columns, This phone full width. */
public class TileGridTest {
    @Test public void eachTileHasItsCell() {
        assertArrayEquals(new int[] { 0, 0 }, TileGrid.cell(0));
        assertArrayEquals(new int[] { 1, 0 }, TileGrid.cell(1));
        assertArrayEquals(new int[] { 0, 1 }, TileGrid.cell(2));
        assertArrayEquals(new int[] { 1, 2 }, TileGrid.cell(5));
    }

    /** Five tiles: three rows, the last row's second cell empty (the fifth tile keeps its half width). */
    @Test public void anOddCountLeavesTheLastCellEmpty() {
        int[] last = TileGrid.cell(4);
        assertEquals(0, last[0]);
        assertEquals(2, last[1]);
        assertEquals(2, TileGrid.COLUMNS);
    }

    @Test public void thisPhoneIsFullWidth() {
        assertEquals(1, TileGrid.columns(PickerGroups.Section.PHONE));
        assertEquals(2, TileGrid.columns(PickerGroups.Section.SCREENS));
        assertEquals(2, TileGrid.columns(PickerGroups.Section.SPEAKERS));
    }

    /** The picker files Screens and Speakers into the grid, and This phone into its own full-width list. */
    @Test public void thePickerUsesTheGrid() throws Exception {
        String src = new String(java.nio.file.Files.readAllBytes(java.nio.file.Paths.get(
                "src/main/java/dev/daysidestation/dayside/cap/mediaservice/shell/TargetPicker.java")), java.nio.charset.StandardCharsets.UTF_8);
        assertTrue(src.contains("new TileGrid(a)"));
        assertTrue(src.contains("\"sheet.frame\""));
    }
}
