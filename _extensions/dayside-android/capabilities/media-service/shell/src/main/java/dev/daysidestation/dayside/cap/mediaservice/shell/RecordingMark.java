package dev.daysidestation.dayside.cap.mediaservice.shell;

import android.graphics.Canvas;
import android.graphics.Paint;
import android.text.SpannableStringBuilder;
import android.text.Spanned;
import android.text.style.ReplacementSpan;

/**
 * A songbook song played from its book's preferred recording (home's {@code metadata.recording}, a conference
 * recording over the plain one): its number underlined in the accent colour, in its row ("1027") and on Now playing
 * ("Hymn 1027"). The line sits in the text's own descent: it takes no width and nothing clips it. A default
 * recording has no mark. TalkBack says it ({@link #spoken}).
 */
final class RecordingMark {
    private RecordingMark() {}

    /** The underline's thickness and its drop under the baseline, in dp. */
    static final float LINE_DP = 1.5f, DROP_DP = 2.5f;

    /** {@code text} underlined in {@code color} when there is a label; as it is when not. */
    static CharSequence underline(CharSequence text, String label, int color, float density) {
        if (label == null || label.isEmpty() || text == null || text.length() == 0) return text;
        SpannableStringBuilder b = new SpannableStringBuilder(text);
        b.setSpan(new Underline(color, density), 0, b.length(), Spanned.SPAN_EXCLUSIVE_EXCLUSIVE);
        return b;
    }

    /** Spoken after the row or the artist: ", Conference recording". */
    static String spoken(String label) {
        return label == null || label.isEmpty() ? "" : ", " + label + " recording";
    }

    /** The text as the line draws it, with a rule under it as wide as the text, in the accent colour. */
    static final class Underline extends ReplacementSpan {
        private final int color;
        private final float thickness, drop;

        Underline(int color, float density) {
            this.color = color;
            this.thickness = Math.max(1f, LINE_DP * density);
            this.drop = DROP_DP * density;
        }

        @Override public int getSize(Paint paint, CharSequence text, int start, int end, Paint.FontMetricsInt fm) {
            if (fm != null) paint.getFontMetricsInt(fm);
            return Math.round(paint.measureText(text, start, end));
        }

        @Override public void draw(Canvas canvas, CharSequence text, int start, int end, float x, int top, int y, int bottom, Paint paint) {
            canvas.drawText(text, start, end, x, y, paint);
            float w = paint.measureText(text, start, end);
            float lineTop = Math.min(y + drop, bottom - thickness);
            Paint line = new Paint(Paint.ANTI_ALIAS_FLAG);
            line.setColor(color);
            canvas.drawRect(x, lineTop, x + w, lineTop + thickness, line);
        }
    }
}
