package dev.daysidestation.dayside.cap.mediaservice.shell;

import android.graphics.Canvas;
import android.graphics.Paint;
import android.text.SpannableStringBuilder;
import android.text.Spanned;
import android.text.style.ReplacementSpan;

/**
 * A songbook song played from its book's preferred recording (home's {@code metadata.recording}, a conference
 * recording over the plain one): a small dot in the accent colour. In a row it sits just left of the hymn number and
 * takes no width; on Now playing it leads "Hymn 1027". A default recording has no mark. TalkBack says it
 * ({@link #spoken}).
 */
final class RecordingMark {
    private RecordingMark() {}

    /** The dot's diameter and its gap from the text, in dp. */
    static final float DOT_DP = 5f, GAP_DP = 4f;

    /** A row's number with the dot just left of it, drawn into the column's free room: the number does not move. */
    static CharSequence onNumber(CharSequence number, String label, int color, float density) {
        if (label == null || label.isEmpty() || number == null || number.length() == 0) return number;
        SpannableStringBuilder b = new SpannableStringBuilder("​").append(number);
        b.setSpan(new Dot(color, density, false), 0, 1, Spanned.SPAN_EXCLUSIVE_EXCLUSIVE);
        return b;
    }

    /** The dot, then {@code text} (Now playing's "Hymn 1027"); {@code text} as it is when the label is empty. */
    static CharSequence leading(String label, CharSequence text, int color, float density) {
        if (label == null || label.isEmpty()) return text;
        SpannableStringBuilder b = new SpannableStringBuilder("​").append(text == null ? "" : text);
        b.setSpan(new Dot(color, density, true), 0, 1, Spanned.SPAN_EXCLUSIVE_EXCLUSIVE);
        return b;
    }

    /** Spoken after the row or the artist: ", Conference recording". */
    static String spoken(String label) {
        return label == null || label.isEmpty() ? "" : ", " + label + " recording";
    }

    /**
     * A filled dot centred on the line. {@code advance}: it takes its own width plus the gap (leading a line); else it
     * takes none and is drawn left of where it stands (into the room before a right-aligned number).
     */
    static final class Dot extends ReplacementSpan {
        private final int color;
        private final float size, gap;
        private final boolean advance;

        Dot(int color, float density, boolean advance) {
            this.color = color;
            this.size = DOT_DP * density;
            this.gap = GAP_DP * density;
            this.advance = advance;
        }

        @Override public int getSize(Paint paint, CharSequence text, int start, int end, Paint.FontMetricsInt fm) {
            return advance ? Math.round(size + gap) : 0;
        }

        @Override public void draw(Canvas canvas, CharSequence text, int start, int end, float x, int top, int y, int bottom, Paint paint) {
            Paint.FontMetrics m = paint.getFontMetrics();
            float cy = y + (m.ascent + m.descent) / 2f;
            float cx = advance ? x + size / 2f : x - gap - size / 2f;
            Paint dot = new Paint(Paint.ANTI_ALIAS_FLAG);
            dot.setColor(color);
            canvas.drawCircle(cx, cy, size / 2f, dot);
        }
    }
}
