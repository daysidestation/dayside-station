package dev.daysidestation.dayside.cap.mediaservice.shell;

import android.app.Activity;
import android.content.res.ColorStateList;
import android.graphics.drawable.Drawable;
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
 * The one device chip (2026-12-11): the device's kind icon, its short name ("This phone", "Office") and ▾, in
 * PlayButton's measures. The detail pages' play button ends with it (WHERE), Now playing's header starts with
 * it (the view switcher) and its bottom row ends with it (WHERE, "Move to…"). Never below a 48 dp target.
 */
final class WhereChip {
    final LinearLayout root;
    final ImageView icon;
    final TextView name;
    final TextView caret;

    private WhereChip(LinearLayout root, ImageView icon, TextView name, TextView caret) {
        this.root = root;
        this.icon = icon;
        this.name = name;
        this.caret = caret;
    }

    /**
     * @param fill the chip's own fill (null: none, the row's surface shows through)
     * @param tag  its telemetry tag
     */
    static WhereChip build(Activity a, DaysideTheme t, int ink, Drawable fill, String tag) {
        float d = a.getResources().getDisplayMetrics().density;
        LinearLayout root = new LinearLayout(a);
        root.setGravity(Gravity.CENTER);
        root.setMinimumWidth(Math.round(PlayButton.CHIP_MIN_DP * d));
        root.setMinimumHeight(Math.round(PlayButton.CHIP_MIN_DP * d));
        root.setBackground(t.pressable(fill));
        int pad = Math.round(PlayButton.CHIP_PAD_DP * d);
        root.setPaddingRelative(pad, 0, pad, 0);
        ImageView icon = new ImageView(a);
        icon.setImageTintList(ColorStateList.valueOf(ink));
        icon.setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_NO);
        int iconPx = Math.round(PlayButton.ICON_DP * d);
        root.addView(icon, new LinearLayout.LayoutParams(iconPx, iconPx));
        TextView name = t.text(a, "", Type.LABEL, ink, true);
        name.setTextSize(TypedValue.COMPLEX_UNIT_SP, ItemPage.META_SP);
        name.setSingleLine(true);
        name.setEllipsize(android.text.TextUtils.TruncateAt.END);
        LinearLayout.LayoutParams nameLp = new LinearLayout.LayoutParams(-2, -2);
        nameLp.setMarginStart(Math.round(PlayButton.ICON_GAP_DP * d));
        root.addView(name, nameLp);
        TextView caret = t.text(a, "▾", Type.LABEL, ink, false);
        caret.setTextSize(TypedValue.COMPLEX_UNIT_SP, ItemPage.SECONDARY_SP);
        caret.setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_NO);
        caret.setGravity(Gravity.CENTER);
        root.addView(caret, new LinearLayout.LayoutParams(Math.round(PlayButton.CARET_DP * d), -2));
        UiTelemetry.tag(root, tag);
        return new WhereChip(root, icon, name, caret);
    }

    /** The device: its kind's icon, the words ("" for the icon alone) and what TalkBack reads. */
    void set(int iconRes, String words, String spoken) {
        icon.setImageResource(iconRes);
        String w = words == null ? "" : words;
        if (!w.contentEquals(name.getText())) name.setText(w);
        name.setVisibility(w.isEmpty() ? View.GONE : View.VISIBLE);
        root.setContentDescription(spoken);
    }

    /** The ink of the icon, the name and the mark. */
    void ink(int ink) {
        icon.setImageTintList(ColorStateList.valueOf(ink));
        name.setTextColor(ink);
        caret.setTextColor(ink);
    }
}
