package dev.daysidestation.dayside.shellkit;

import android.content.Context;
import android.content.res.ColorStateList;
import android.widget.Switch;

/**
 * The standard on/off switch (D11), tinted from the theme: the accent when on (a selected
 * state, rule 4), muted when off. Used by the phone's sheets and This device.
 */
public final class Toggle {
    private Toggle() { }

    public static Switch create(Context context, boolean on, String label) {
        DaysideTheme t = DaysideTheme.of(context);
        Switch s = new Switch(context);
        s.setChecked(on);
        s.setContentDescription(label);
        s.setThumbTintList(new ColorStateList(new int[][] { { android.R.attr.state_checked }, {} }, new int[] { t.primary, t.inkMuted }));
        s.setTrackTintList(new ColorStateList(new int[][] { { android.R.attr.state_checked }, {} },
                new int[] { DaysideTheme.withAlpha(t.primary, 0x66), t.track }));
        return s;
    }
}
