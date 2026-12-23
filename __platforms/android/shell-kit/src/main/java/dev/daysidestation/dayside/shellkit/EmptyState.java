package dev.daysidestation.dayside.shellkit;

import android.content.Context;
import android.content.res.ColorStateList;
import android.view.Gravity;
import android.view.View;
import android.widget.ImageView;
import android.widget.LinearLayout;
import android.widget.TextView;

import dev.daysidestation.dayside.shellkit.DaysideTheme.Type;

/** A screen with nothing to show yet: a round icon, one line, and at most one thing to do, in the middle of the page. */
public final class EmptyState extends LinearLayout {
    public EmptyState(Context context, DaysideTheme t, int drawable, String text, String action, Runnable run) {
        super(context);
        setOrientation(VERTICAL);
        setGravity(Gravity.CENTER);
        setMinimumHeight(getResources().getDisplayMetrics().heightPixels * 3 / 5);
        int pad = Space.px(context, Space.XL);
        setPadding(pad, pad, pad, pad);
        ImageView icon = new ImageView(context);
        icon.setImageResource(drawable);
        icon.setImageTintList(ColorStateList.valueOf(t.inkMuted));
        icon.setScaleType(ImageView.ScaleType.FIT_CENTER);
        int in = Space.px(context, 20), side = Space.px(context, 72);
        icon.setPadding(in, in, in, in);
        icon.setBackground(DaysideTheme.round(t.surfaceVariant, side / 2f));
        icon.setImportantForAccessibility(IMPORTANT_FOR_ACCESSIBILITY_NO);
        addView(icon, new LayoutParams(side, side));
        TextView words = t.text(context, text, Type.BODY, t.inkMuted, false);
        words.setGravity(Gravity.CENTER);
        words.setPadding(0, Space.px(context, Space.L), 0, 0);
        words.setAccessibilityLiveRegion(View.ACCESSIBILITY_LIVE_REGION_POLITE);
        addView(words, new LayoutParams(-2, -2));
        if (action != null) {
            TextView button = Buttons.text(context, action);
            button.setOnClickListener(v -> run.run());
            LayoutParams lp = new LayoutParams(-2, -2);
            lp.topMargin = Space.px(context, Space.S);
            addView(button, lp);
        }
    }
}
