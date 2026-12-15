package dev.daysidestation.dayside.cap.mediaservice.shell;

import android.content.Context;
import android.content.res.ColorStateList;
import android.graphics.drawable.Drawable;
import android.view.Gravity;
import android.view.View;
import android.widget.FrameLayout;
import android.widget.ImageButton;
import android.widget.ImageView;
import android.widget.LinearLayout;
import android.widget.SeekBar;
import android.widget.TextView;

import dev.daysidestation.dayside.shellkit.DaysideTheme;
import dev.daysidestation.dayside.shellkit.ThemeColors;
import dev.daysidestation.dayside.shellkit.UiTelemetry;

/**
 * The text stage's transport, two rows under the text in one column (spec 5.1): a plain
 * position bar with its times, then back 10 · play · forward 10 · speed · cover for spoken
 * items, or previous · play · next · cover for a hymn. Every button runs the same handler as
 * the deck's own control (Now playing passes them in), so the locked controls, the chapter
 * skip and the seek intent behave as they do there. Only builds views and passes events.
 */
final class CompactTransport extends LinearLayout {
    interface Host {
        void playPause();
        void back10();
        void forward10();
        void previous();
        void next();
        void speed(View anchor);
        void cover();
        /** A seek from the bar, when the finger lifts. */
        void seekTo(long ms);
    }

    private final Host host;
    private final TextView elapsed, remaining, speed;
    /** Now playing's status line in one column (NowPlayingFrame.statusPlace): under the times, never over a control. */
    private final TextView status;
    private final SeekBar bar;
    private final ImageButton play, back, forward, prev, next;
    private final FrameLayout backBox, forwardBox;
    private final TextView backNumber, forwardNumber;
    private final ImageView cover;
    private DaysideTheme theme;
    private long durationMs;
    private boolean scrubbing, hymn;

