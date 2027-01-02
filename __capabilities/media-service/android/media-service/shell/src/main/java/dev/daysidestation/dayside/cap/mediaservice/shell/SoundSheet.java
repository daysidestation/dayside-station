package dev.daysidestation.dayside.cap.mediaservice.shell;

import android.app.Activity;
import android.view.Gravity;
import android.view.View;
import android.widget.ImageButton;
import android.widget.LinearLayout;
import android.widget.TextView;

import dev.daysidestation.dayside.shellkit.BottomSheet;
import dev.daysidestation.dayside.shellkit.DaysideTheme;
import dev.daysidestation.dayside.shellkit.DaysideTheme.Type;

import org.json.JSONObject;

import java.util.ArrayList;
import java.util.Collections;
import java.util.List;

/**
 * A screen's Sound sheet (audio-mix §5h): one row per channel the screen advertises, Master first, each with its
 * level, − and + (one step of the screen's grid) and a mute. Never a slider. On a screen whose real volume is
 * hardware ({@code phoneVolume: output}) a Speaker row comes first: home's hardware step, the rail's Vol ± path,
 * with no mute. A refused change says why on the sheet's own status line ({@link #say}).
 *
 * <p>{@link #rows} is the pure part (tested); the sheet draws what it is given and calls {@link Actions}.
 */
final class SoundSheet {
    /** The Speaker row's id (not a mix channel). */
    static final String SPEAKER = "speaker";

    /** One row: a mix channel (or the Speaker), its level (-1 unknown), muted, locked, and whether it has a mute. */
    static final class Row {
        final String channel, label;
        final int level;
        final boolean muted, locked, mutable;
        Row(String channel, String label, int level, boolean muted, boolean locked, boolean mutable) {
            this.channel = channel;
            this.label = label;
            this.level = level;
            this.muted = muted;
            this.locked = locked;
            this.mutable = mutable;
        }
        /** The read-out: "Muted", the level, or a dash while it is not known. */
        String levelText() { return muted ? "Muted" : level < 0 ? "—" : String.valueOf(level); }
        /** The line under the label: "Locked" on a locked channel, else none. */
        String note() { return locked ? "Locked" : null; }
    }

    /** What a press does: one step on a channel (or the Speaker), or a mute toggle. */
    interface Actions {
        void step(String channel, boolean up);
        void toggleMute(String channel);
    }

    /** The rows for a mix view (GET …/mix), the Speaker's level unknown. */
    static List<Row> rows(JSONObject view) { return rows(view, -1); }

    /**
     * The rows for a mix view: the Speaker first on an output screen ({@code speakerLevel}, -1 unknown), then each
     * advertised channel the view holds, Master first. None without a mix.
     */
    static List<Row> rows(JSONObject view, int speakerLevel) {
        DeviceSurface.MixAdvert advert = DeviceSurface.mixAdvert(view);
        JSONObject channels = view == null ? null : view.optJSONObject("channels");
        if (advert == null || channels == null) return Collections.emptyList();
        List<Row> rows = new ArrayList<>();
        if (DeviceSurface.MixAdvert.OUTPUT.equals(advert.phoneVolume)) {
            rows.add(new Row(SPEAKER, "Speaker", speakerLevel, false, false, false));
        }
        for (String c : DeviceSurface.mixRows(advert)) {
            JSONObject state = channels.optJSONObject(c);
            if (state == null) continue;
            int level = state.has("level") ? Math.max(0, Math.min(100, state.optInt("level", 0))) : -1;
            rows.add(new Row(c, DeviceSurface.mixRowLabel(c), level, state.optBoolean("muted", false),
                    advert.locks.contains(c), true));
        }
        return rows;
    }

    private final Activity a;
    private final BottomSheet sheet;
    private final DaysideTheme t;
    private final LinearLayout list;
    private final TextView status;
    private final Actions actions;
    private final float d;

    private SoundSheet(Activity a, Actions actions) {
        this.a = a;
        this.actions = actions;
        sheet = new BottomSheet(a);
        t = sheet.theme();
        d = a.getResources().getDisplayMetrics().density;
        LinearLayout body = sheet.body();
        body.setPadding(dp(16), 0, dp(16), dp(8));
        TextView heading = t.text(a, "Sound", Type.TITLE, t.ink, true);
        if (android.os.Build.VERSION.SDK_INT >= 28) heading.setAccessibilityHeading(true);
        heading.setMinHeight(Math.round(HowSheet.TITLE_DP * d));
        heading.setGravity(Gravity.CENTER_VERTICAL);
        body.addView(heading, new LinearLayout.LayoutParams(-1, -2));
        list = new LinearLayout(a);
        list.setOrientation(LinearLayout.VERTICAL);
        body.addView(list, new LinearLayout.LayoutParams(-1, -2));
        status = t.text(a, "Reading the screen’s sound…", Type.CAPTION, t.inkMuted, false);
        status.setPadding(0, dp(6), 0, dp(6));
        status.setAccessibilityLiveRegion(View.ACCESSIBILITY_LIVE_REGION_POLITE);
        body.addView(status, new LinearLayout.LayoutParams(-1, -2));
    }

