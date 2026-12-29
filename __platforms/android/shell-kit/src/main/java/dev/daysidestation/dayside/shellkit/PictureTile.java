package dev.daysidestation.dayside.shellkit;

import android.content.Context;
import android.content.res.ColorStateList;
import android.graphics.Bitmap;
import android.text.TextUtils;
import android.view.Gravity;
import android.widget.FrameLayout;
import android.widget.ImageView;
import android.widget.LinearLayout;
import android.widget.TextView;

import dev.daysidestation.dayside.shellkit.DaysideTheme.Radius;
import dev.daysidestation.dayside.shellkit.DaysideTheme.Type;

/** One cell of a two-column list: a cover or a round face at the start, its name and a fact or two beside it, one to a line. One button to TalkBack. */
public final class PictureTile extends FrameLayout {
    private static final int PICTURE_DP = 56;
    private final ImageView cover;
    private final TextView title;

    public PictureTile(Context context, DaysideTheme t, int fallback, boolean round, String name, String more) {
        super(context);
        int gap = Space.px(context, Space.XS), pad = Space.px(context, Space.S), side = Space.px(context, PICTURE_DP);
        setPadding(gap, gap, gap, gap);
        LinearLayout card = new LinearLayout(context);
        card.setGravity(Gravity.CENTER_VERTICAL);
        card.setPaddingRelative(pad, pad, pad, pad);
        card.setBackground(t.pressable(t.round(t.surface, Radius.MEDIUM)));
        card.setDuplicateParentStateEnabled(true);
        setClickable(true);
        setFocusable(true);
        setContentDescription(more.isEmpty() ? name : name + ", " + more.replace("\n", ", "));
        cover = new ImageView(context);
        cover.setImageResource(fallback);
        cover.setImageTintList(ColorStateList.valueOf(t.inkMuted));
        cover.setScaleType(ImageView.ScaleType.CENTER);
        cover.setBackground(round ? DaysideTheme.round(t.surfaceVariant, side / 2f) : t.round(t.surfaceVariant, Radius.SMALL));
        cover.setClipToOutline(true);
        LinearLayout.LayoutParams coverLp = new LinearLayout.LayoutParams(side, side);
        coverLp.setMarginEnd(pad);
        card.addView(cover, coverLp);
        LinearLayout words = new LinearLayout(context);
        words.setOrientation(LinearLayout.VERTICAL);
        title = line(t.text(context, name, Type.LABEL, t.ink, true), 2);
        words.addView(title);
        if (!more.isEmpty()) for (String fact : more.split("\n")) words.addView(line(t.text(context, fact, Type.CAPTION, t.inkMuted, false), 1));
        card.addView(words, new LinearLayout.LayoutParams(0, -2, 1));
        card.setImportantForAccessibility(IMPORTANT_FOR_ACCESSIBILITY_NO_HIDE_DESCENDANTS);
        addView(card, new LayoutParams(-1, -1));
    }

    /** For names that are sentences (an article's): up to this many lines, instead of two. */
    public void nameLines(int most) { title.setMaxLines(most); }

    public void picture(Bitmap image) {
        cover.setImageTintList(null);
        cover.setScaleType(ImageView.ScaleType.CENTER_CROP);
        cover.setImageBitmap(image);
    }

    private static TextView line(TextView view, int most) {
        view.setMaxLines(most);
        view.setEllipsize(TextUtils.TruncateAt.END);
        return view;
    }
}
