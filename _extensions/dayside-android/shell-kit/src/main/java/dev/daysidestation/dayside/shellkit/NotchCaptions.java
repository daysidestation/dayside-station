package dev.daysidestation.dayside.shellkit;

import android.content.Context;
import android.view.Gravity;
import android.view.View;
import android.widget.FrameLayout;
import android.widget.TextView;

/**
 * The words under a NotchSlider's notches ("1×" … "2×"): each centred on its notch (NotchSlider.Rules.xOf, the same
 * inset), in the caption style, muted, the current one in the accent. Every notch is labelled when the words fit
 * without crowding; otherwise only the two ends are. Laid out under a slider of the same width.
 */
public final class NotchCaptions extends FrameLayout {
    /** Which labels show, and where. Pure. */
    public static final class Rules {
        private Rules() { }

        /** Each caption's centre: its notch's x on a slider {@code width} wide with {@code inset} at each end. */
        public static int[] centres(int count, int width, int inset) {
            int[] out = new int[Math.max(0, count)];
            for (int i = 0; i < out.length; i++) out[i] = NotchSlider.Rules.xOf(i, count, width, inset);
            return out;
        }

        /**
         * Every caption when neighbours keep at least {@code gap} between them (and the ends stay inside the view);
         * else only the first and the last.
         */
        public static boolean[] shown(float[] widths, int width, int inset, float gap) {
            int n = widths.length;
            boolean[] all = new boolean[n];
            java.util.Arrays.fill(all, true);
            if (n <= 2) return all;
            int[] at = centres(n, width, inset);
            boolean fits = true;
            for (int i = 1; i < n && fits; i++) fits = at[i] - at[i - 1] >= (widths[i] + widths[i - 1]) / 2f + gap;
            if (fits) return all;
            boolean[] ends = new boolean[n];
            ends[0] = true;
            ends[n - 1] = true;
            return ends;
        }
    }

    private final DaysideTheme t;
    private final float density;
    private TextView[] labels = new TextView[0];
    private int current = -1;

    public NotchCaptions(Context context, DaysideTheme theme) {
        super(context);
        t = theme;
        density = context.getResources().getDisplayMetrics().density;
        setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_NO_HIDE_DESCENDANTS);
    }

    public NotchCaptions labels(String[] words) {
        removeAllViews();
        labels = new TextView[words.length];
        for (int i = 0; i < words.length; i++) {
            TextView v = t.text(getContext(), words[i], DaysideTheme.Type.CAPTION, t.inkMuted, false);
            v.setSingleLine(true);
            v.setGravity(Gravity.CENTER);
            v.setFontFeatureSettings("tnum");
            labels[i] = v;
            addView(v, new LayoutParams(-2, -2));
        }
        paint();
        return this;
    }

    /** The notch in use: its caption in the accent. */
    public void current(int index) {
        if (index == current) return;
        current = index;
        paint();
    }

    private void paint() {
        for (int i = 0; i < labels.length; i++) {
            labels[i].setTextColor(i == current ? t.primary : t.inkMuted);
            labels[i].setTypeface(t.face(i == current));
        }
    }

    @Override protected void onLayout(boolean changed, int l, int top, int r, int b) {
        int width = r - l, inset = Math.round(NotchSlider.INSET_DP * density);
        float[] widths = new float[labels.length];
        for (int i = 0; i < labels.length; i++) widths[i] = labels[i].getMeasuredWidth();
        boolean[] shown = Rules.shown(widths, width, inset, 4 * density);
        int[] at = Rules.centres(labels.length, width, inset);
        for (int i = 0; i < labels.length; i++) {
            TextView v = labels[i];
            v.setVisibility(shown[i] ? View.VISIBLE : View.INVISIBLE);
            int w = v.getMeasuredWidth(), h = v.getMeasuredHeight();
            // Centred on its notch, kept inside the view at the ends.
            int left = Math.max(0, Math.min(width - w, at[i] - w / 2));
            v.layout(left, 0, left + w, h);
        }
    }
}