    CompactTransport(Context c, Host host) {
        super(c);
        this.host = host;
        setOrientation(VERTICAL);
        // The bar is its own drag: a swipe on it never closes Now playing.
        setTag(R.id.dayside_np_own_drag, Boolean.TRUE);

        LinearLayout seekRow = new LinearLayout(c);
        seekRow.setGravity(Gravity.CENTER_VERTICAL);
        elapsed = new TextView(c);
        elapsed.setMinWidth(dp(44));
        elapsed.setFontFeatureSettings("tnum");
        remaining = new TextView(c);
        remaining.setMinWidth(dp(44));
        remaining.setGravity(Gravity.END);
        remaining.setFontFeatureSettings("tnum");
        bar = new SeekBar(c);
        bar.setMax(1000);
        bar.setContentDescription("Position");
        bar.setOnSeekBarChangeListener(new SeekBar.OnSeekBarChangeListener() {
            @Override public void onProgressChanged(SeekBar s, int p, boolean user) { }
            @Override public void onStartTrackingTouch(SeekBar s) { scrubbing = true; }
            @Override public void onStopTrackingTouch(SeekBar s) {
                scrubbing = false;
                if (durationMs > 0) host.seekTo(s.getProgress() * durationMs / 1000);
            }
        });
        UiTelemetry.tag(bar, "text.bar");
        seekRow.addView(elapsed);
        seekRow.addView(bar, new LayoutParams(0, dp(NowPlayingFrame.COMPACT_SEEK_DP), 1));
        seekRow.addView(remaining);
        addView(seekRow, new LayoutParams(-1, -2));
        // One 13 sp line straight under the times, only while it has words (no band reserved for it).
        status = new TextView(c);
        status.setTextSize(android.util.TypedValue.COMPLEX_UNIT_SP, NowPlayingFrame.META_SP);
        status.setMaxLines(1);
        status.setEllipsize(android.text.TextUtils.TruncateAt.END);
        status.setVisibility(View.GONE);
        status.setAccessibilityLiveRegion(View.ACCESSIBILITY_LIVE_REGION_POLITE);
        addView(status, new LayoutParams(-1, -2));

        LinearLayout row = new LinearLayout(c);
        row.setGravity(Gravity.CENTER);
        backNumber = new TextView(c);
        back = button(R.drawable.dayside_np_replay, "Back 10 seconds", host::back10);
        backBox = withTen(back, backNumber);
        prev = button(R.drawable.dayside_np_previous, "Previous", host::previous);
        play = button(R.drawable.dayside_np_play, "Play", host::playPause);
        play.setPadding(dp(14), dp(14), dp(14), dp(14));
        next = button(R.drawable.dayside_np_next, "Next", host::next);
        forwardNumber = new TextView(c);
        forward = button(R.drawable.dayside_np_forward, "Forward 10 seconds", host::forward10);
        forwardBox = withTen(forward, forwardNumber);
        speed = new TextView(c);
        speed.setGravity(Gravity.CENTER);
        speed.setMinHeight(dp(48));
        speed.setOnClickListener(v -> host.speed(v));
        UiTelemetry.tag(speed, "speed");
        UiTelemetry.tag(back, TransportRow.BACK);
        UiTelemetry.tag(prev, TransportRow.PREV);
        UiTelemetry.tag(play, TransportRow.tapControl(false));
        UiTelemetry.tag(next, TransportRow.NEXT);
        UiTelemetry.tag(forward, TransportRow.FORWARD);
        cover = new ImageView(c);
        cover.setScaleType(ImageView.ScaleType.CENTER_CROP);
        cover.setClipToOutline(true);
        cover.setContentDescription("Show the cover");
        cover.setOnClickListener(v -> host.cover());
        UiTelemetry.tag(cover, "text.cover");

        row.addView(backBox, new LayoutParams(0, dp(52), 1));
        row.addView(prev, new LayoutParams(0, dp(52), 1));
        row.addView(play, new LayoutParams(dp(NowPlayingFrame.COMPACT_ROW_DP), dp(NowPlayingFrame.COMPACT_ROW_DP)));
        row.addView(next, new LayoutParams(0, dp(52), 1));
        row.addView(forwardBox, new LayoutParams(0, dp(52), 1));
        row.addView(speed, new LayoutParams(0, dp(52), 1));
        FrameLayout coverSlot = new FrameLayout(c);
        coverSlot.addView(cover, new FrameLayout.LayoutParams(dp(40), dp(40), Gravity.CENTER));
        row.addView(coverSlot, new LayoutParams(0, dp(52), 1));
        addView(row, new LayoutParams(-1, -2));
        setHymn(false);
    }

    private ImageButton button(int drawable, String description, Runnable action) {
        ImageButton b = new ImageButton(getContext());
        b.setImageResource(drawable);
        b.setScaleType(ImageView.ScaleType.FIT_CENTER);
        b.setPadding(dp(12), dp(12), dp(12), dp(12));
        b.setBackground(null);
        b.setContentDescription(description);
        b.setOnClickListener(v -> action.run());
        return b;
    }

    private FrameLayout withTen(ImageButton b, TextView number) {
        FrameLayout box = new FrameLayout(getContext());
        box.addView(b, new FrameLayout.LayoutParams(-1, -1));
        number.setText("10");
        number.setImportantForAccessibility(IMPORTANT_FOR_ACCESSIBILITY_NO);
        FrameLayout.LayoutParams lp = new FrameLayout.LayoutParams(-2, -2, Gravity.CENTER);
        lp.topMargin = dp(2);
        box.addView(number, lp);
        return box;
    }

    /** A hymn: previous · play · next · cover (no ±10, no speed); spoken: back 10 · play · forward 10 · speed · cover. */
    void setHymn(boolean h) {
        hymn = h;
        backBox.setVisibility(h ? GONE : VISIBLE);
        forwardBox.setVisibility(h ? GONE : VISIBLE);
        speed.setVisibility(h ? GONE : VISIBLE);
        prev.setVisibility(h ? VISIBLE : GONE);
        next.setVisibility(h ? VISIBLE : GONE);
    }

