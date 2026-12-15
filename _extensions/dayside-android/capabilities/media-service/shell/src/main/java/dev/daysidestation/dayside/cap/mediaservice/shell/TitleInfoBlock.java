package dev.daysidestation.dayside.cap.mediaservice.shell;

import android.content.Context;
import android.graphics.Bitmap;
import android.text.TextUtils;
import android.util.TypedValue;
import android.view.Gravity;
import android.view.View;
import android.widget.ImageView;
import android.widget.LinearLayout;
import android.widget.TextView;

import dev.daysidestation.dayside.shellkit.DaysideTheme;
import dev.daysidestation.dayside.shellkit.DaysideTheme.Type;
import dev.daysidestation.dayside.shellkit.UiTelemetry;

/**
 * Now playing's info block for a video in one column (phone 387; its words are {@link TitleInfo}'s): in the room
 * between the title block and the status slot, which the bar's anchoring at the bottom leaves. A clip's channel and
 * day; a film's poster beside its description and credits; an episode's description and its up-next row. It fills
 * what is measured ({@link #fit}) and is GONE when it has nothing (no placeholder lines).
 */
final class TitleInfoBlock extends LinearLayout {
    interface Actions {
        /** The description tapped: the item's page. */
        void openPage();
        /** Up next tapped: play it. */
        void playNext();
        /** Up next held: the queue. */
        void openQueue();
    }

    static final int ROW_DP = 28, UP_NEXT_DP = 48;

    private final float d;
    private final TextView meta, description, credits, upNext;
    private final ImageView poster;
    private final LinearLayout words;
    private TitleInfo info = TitleInfo.NONE;
    private String posterShown = "";

    TitleInfoBlock(Context c, Actions actions) {
        super(c);
        d = c.getResources().getDisplayMetrics().density;
        setOrientation(VERTICAL);
        setVisibility(GONE);
        meta = line(1);
        addView(meta, new LayoutParams(-1, dp(ROW_DP)));
        LinearLayout middle = new LinearLayout(c);
        middle.setOrientation(HORIZONTAL);
        poster = new ImageView(c);
        poster.setScaleType(ImageView.ScaleType.CENTER_CROP);
        poster.setImportantForAccessibility(IMPORTANT_FOR_ACCESSIBILITY_NO);
        poster.setVisibility(GONE);
        // 2:3, the block's full height, square corners (fit sizes it).
        LayoutParams pl = new LayoutParams(0, 0);
        pl.setMarginEnd(dp(12));
        middle.addView(poster, pl);
        words = new LinearLayout(c);
        words.setOrientation(VERTICAL);
        description = line(2);
        description.setOnClickListener(v -> actions.openPage());
        UiTelemetry.tag(description, "player.description");
        words.addView(description, new LayoutParams(-1, -2));
        credits = line(1);
        words.addView(credits, new LayoutParams(-1, dp(ROW_DP)));
        middle.addView(words, new LayoutParams(0, -2, 1f));
        addView(middle, new LayoutParams(-1, -2));
        upNext = line(1);
        upNext.setOnClickListener(v -> actions.playNext());
        upNext.setOnLongClickListener(v -> { actions.openQueue(); return true; });
        UiTelemetry.tag(upNext, "player.up-next");
        addView(upNext, new LayoutParams(-1, dp(UP_NEXT_DP)));
    }

    private int dp(int v) { return Math.round(v * d); }

    private TextView line(int lines) {
        TextView t = new TextView(getContext());
        t.setGravity(Gravity.START | Gravity.CENTER_VERTICAL);
        t.setMaxLines(lines);
        t.setEllipsize(TextUtils.TruncateAt.END);
        t.setVisibility(GONE);
        return t;
    }

    /** The theme's colours and the frame's sizes: the description as the old one was, the rows as meta. */
    void style(DaysideTheme t) {
        t.style(description, Type.BODY, t.inkMuted, false);
        description.setTextSize(TypedValue.COMPLEX_UNIT_SP, NowPlayingFrame.SECONDARY_SP);
        for (TextView v : new TextView[] { meta, credits }) {
            t.style(v, Type.LABEL, t.inkMuted, false);
            v.setTextSize(TypedValue.COMPLEX_UNIT_SP, NowPlayingFrame.META_SP);
        }
        t.style(upNext, Type.BODY, t.ink, false);
        upNext.setTextSize(TypedValue.COMPLEX_UNIT_SP, NowPlayingFrame.SECONDARY_SP);
        upNext.setBackground(t.pressable(null));
    }

    /** The words now (the about landed, the next item changed). */
    void bind(TitleInfo i) {
        info = i == null ? TitleInfo.NONE : i;
        if (!TextUtils.equals(meta.getText(), info.meta)) meta.setText(info.meta);
        if (!TextUtils.equals(description.getText(), info.description)) description.setText(info.description);
        if (!TextUtils.equals(credits.getText(), info.credits)) credits.setText(info.credits);
        if (!TextUtils.equals(upNext.getText(), info.upNext)) upNext.setText(info.upNext);
        upNext.setContentDescription(info.upNext.isEmpty() ? null : info.upNext + ". Double-tap to play it; hold for the queue");
        if (!info.poster.equals(posterShown)) { posterShown = info.poster; poster.setImageBitmap(null); }
    }

    /** The poster's picture, once loaded for {@code url} (dropped when the item moved on). */
    void poster(String url, Bitmap b) { if (url.equals(posterShown)) poster.setImageBitmap(b); }

    String posterUrl() { return info.poster; }

    /** Shows what fits {@code availablePx} (TitleInfo.fit); GONE when nothing does. Sets lines and visibility only. */
    TitleInfo.Fit fit(int availablePx) {
        int line = description.getLineHeight();
        TitleInfo.Fit f = TitleInfo.fit(info, availablePx, dp(ROW_DP), dp(UP_NEXT_DP), line);
        show(meta, f.meta);
        show(credits, f.credits);
        show(upNext, f.upNext);
        if (f.poster()) {
            LayoutParams pl = (LayoutParams) poster.getLayoutParams();
            int w = f.posterPx * 2 / 3;
            if (pl.height != f.posterPx || pl.width != w) { pl.height = f.posterPx; pl.width = w; poster.setLayoutParams(pl); }
        }
        show(poster, f.poster());
        if (f.lines > 0 && description.getMaxLines() != f.lines) description.setMaxLines(f.lines);
        show(description, f.lines > 0);
        show(this, f.any());
        return f;
    }

    private static void show(View v, boolean on) {
        int want = on ? VISIBLE : GONE;
        if (v.getVisibility() != want) v.setVisibility(want);
    }

    /** What the frame log reports: the rows shown and the description's lines. */
    String describe() {
        return getVisibility() != VISIBLE ? "none" : (meta.getVisibility() == VISIBLE ? "meta " : "") + (poster.getVisibility() == VISIBLE ? "poster " : "")
                + (description.getVisibility() == VISIBLE ? "description " + description.getMaxLines() + " " : "")
                + (credits.getVisibility() == VISIBLE ? "credits " : "") + (upNext.getVisibility() == VISIBLE ? "upNext" : "");
    }
}
