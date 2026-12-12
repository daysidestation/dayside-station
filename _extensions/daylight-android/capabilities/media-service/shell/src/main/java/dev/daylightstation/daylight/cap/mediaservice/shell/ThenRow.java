package dev.daylightstation.daylight.cap.mediaservice.shell;

import android.content.Context;
import android.text.TextUtils;
import android.util.TypedValue;
import android.view.Gravity;
import android.view.View;
import android.widget.LinearLayout;
import android.widget.Switch;
import android.widget.TextView;

import dev.daylightstation.daylight.shellkit.DaylightTheme;
import dev.daylightstation.daylight.shellkit.DaylightTheme.Type;
import dev.daylightstation.daylight.shellkit.Toggle;
import dev.daylightstation.daylight.shellkit.UiTelemetry;

/**
 * Now playing's play-through row (Autoplay, phone 389): "Then: E38 · Old King Cole" with a switch, "Then: stop" when
 * off. One line; the whole row is the target (48 dp tall at least) and flips the switch. GONE where it cannot act
 * (a screen) or nothing follows.
 */
final class ThenRow extends LinearLayout {
    interface Flipped { void flipped(boolean on); }

    static final int TARGET_DP = 48;

    private final TextView words;
    private final Switch toggle;
    private boolean on;

    ThenRow(Context c, Flipped flipped) {
        super(c);
        float d = c.getResources().getDisplayMetrics().density;
        setOrientation(HORIZONTAL);
        setGravity(Gravity.CENTER_VERTICAL);
        setMinimumHeight(Math.round(TARGET_DP * d));
        setVisibility(GONE);
        words = new TextView(c);
        words.setSingleLine(true);
        words.setEllipsize(TextUtils.TruncateAt.END);
        words.setImportantForAccessibility(IMPORTANT_FOR_ACCESSIBILITY_NO);
        addView(words, new LayoutParams(0, -2, 1f));
        toggle = Toggle.create(c, true, "");
        // The row is the one target: the switch shows the state, the row takes the tap.
        toggle.setClickable(false);
        toggle.setFocusable(false);
        toggle.setImportantForAccessibility(IMPORTANT_FOR_ACCESSIBILITY_NO);
        LayoutParams tl = new LayoutParams(-2, -2);
        tl.setMarginStart(Math.round(12 * d));
        addView(toggle, tl);
        setClickable(true);
        setOnClickListener(v -> { on = !on; toggle.setChecked(on); flipped.flipped(on); });
        setAccessibilityDelegate(new View.AccessibilityDelegate() {
            @Override public void onInitializeAccessibilityNodeInfo(View host, android.view.accessibility.AccessibilityNodeInfo info) {
                super.onInitializeAccessibilityNodeInfo(host, info);
                info.setClassName(Switch.class.getName());
                info.setCheckable(true);
                info.setChecked(on);
            }
        });
        UiTelemetry.tag(this, "player.then");
    }

    void style(DaylightTheme t) {
        t.style(words, Type.BODY, t.ink, false);
        words.setTextSize(TypedValue.COMPLEX_UNIT_SP, NowPlayingFrame.SECONDARY_SP);
        setBackground(t.pressable(null));
    }

    /** What it says now: shown or GONE, the switch's state, the words. */
    void bind(Autoplay.Slot slot, boolean on, String text) {
        boolean shown = slot == Autoplay.Slot.SHOWN;
        int v = shown ? VISIBLE : slot.takesRoom() ? INVISIBLE : GONE;
        if (getVisibility() != v) setVisibility(v);
        if (!shown) return;
        this.on = on;
        if (toggle.isChecked() != on) toggle.setChecked(on);
        if (!TextUtils.equals(words.getText(), text)) words.setText(text);
        setContentDescription(on ? "Play through. " + text : "Stop after this. " + text);
    }
}
