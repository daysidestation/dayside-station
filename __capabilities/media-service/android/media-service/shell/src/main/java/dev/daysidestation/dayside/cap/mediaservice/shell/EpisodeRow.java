package dev.daysidestation.dayside.cap.mediaservice.shell;

import android.content.Context;
import android.view.Gravity;
import android.view.View;
import android.widget.FrameLayout;
import android.widget.ImageView;
import android.widget.TextView;

import dev.daysidestation.dayside.shellkit.DaysideTheme;
import dev.daysidestation.dayside.shellkit.DaysideTheme.Type;

/**
 * The episode row's picture, shared by a season's list (BrowseActivity.mediaRow) and the queue (QueueStage):
 * the still at its slot's shape with 4 dp corners, the number badge top-left ("12"), the length or state
 * bottom-right ("32 min", "5 min left", "✓ 32 min"), and the place as a 2 dp accent line along its foot.
 * Badges are 12 sp white on black at 65 %, 4 dp in (ItemPage's measures).
 */
final class EpisodeRow {
    private EpisodeRow() { }

    /** The ground a fitted picture sits on: the still's own black, never the page's colour. */
    static final int FIT_GROUND = 0xff000000;

    /**
     * Whether a picture served for a still is a poster, taller than wide (phone 390: Silly Symphony's 75
     * episodes each came as the show's 680 × 1000 poster). A still slot centre-crops a still; a poster
     * cropped to 16:9 is a band of its middle, so it is fitted whole instead.
     */
    static boolean portrait(int w, int h) { return w > 0 && h > w; }

    /**
     * {@code b} into a still slot: a still fills it (CENTER_CROP); a poster is fitted whole on black
     * (FIT_CENTER), the number and length badges standing either side of it. True when it was fitted.
     */
    static boolean show(ImageView into, android.graphics.Bitmap b) {
        boolean fit = b != null && portrait(b.getWidth(), b.getHeight());
        into.setScaleType(fit ? ImageView.ScaleType.FIT_CENTER : ImageView.ScaleType.CENTER_CROP);
        into.setBackgroundColor(fit ? FIT_GROUND : 0);
        into.setImageBitmap(b);
        return fit;
    }

    private static int dp(Context c, int v) { return Math.round(v * c.getResources().getDisplayMetrics().density); }

    /**
     * The still, {@code wDp} × {@code hDp}, holding {@code thumb} (CENTER_CROP). {@code done}: the place along
     * its foot (0 for none); {@code corner}: the bottom-right badge ("" for none); {@code number}: the top-left
     * badge (0 for none).
     */
    static FrameLayout still(Context c, DaysideTheme t, int wDp, float done, String corner, int number, ImageView thumb) {
        FrameLayout still = new FrameLayout(c);
        still.setBackground(DaysideTheme.round(t.surface, dp(c, ItemPage.THUMB_RADIUS_DP)));
        still.setClipToOutline(true);
        still.setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_NO);
        thumb.setScaleType(ImageView.ScaleType.CENTER_CROP);
        still.addView(thumb, new FrameLayout.LayoutParams(-1, -1));
        if (done > 0) {
            View track = new View(c);
            track.setBackgroundColor(DaysideTheme.withAlpha(0xffffffff, 0x4d));
            still.addView(track, new FrameLayout.LayoutParams(-1, dp(c, ItemPage.THUMB_PROGRESS_DP), Gravity.BOTTOM));
            View fill = new View(c);
            fill.setBackgroundColor(t.primary);
            still.addView(fill, new FrameLayout.LayoutParams(Math.round(dp(c, wDp) * Math.min(1f, done)),
                    dp(c, ItemPage.THUMB_PROGRESS_DP), Gravity.BOTTOM | Gravity.START));
        }
        if (corner != null && !corner.isEmpty()) still.addView(badge(c, t, corner), badgeAt(c, Gravity.BOTTOM | Gravity.END));
        if (number > 0) still.addView(badge(c, t, String.valueOf(number)), badgeAt(c, Gravity.TOP | Gravity.START));
        return still;
    }

    /** A badge on a still: 12 sp white on black at 65 %, read with the row's words (not a stop of its own). */
    static TextView badge(Context c, DaysideTheme t, String words) {
        TextView badge = t.text(c, words, Type.LABEL, 0xffffffff, false);
        badge.setTextSize(android.util.TypedValue.COMPLEX_UNIT_SP, ItemPage.BADGE_SP);
        badge.setBackground(DaysideTheme.round(ItemPage.BADGE_FILL, dp(c, ItemPage.BADGE_RADIUS_DP)));
        badge.setPadding(dp(c, 4), 0, dp(c, 4), 0);
        badge.setMaxLines(1);
        badge.setIncludeFontPadding(false);
        badge.setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_NO);
        return badge;
    }

    static FrameLayout.LayoutParams badgeAt(Context c, int gravity) {
        FrameLayout.LayoutParams lp = new FrameLayout.LayoutParams(-2, -2, gravity);
        int in = dp(c, ItemPage.BADGE_INSET_DP);
        lp.setMargins(in, in, in, in);
        return lp;
    }
}