    /** Opens the sheet, empty until {@link #show} has the screen's mix. */
    static SoundSheet open(Activity a, Actions actions) {
        SoundSheet s = new SoundSheet(a, actions);
        s.sheet.show();
        return s;
    }

    /** Draws the rows (again: after each answer). Keeps the status line. */
    void show(List<Row> rows) {
        list.removeAllViews();
        for (Row r : rows) list.addView(row(r), new LinearLayout.LayoutParams(-1, -2));
        if (rows.isEmpty()) say(DeviceSurface.mixRefusalWords("DEVICE_NOT_FOUND"));
        else if (status.getText().toString().startsWith("Reading")) say("");
    }

    /** The status line: a refusal's words, the level a press landed on, or nothing. */
    void say(String line) {
        status.setText(line == null ? "" : line);
    }

    boolean showing() { return sheet.showing(); }

    void dismiss() { sheet.dismiss(); }

    SoundSheet onClose(Runnable r) { sheet.onDismiss(r); return this; }

    private View row(Row r) {
        LinearLayout row = new LinearLayout(a);
        row.setOrientation(LinearLayout.HORIZONTAL);
        row.setGravity(Gravity.CENTER_VERTICAL);
        row.setMinimumHeight(dp(56));
        row.setPadding(0, dp(4), 0, dp(4));
        row.setContentDescription(r.label + ", " + r.levelText() + (r.locked ? ", locked" : ""));

        LinearLayout names = new LinearLayout(a);
        names.setOrientation(LinearLayout.VERTICAL);
        names.addView(t.text(a, r.label, Type.BODY, t.ink, true));
        if (r.note() != null) names.addView(t.text(a, r.note(), Type.CAPTION, t.inkMuted, false));
        row.addView(names, new LinearLayout.LayoutParams(0, -2, 1f));

        TextView level = t.text(a, r.levelText(), Type.BODY, r.muted ? t.inkMuted : t.ink, false);
        level.setGravity(Gravity.END | Gravity.CENTER_VERTICAL);
        level.setMinWidth(dp(52));
        level.setPadding(0, 0, dp(8), 0);
        row.addView(level, new LinearLayout.LayoutParams(-2, -2));

        boolean off = r.locked;
        row.addView(stepButton(R.drawable.dayside_np_minus, r.label + " down", off || r.level == 0 && !r.muted,
                () -> actions.step(r.channel, false)));
        row.addView(stepButton(R.drawable.dayside_np_plus, r.label + " up", off || r.level >= 100 && !r.muted,
                () -> actions.step(r.channel, true)));
        if (r.mutable) {
            TextView mute = t.text(a, r.muted ? "Unmute" : "Mute", Type.LABEL, r.muted ? t.onPrimary : t.ink, true);
            mute.setGravity(Gravity.CENTER);
            mute.setMinWidth(dp(76));
            mute.setMinHeight(dp(48));
            mute.setBackground(t.pressable(t.round(r.muted ? t.primary : t.surfaceContainerHigh, DaysideTheme.Radius.LARGE)));
            mute.setContentDescription((r.muted ? "Unmute " : "Mute ") + r.label);
            mute.setEnabled(!off);
            mute.setAlpha(off ? 0.4f : 1f);
            mute.setOnClickListener(v -> actions.toggleMute(r.channel));
            LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(-2, -2);
            lp.setMarginStart(dp(8));
            row.addView(mute, lp);
        }
        return row;
    }

    private View stepButton(int icon, String label, boolean disabled, Runnable press) {
        ImageButton b = new ImageButton(a);
        b.setImageResource(icon);
        b.setColorFilter(t.ink);
        b.setBackground(t.pressable(DaysideTheme.round(t.surfaceContainerHigh, dp(24))));
        b.setContentDescription(label);
        b.setEnabled(!disabled);
        b.setAlpha(disabled ? 0.4f : 1f);
        b.setOnClickListener(v -> press.run());
        LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(dp(48), dp(48));
        lp.setMarginStart(dp(6));
        b.setLayoutParams(lp);
        return b;
    }

    private int dp(int v) { return Math.round(v * d); }
}
