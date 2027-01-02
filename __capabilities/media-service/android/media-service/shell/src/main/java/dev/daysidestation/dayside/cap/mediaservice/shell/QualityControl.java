package dev.daysidestation.dayside.cap.mediaservice.shell;

import dev.daysidestation.dayside.shellkit.OptionChip;

import android.app.Activity;
import android.view.Gravity;
import android.view.View;
import android.widget.LinearLayout;
import android.widget.TextView;

import dev.daysidestation.dayside.shellkit.BottomSheet;
import dev.daysidestation.dayside.shellkit.DaysideTheme;
import dev.daysidestation.dayside.shellkit.DaysideTheme.Type;
import dev.daysidestation.dayside.shellkit.NotchSlider;

import java.util.List;
import java.util.function.Consumer;

/**
 * The one quality control (phone 376; its one row phone 387, QualityScale): a notched scale, Auto first then the
 * item's rungs low to high, each labelled under the track; one line of state under it ("Auto · playing 1080p now");
 * Audio only as a chip ({@link #audioChip}) when the item offers it. No Auto switch, no second row. Used by the
 * playback options sheet and, in {@link #sheet}, by Now playing's Quality. A change is saved at once ({@code save},
 * the stored id: "auto", "720", "audio"). There is no other quality control.
 */
final class QualityControl {
    /** The scale and its state line, full width; null when the item offers no fixed rung. */
    final View box;
    /** Audio only, a chip; null when the item does not offer it. */
    final OptionChip audioChip;

    QualityControl(Activity a, DaysideTheme t, List<String> offered, String stored, String live, Consumer<String> save) {
        float d = a.getResources().getDisplayMetrics().density;
        List<String> stops = QualityScale.stops(offered);
        HowSheet.Quality q = HowSheet.Quality.from(stored);
        String playing = live == null ? "" : live;
        if (stops.isEmpty()) { box = null; audioChip = null; return; }
        LinearLayout column = new LinearLayout(a);
        column.setOrientation(LinearLayout.VERTICAL);
        NotchSlider scale = new NotchSlider(a);
        TextView state = t.text(a, "", Type.LABEL, t.inkMuted, false);
        state.setTextSize(android.util.TypedValue.COMPLEX_UNIT_SP, ItemPage.META_SP);
        state.setSingleLine(true);
        column.addView(scale, new LinearLayout.LayoutParams(-1, -2));
        LinearLayout.LayoutParams sl = new LinearLayout.LayoutParams(-1, -2);
        sl.setMarginStart(Math.round(NotchSlider.INSET_DP * d));
        column.addView(state, sl);
        box = column;
        OptionChip[] audio = new OptionChip[1];
        Runnable paint = () -> {
            scale.setEnabled(!q.audioOnly);
            scale.show(QualityScale.index(stops, q));
            state.setText(QualityScale.state(q, playing, stops));
            if (audio[0] != null) audio[0].set(q.audioOnly);
        };
        Runnable saved = () -> { save.accept(q.stored()); paint.run(); };
        // No value over the thumb: the labels under it and the state line say it once.
        scale.notches(stops.size(), QualityScale.index(stops, q))
                .scale(null, QualityScale.labels(stops), -1)
                .noValueRow()
                .spoken(i -> QualityScale.spoken(stops, i, q, playing))
                .onPick(i -> { QualityScale.pick(q, stops, i); saved.run(); });
        dev.daysidestation.dayside.shellkit.UiTelemetry.tag(scale, "quality.slider");
        if (HowSheet.offersAudio(offered)) {
            audio[0] = new OptionChip(a, t, "Audio only", q.audioOnly, on -> { q.audio(on); saved.run(); });
            audio[0].setContentDescription("Audio only. Saves data, the screen can stay off");
            dev.daysidestation.dayside.shellkit.UiTelemetry.tag(audio[0], "quality.audio-only");
        }
        audioChip = audio[0];
        paint.run();
    }

    /**
     * The control in a sheet: its title once, the scale and its state, Audio only, then one scope line
     * ({@code note}: "Remembered for this show", or the reason it plays lower; "" for none).
     */
    static void sheet(Activity a, String note, List<String> offered, String stored, String live, Consumer<String> save) {
        BottomSheet sheet = new BottomSheet(a);
        DaysideTheme t = sheet.theme();
        float d = a.getResources().getDisplayMetrics().density;
        int side = Math.round(16 * d);
        LinearLayout body = sheet.body();
        body.setPadding(0, 0, 0, Math.round(8 * d));
        TextView heading = t.text(a, "Quality", Type.TITLE, t.ink, true);
        if (android.os.Build.VERSION.SDK_INT >= 28) heading.setAccessibilityHeading(true);
        heading.setMinHeight(Math.round(HowSheet.TITLE_DP * d));
        heading.setGravity(Gravity.CENTER_VERTICAL);
        heading.setPaddingRelative(side, 0, side, 0);
        body.addView(heading, new LinearLayout.LayoutParams(-1, -2));
        QualityControl c = new QualityControl(a, t, offered, stored, live, save);
        if (c.box != null) {
            c.box.setPaddingRelative(side - Math.round(NotchSlider.INSET_DP * d), 0, side - Math.round(NotchSlider.INSET_DP * d), 0);
            body.addView(c.box, new LinearLayout.LayoutParams(-1, -2));
        }
        if (c.audioChip != null) {
            LinearLayout chips = new LinearLayout(a);
            chips.setPaddingRelative(side, Math.round(8 * d), side, 0);
            chips.addView(c.audioChip, new LinearLayout.LayoutParams(-2, -2));
            body.addView(chips, new LinearLayout.LayoutParams(-1, -2));
        }
        if (note != null && !note.isEmpty()) {
            TextView scope = t.text(a, note, Type.CAPTION, t.inkMuted, false);
            scope.setPaddingRelative(side, Math.round(8 * d), side, Math.round(4 * d));
            body.addView(scope, new LinearLayout.LayoutParams(-1, -2));
        }
        sheet.show();
    }
}
