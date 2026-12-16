package dev.daysidestation.dayside.cap.mediaservice.shell;

import android.graphics.Canvas;
import android.graphics.Paint;
import android.graphics.RectF;
import android.text.SpannableStringBuilder;
import android.text.Spanned;
import android.text.style.ReplacementSpan;

/**
 * A songbook song played from its book's preferred recording (home's {@code metadata.recording}, a conference
 * recording over the plain one): a small outlined pill with the recording's label ("CONFERENCE"), beside the hymn's
 * length in its row and after "Hymn 1027" on Now playing. A default recording has no mark.
 */
final class RecordingMark {
    private RecordingMark() {}

    /** {@code text} then the pill for {@code label}; {@code text} as it is when the label is empty. */
    static CharSequence after(CharSequence text, String label, int color, float density) {
        if (label == null || label.isEmpty()) return text;
        SpannableStringBuilder b = new SpannableStringBuilder(text == null ? "" : text);
        if (b.length() > 0) b.append("  ");
        int at = b.length();
        b.append(label);
        b.setSpan(new Pill(color, density), at, b.length(), Spanned.SPAN_EXCLUSIVE_EXCLUSIVE);
        return b;
    }

    /** The pill for {@code label}, then {@code text} (a row's length: the mark leads it). */
    static CharSequence before(String label, CharSequence text, int color, float density) {
        if (label == null || label.isEmpty()) return text;
        SpannableStringBuilder b = new SpannableStringBuilder(label);
        b.setSpan(new Pill(color, density), 0, b.length(), Spanned.SPAN_EXCLUSIVE_EXCLUSIVE);
        if (text != null && text.length() > 0) b.append("  ").append(text);
        return b;
    }

    /** Spoken after the row or the artist: ", Conference recording". */
    static String spoken(String label) {
        return label == null || label.isEmpty() ? "" : ", " + label + " recording";
    }

    /** The label in small caps, 75% of the line's size, in an outlined rounded box centred on the line. */
    static final class Pill extends ReplacementSpan {
        private final int color;
        private final float pad, stroke, radius;

        Pill(int color, float density) {
            this.color = color;
            this.pad = 5 * density;
            this.stroke = Math.max(1f, density);
            this.radius = 4 * density;
        }

        private Paint small(Paint p) {
            Paint s = new Paint(p);
            s.setTextSize(p.getTextSize() * 0.75f);
            s.setLetterSpacing(0.08f);
            s.setFakeBoldText(true);
            return s;
        }

        @Override public int getSize(Paint paint, CharSequence text, int start, int end, Paint.FontMetricsInt fm) {
            Paint s = small(paint);
            return Math.round(s.measureText(text.subSequence(start, end).toString().toUpperCase()) + 2 * pad + stroke);
        }

        @Override public void draw(Canvas canvas, CharSequence text, int start, int end, float x, int top, int y, int bottom, Paint paint) {
            Paint s = small(paint);
            String label = text.subSequence(start, end).toString().toUpperCase();
            float w = s.measureText(label) + 2 * pad;
            Paint.FontMetrics m = s.getFontMetrics();
            float textH = m.descent - m.ascent;
            float mid = (top + bottom) / 2f;
            RectF box = new RectF(x + stroke / 2, mid - textH / 2 - stroke, x + w + stroke / 2, mid + textH / 2 + stroke);
            Paint line = new Paint(Paint.ANTI_ALIAS_FLAG);
            line.setStyle(Paint.Style.STROKE);
            line.setStrokeWidth(stroke);
            line.setColor(color);
            canvas.drawRoundRect(box, radius, radius, line);
            s.setColor(color);
            canvas.drawText(label, x + pad + stroke / 2, mid - (m.ascent + m.descent) / 2, s);
        }
    }
}
