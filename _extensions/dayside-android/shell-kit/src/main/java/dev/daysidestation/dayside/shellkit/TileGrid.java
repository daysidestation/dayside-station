package dev.daysidestation.dayside.shellkit;

import android.content.Context;
import android.view.View;
import android.view.ViewGroup;

/**
 * The pickers' Screens and Speakers (phone 374): two columns of tiles, filled row by row. Each tile is half the
 * width (an odd count leaves the last cell empty, never a stretched tile); a row is as tall as its taller tile.
 * This phone stays one full-width row outside the grid. The placement is {@link #cell}, pure.
 */
public final class TileGrid extends ViewGroup {
    public static final int COLUMNS = 2;

    /** Where tile {@code index} goes: {column, row}. */
    public static int[] cell(int index) { return new int[] { index % COLUMNS, index / COLUMNS }; }

    /** Columns for a section: This phone is one full-width row; Screens and Speakers are the grid. */
    public static int columns(PickerGroups.Section s) { return s == PickerGroups.Section.PHONE ? 1 : COLUMNS; }

    /** The last measured tile size {w, h} (px) and count, for the sheet.frame log. */
    public final int[] measured = new int[3];

    public TileGrid(Context c) { super(c); }

    private int[] rowHeights = new int[0];

    @Override protected void onMeasure(int w, int h) {
        int width = MeasureSpec.getSize(w) - getPaddingLeft() - getPaddingRight();
        int tileW = Math.max(0, width / COLUMNS);
        int shown = 0;
        for (int i = 0; i < getChildCount(); i++) if (getChildAt(i).getVisibility() != GONE) shown++;
        rowHeights = new int[(shown + COLUMNS - 1) / COLUMNS];
        int k = 0, tallest = 0;
        for (int i = 0; i < getChildCount(); i++) {
            View v = getChildAt(i);
            if (v.getVisibility() == GONE) continue;
            v.measure(MeasureSpec.makeMeasureSpec(tileW, MeasureSpec.EXACTLY), MeasureSpec.makeMeasureSpec(0, MeasureSpec.UNSPECIFIED));
            int r = cell(k++)[1];
            rowHeights[r] = Math.max(rowHeights[r], v.getMeasuredHeight());
            tallest = Math.max(tallest, v.getMeasuredHeight());
        }
        int total = getPaddingTop() + getPaddingBottom();
        for (int rh : rowHeights) total += rh;
        // Every tile in a row as tall as the row's tallest, so the touch targets line up.
        k = 0;
        for (int i = 0; i < getChildCount(); i++) {
            View v = getChildAt(i);
            if (v.getVisibility() == GONE) continue;
            int r = cell(k++)[1];
            if (v.getMeasuredHeight() != rowHeights[r])
                v.measure(MeasureSpec.makeMeasureSpec(tileW, MeasureSpec.EXACTLY), MeasureSpec.makeMeasureSpec(rowHeights[r], MeasureSpec.EXACTLY));
        }
        measured[0] = tileW;
        measured[1] = tallest;
        measured[2] = shown;
        setMeasuredDimension(MeasureSpec.getSize(w), resolveSize(total, h));
    }

    @Override protected void onLayout(boolean changed, int l, int t, int r, int b) {
        int tileW = (r - l - getPaddingLeft() - getPaddingRight()) / COLUMNS;
        int[] tops = new int[rowHeights.length];
        int y = getPaddingTop();
        for (int i = 0; i < rowHeights.length; i++) { tops[i] = y; y += rowHeights[i]; }
        boolean rtl = getLayoutDirection() == LAYOUT_DIRECTION_RTL;
        int k = 0;
        for (int i = 0; i < getChildCount(); i++) {
            View v = getChildAt(i);
            if (v.getVisibility() == GONE) continue;
            int[] at = cell(k++);
            if (at[1] >= tops.length) break;
            int col = rtl ? COLUMNS - 1 - at[0] : at[0];
            int x = getPaddingLeft() + col * tileW;
            v.layout(x, tops[at[1]], x + v.getMeasuredWidth(), tops[at[1]] + v.getMeasuredHeight());
        }
    }
}
