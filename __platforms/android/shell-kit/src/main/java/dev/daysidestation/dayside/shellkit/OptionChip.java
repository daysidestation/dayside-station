package dev.daysidestation.dayside.shellkit;

import android.content.Context;
import android.view.Gravity;
import android.widget.TextView;

import dev.daysidestation.dayside.shellkit.DaysideTheme.Type;

import java.util.function.Consumer;

/**
 * An on/off option as a chip (phone 387: the playback options' Shuffle and Audio only, two chips on one line in
 * place of two switch rows). Outlined when off; the accent's tint and a check when on. 40 dp tall in a 48 dp
 * target. TalkBack reads it as a switch.
 */
public final class OptionChip extends TextView {
    private final String words;
    private final DaysideTheme t;
    private boolean on;

    public OptionChip(Context c, DaysideTheme t, String words, boolean on, Consumer<Boolean> changed) {
        super(c);
        this.words = words;
        this.t = t;
        float d = c.getResources().getDisplayMetrics().density;
        t.style(this, Type.BODY, t.ink, false);
        setTextSize(android.util.TypedValue.COMPLEX_UNIT_SP, PlayWords.SECONDARY_SP);
        setGravity(Gravity.CENTER);
        setSingleLine(true);
        setMinHeight(Math.round(40 * d));
        setPaddingRelative(Math.round(14 * d), 0, Math.round(14 * d), 0);
        setClickable(true);
        setFocusable(true);
        set(on);
        setOnClickListener(v -> { set(!this.on); changed.accept(this.on); });
    }

    public void set(boolean on) {
        this.on = on;
        float d = getResources().getDisplayMetrics().density;
        setText(on ? "✓ " + words : words);
        android.graphics.drawable.GradientDrawable g = new android.graphics.drawable.GradientDrawable();
        g.setCornerRadius(8 * d);
        g.setColor(on ? DaysideTheme.withAlpha(t.primary, 0x29) : 0);
        g.setStroke(Math.round(d), on ? t.primary : DaysideTheme.withAlpha(t.ink, 0x3D));
        setBackground(g);
        setTextColor(on ? t.primary : t.ink);
        if (android.os.Build.VERSION.SDK_INT >= 30) setStateDescription(on ? "On" : "Off");
    }

    public boolean on() { return on; }

    @Override public CharSequence getAccessibilityClassName() { return android.widget.Switch.class.getName(); }
}
