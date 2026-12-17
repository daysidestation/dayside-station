package dev.daysidestation.dayside.cap.widgets.shell;

import android.content.Context;
import android.graphics.Canvas;
import android.graphics.Paint;
import android.view.View;
import android.view.ViewGroup;
import android.widget.FrameLayout;
import android.widget.TextView;

/**
 * The views of home's Continue grid (phone 393; the maths is ContinueList's): a page of up to six 16:9 cards in
 * 3 columns and always 2 rows' height, a card that drops its time line when the font scale leaves no room, and
 * the page dots.
 */
final class ContinueGrid {
    private ContinueGrid() { }

    /** One page: its cards left to right, top row first; two rows tall whatever it holds; centred when capped. */
    static final class Page extends ViewGroup {
        private final int gap, maxCard;
        Page(Context c, int gapPx, int maxCardPx) {
            super(c);
            gap = gapPx;
            maxCard = maxCardPx;
        }

        @Override protected void onMeasure(int w, int h) {
            int width = MeasureSpec.getSize(w);
            int cw = ContinueList.cardWidth(width, gap, maxCard), ch = ContinueList.cardHeight(cw);
            for (int i = 0; i < getChildCount(); i++) {
                getChildAt(i).measure(MeasureSpec.makeMeasureSpec(cw, MeasureSpec.EXACTLY), MeasureSpec.makeMeasureSpec(ch, MeasureSpec.EXACTLY));
            }
            setMeasuredDimension(width, ContinueList.pageHeight(ch, gap, getChildCount()));
        }

        @Override protected void onLayout(boolean changed, int l, int t, int r, int b) {
            int width = r - l;
            int cw = ContinueList.cardWidth(width, gap, maxCard), ch = ContinueList.cardHeight(cw);
            int left = ContinueList.gridLeft(width, cw, gap);
            for (int i = 0; i < getChildCount(); i++) {
                int[] at = ContinueList.cell(i, left, cw, ch, gap);
                getChildAt(i).layout(at[0], at[1], at[0] + cw, at[1] + ch);
            }
        }
    }

    /** A card: the time line shows only when it fits under the title at the font scale in use. */
    static final class Card extends FrameLayout {
        TextView title, time;
        int padPx, underPx, barPx;
        Card(Context c) { super(c); }

        @Override protected void onMeasure(int w, int h) {
            if (time != null && title != null && time.getText().length() > 0) {
                boolean fits = ContinueList.timeFits(MeasureSpec.getSize(h), title.getLineHeight(), time.getLineHeight(), padPx, underPx, barPx);
                time.setVisibility(fits ? View.VISIBLE : View.GONE);
            }
            super.onMeasure(w, h);
        }
    }

    /** The page dots: decorative (TalkBack hears "Page 1 of 2" from the pager), the current one brighter. */
    static final class Dots extends View {
        private final Paint paint = new Paint(Paint.ANTI_ALIAS_FLAG);
        private final int ink, dot, gap;
        private int pages, current;

        Dots(Context c, int inkColor, int dotPx, int gapPx) {
            super(c);
            ink = inkColor;
            dot = dotPx;
            gap = gapPx;
            setImportantForAccessibility(IMPORTANT_FOR_ACCESSIBILITY_NO);
            setFocusable(false);
        }

        void set(int pages, int current) {
            this.pages = pages;
            this.current = current;
            invalidate();
        }

        @Override protected void onDraw(Canvas c) {
            if (pages < 2) return;
            float total = pages * dot + (pages - 1) * gap;
            float x = (getWidth() - total) / 2f + dot / 2f, y = getHeight() / 2f;
            for (int i = 0; i < pages; i++) {
                paint.setColor(dev.daysidestation.dayside.shellkit.DaysideTheme.withAlpha(ink, i == current ? 0xB3 : 0x40));
                c.drawCircle(x + i * (dot + gap), y, dot / 2f, paint);
            }
        }
    }
}
