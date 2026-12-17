package dev.daysidestation.dayside.shellkit;

import android.content.Context;
import android.graphics.Bitmap;
import android.graphics.Canvas;
import android.graphics.Paint;
import android.graphics.Rect;
import android.view.View;
import android.view.ViewGroup;
import android.widget.FrameLayout;

/** The Library page's views (phone 395; the maths is LibraryTiles'): columns of tiles, a square, a mosaic; a level's
 * poster or cover frame (Ratio). */
public final class LibraryViews {
    private LibraryViews() { }

    /** Children in {@code columns} equal columns, {@code gap} px apart both ways; a row is as tall as its tallest. */
    public static final class Columns extends ViewGroup {
        private final int columns, gap;
        public Columns(Context c, int columns, int gapPx) {
            super(c);
            this.columns = Math.max(1, columns);
            this.gap = gapPx;
        }

        private int cellWidth(int width) { return Math.max(1, (width - (columns - 1) * gap) / columns); }

        @Override protected void onMeasure(int w, int h) {
            int width = MeasureSpec.getSize(w), cw = cellWidth(width);
            for (int i = 0; i < getChildCount(); i++) {
                getChildAt(i).measure(MeasureSpec.makeMeasureSpec(cw, MeasureSpec.EXACTLY), MeasureSpec.makeMeasureSpec(0, MeasureSpec.UNSPECIFIED));
            }
            int[] counts = LibraryTiles.rowCounts(getChildCount(), columns);
            int total = 0, first = 0;
            for (int r = 0; r < counts.length; r++) {
                total += rowHeight(first, counts[r]) + (r > 0 ? gap : 0);
                first += counts[r];
            }
            setMeasuredDimension(width, total);
        }

        private int rowHeight(int first, int count) {
            int h = 0;
            for (int i = first; i < first + count; i++) h = Math.max(h, getChildAt(i).getMeasuredHeight());
            return h;
        }

        /** Rows balanced (LibraryTiles.rowCounts), each spread space-around (rowStarts): a short row sits centred. */
        @Override protected void onLayout(boolean changed, int l, int t, int r, int b) {
            int width = r - l, cw = cellWidth(width), y = 0, first = 0;
            for (int count : LibraryTiles.rowCounts(getChildCount(), columns)) {
                int[] xs = LibraryTiles.rowStarts(count, cw, width);
                for (int k = 0; k < count; k++) {
                    View v = getChildAt(first + k);
                    v.layout(xs[k], y, xs[k] + cw, y + v.getMeasuredHeight());
                }
                y += rowHeight(first, count) + gap;
                first += count;
            }
        }
    }

    /** A frame as wide as it is given and {@code ratio} times as tall (a level's poster, 1.5; a cover, 1). */
    public static final class Ratio extends FrameLayout {
        private final float ratio;
        public Ratio(Context c, float ratio) { super(c); this.ratio = ratio; }
        @Override protected void onMeasure(int w, int h) {
            int width = MeasureSpec.getSize(w);
            super.onMeasure(w, MeasureSpec.makeMeasureSpec(Math.round(width * ratio), MeasureSpec.EXACTLY));
        }
    }

    /** A square as wide as it is given. */
    public static final class Square extends FrameLayout {
        public Square(Context c) { super(c); }
        @Override protected void onMeasure(int w, int h) { super.onMeasure(w, w); }
    }

    /** Up to four covers in LibraryTiles.cells, each centre-cropped into its cell. */
    public static final class Mosaic extends View {
        private final Bitmap[] covers = new Bitmap[4];
        private int count;
        private final Paint paint = new Paint(Paint.FILTER_BITMAP_FLAG | Paint.ANTI_ALIAS_FLAG);
        public Mosaic(Context c, int count) {
            super(c);
            this.count = Math.max(0, Math.min(4, count));
            setImportantForAccessibility(IMPORTANT_FOR_ACCESSIBILITY_NO);
        }

        public void set(int i, Bitmap b) {
            if (i >= 0 && i < count) { covers[i] = b; invalidate(); }
        }

        @Override protected void onDraw(Canvas c) {
            float[][] cells = LibraryTiles.cells(count);
            int w = getWidth(), h = getHeight();
            for (int i = 0; i < cells.length; i++) {
                Bitmap b = covers[i];
                if (b == null) continue;
                Rect dst = new Rect(Math.round(cells[i][0] * w), Math.round(cells[i][1] * h), Math.round(cells[i][2] * w), Math.round(cells[i][3] * h));
                int[] src = LibraryTiles.crop(b.getWidth(), b.getHeight(), dst.width(), dst.height());
                c.drawBitmap(b, new Rect(src[0], src[1], src[2], src[3]), dst, paint);
            }
        }
    }
}