    /** The controls' state, from the same reads the deck's row is drawn from. */
    void update(boolean playing, boolean canPlay, boolean canPrev, boolean canNext, boolean canBack, boolean canForward,
                boolean canSpeed, String speedLabel, boolean speedChanged) {
        play.setImageResource(playing ? R.drawable.dayside_np_pause : R.drawable.dayside_np_play);
        play.setContentDescription(playing ? "Pause" : "Play");
        UiTelemetry.tag(play, TransportRow.tapControl(playing));
        enable(play, canPlay);
        enable(prev, canPrev);
        enable(next, canNext);
        enable(backBox, canBack);
        enable(forwardBox, canForward);
        speed.setText(speedLabel);
        speed.setContentDescription("Speed " + speedLabel);
        if (theme != null) speed.setTextColor(speedChanged ? theme.primary : theme.ink);
        enable(speed, canSpeed);
    }

    /** The bar and its times; nothing moves under a finger on the bar. */
    void setProgress(long positionMs, long durationMs, String left, String right) {
        this.durationMs = Math.max(0, durationMs);
        bar.setEnabled(durationMs > 0);
        if (scrubbing) return;
        bar.setProgress(durationMs > 0 ? (int) Math.min(1000, Math.max(0, positionMs) * 1000 / durationMs) : 0);
        elapsed.setText(left);
        remaining.setText(right);
    }

    /** The status line's words and colour ("" hides it, and its room goes back to the text). */
    void setStatus(CharSequence words, int color) {
        boolean has = words != null && words.length() > 0;
        if (has) {
            if (!words.toString().contentEquals(status.getText())) status.setText(words);
            status.setContentDescription(words);
            status.setTextColor(color);
        }
        int want = has ? View.VISIBLE : View.GONE;
        if (status.getVisibility() != want) status.setVisibility(want);
    }

    /** The cover in the corner button (the playing item's art, or the open book when it has none). */
    void setCover(Drawable d) {
        if (d == null) {
            cover.setImageResource(R.drawable.dayside_np_text);   // a text item with no cover: the open book
            if (theme != null) cover.setImageTintList(ColorStateList.valueOf(theme.inkMuted));
        } else {
            cover.setImageTintList(null);
            cover.setImageDrawable(d);
        }
    }

    void setTheme(DaysideTheme t) {
        theme = t;
        t.style(elapsed, DaysideTheme.Type.CAPTION, t.inkMuted, false);
        t.style(remaining, DaysideTheme.Type.CAPTION, t.inkMuted, false);
        t.style(speed, DaysideTheme.Type.LABEL, t.ink, true);
        t.style(backNumber, DaysideTheme.Type.CAPTION, t.ink, true);
        t.style(forwardNumber, DaysideTheme.Type.CAPTION, t.ink, true);
        bar.setProgressTintList(ColorStateList.valueOf(t.primary));
        bar.setThumbTintList(ColorStateList.valueOf(t.primary));
        bar.setProgressBackgroundTintList(ColorStateList.valueOf(t.outline));
        for (ImageButton b : new ImageButton[] { back, forward, prev, next }) b.setImageTintList(ColorStateList.valueOf(t.ink));
        // The deck's disc: the cover's color, the glyph readable on it.
        int disc = ThemeColors.mix(t.background, t.primary, t.dark ? 0.55 : 0.85);
        play.setImageTintList(ColorStateList.valueOf(ThemeColors.readableOn(disc)));
        play.setBackground(DaysideTheme.round(disc, dp(32)));
        for (ImageButton b : new ImageButton[] { back, forward, prev, next }) b.setBackground(t.pressable(null));
        speed.setBackground(t.pressable(DaysideTheme.round(0x00000000, dp(24))));
        cover.setBackground(t.round(t.tile, DaysideTheme.Radius.SMALL));
    }

    boolean hymn() { return hymn; }

    private static void enable(View v, boolean on) {
        v.setEnabled(on);
        v.setAlpha(on ? 1f : 0.3f);
        if (v instanceof android.view.ViewGroup) {
            android.view.ViewGroup g = (android.view.ViewGroup) v;
            for (int i = 0; i < g.getChildCount(); i++) g.getChildAt(i).setEnabled(on);
        }
    }

    private int dp(int v) { return Math.round(v * getResources().getDisplayMetrics().density); }
}
