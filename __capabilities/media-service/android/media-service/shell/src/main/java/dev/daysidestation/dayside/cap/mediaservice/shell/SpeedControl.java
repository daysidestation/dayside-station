package dev.daysidestation.dayside.cap.mediaservice.shell;

import android.app.Activity;
import android.view.Gravity;
import android.view.View;
import android.widget.LinearLayout;
import android.widget.TextView;

import dev.daysidestation.dayside.shellkit.BottomSheet;
import dev.daysidestation.dayside.shellkit.DaysideTheme;
import dev.daysidestation.dayside.shellkit.DaysideTheme.Type;
import dev.daysidestation.dayside.shellkit.NotchSlider;

import java.util.function.Consumer;

/**
 * The one speed control (phone 376; its scale phone 386): the notched slider of SpeedScale's stops, 0.5× to 3× on a
 * log track, labels under the notches, the value over the thumb (a rate between stops puts the thumb on the nearest
 * and the value says its own). Used by the playback options sheet's Speed row and, in
 * {@link #sheet}, by Now playing's speed slot and a book page's Speed action, with one scope line under it from the
 * lexicon ({@link SpeedSteps#scopeLine}). There is no other speed control.
 */
final class SpeedControl {
    final LinearLayout view;
    private final DaysideTheme t;
    private final NotchSlider slider;
    private float rate;

    SpeedControl(Activity a, DaysideTheme t, float rate, Consumer<Float> apply) {
        this.t = t;
        this.rate = LongForm.clampSpeed(rate);
        view = new LinearLayout(a);
        view.setOrientation(LinearLayout.VERTICAL);
        slider = new NotchSlider(a);
        // The log scale (SpeedScale): 0.5× to 3×, 1× at about 39 % with a heavier tick, labels under the track,
        // the value over the thumb (phone 386: the value sat apart at the right edge; the browse sheet had no labels).
        slider.notches(HowSheet.SPEEDS.length, HowSheet.speedNotch(this.rate))
                .scale(SpeedScale.positions(), SpeedScale.labels(), SpeedScale.normal())
                .spoken(i -> HowSheet.speedSpoken(i == HowSheet.speedNotch(this.rate) ? this.rate : HowSheet.SPEEDS[i]))
                .onPick(i -> {
                    this.rate = HowSheet.SPEEDS[i];
                    draw();
                    apply.accept(this.rate);
                });
        dev.daysidestation.dayside.shellkit.UiTelemetry.tag(slider, "speed.slider");
        view.addView(slider, new LinearLayout.LayoutParams(-1, -2));
        draw();
    }

    /** Each labelled stop's caption ("0.5×", "1×", "1.5×", "2×", "3×"; null for a dot). */
    static String[] captionWords() { return SpeedScale.labels(); }

    /** The rate changed elsewhere (another player, home's answer): the thumb and the label follow, nothing applied. */
    void show(float r) {
        rate = LongForm.clampSpeed(r);
        draw();
    }

    float rate() { return rate; }

    private void draw() {
        slider.value(HowSheet.speedValue(rate));
        slider.show(HowSheet.speedNotch(rate));
    }

    /** The control in a compact sheet over {@code anchor}: "Speed", the control, and the scope line ("" for none). */
    static Sheet sheet(Activity a, View anchor, float rate, String scopeLine, Consumer<Float> apply) {
        return new Sheet(a, anchor, rate, scopeLine, apply);
    }

    static final class Sheet {
        private final BottomSheet sheet;
        final SpeedControl control;

        private Sheet(Activity a, View anchor, float rate, String scopeLine, Consumer<Float> apply) {
            sheet = new BottomSheet(a);
            if (anchor != null) sheet.anchorAbove(anchor);
            DaysideTheme t = sheet.theme();
            float d = a.getResources().getDisplayMetrics().density;
            LinearLayout body = sheet.body();
            body.setPadding(Math.round(16 * d), 0, Math.round(16 * d), Math.round(8 * d));
            TextView heading = t.text(a, "Speed", Type.TITLE, t.ink, true);
            if (android.os.Build.VERSION.SDK_INT >= 28) heading.setAccessibilityHeading(true);
            heading.setMinHeight(Math.round(HowSheet.TITLE_DP * d));
            heading.setGravity(Gravity.CENTER_VERTICAL);
            body.addView(heading, new LinearLayout.LayoutParams(-1, -2));
            control = new SpeedControl(a, t, rate, apply);
            body.addView(control.view, new LinearLayout.LayoutParams(-1, -2));
            if (scopeLine != null && !scopeLine.isEmpty()) {
                TextView scope = t.text(a, scopeLine, Type.CAPTION, t.inkMuted, false);
                scope.setPadding(0, Math.round(4 * d), 0, Math.round(4 * d));
                body.addView(scope, new LinearLayout.LayoutParams(-1, -2));
            }
            sheet.show();
        }

        void dismiss() { sheet.dismiss(); }

        /** Runs when the sheet closes (a page redraws its Speed label then, not on every step). */
        Sheet onClose(Runnable r) { sheet.onDismiss(r); return this; }
    }
}
