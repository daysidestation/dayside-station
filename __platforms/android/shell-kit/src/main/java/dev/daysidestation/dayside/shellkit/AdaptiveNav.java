package dev.daysidestation.dayside.shellkit;

import android.content.Context;
import android.content.res.ColorStateList;
import android.view.Gravity;
import android.view.View;
import android.widget.FrameLayout;
import android.widget.ImageView;
import android.widget.LinearLayout;
import android.widget.TextView;

import java.util.List;
import java.util.Locale;
import java.util.function.Consumer;

/**
 * One list of top-level destinations, drawn as M3's navigation bar at the bottom of a phone
 * (COMPACT) and as a navigation rail down the start edge from MEDIUM up. Each destination is an
 * icon and its name; the selected one is ink with a soft indicator behind its icon, the others
 * muted (no accent: the accent is for primary actions and progress).
 *
 * <p>TalkBack reads "Play, tab 1 of 5, selected" ({@link #spoken}). Each destination is tagged
 * for UiTelemetry as {@code <prefix><name in lower case>} ("home.nav.play").
 */
public final class AdaptiveNav {
    /** A destination: the caller's key for it, its name and its 24 dp icon. */
    public static final class Destination {
        public final int key;
        public final String name;
        public final int icon;
        public Destination(int key, String name, int icon) { this.key = key; this.name = name; this.icon = icon; }
    }

    private final Context context;
    private final DaysideTheme t;
    private final boolean rail;
    private final String telemetryPrefix;
    private final LinearLayout view;

    public AdaptiveNav(Context context, DaysideTheme theme, WindowClass windowClass, String telemetryPrefix) {
        this.context = context;
        t = theme;
        rail = windowClass.rail();
        this.telemetryPrefix = telemetryPrefix;
        view = new LinearLayout(context);
        view.setOrientation(rail ? LinearLayout.VERTICAL : LinearLayout.HORIZONTAL);
        view.setBackgroundColor(t.surfaceContainer);
        if (rail) {
            view.setGravity(Gravity.CENTER_HORIZONTAL | Gravity.TOP);
            view.setPadding(0, dp(Space.XL + Space.S), 0, dp(Space.L));
        }
    }

    /** The bar or the rail; the caller places it (bottom of the page, or start of a row). */
    public LinearLayout view() { return view; }

    /** A rail (true) or a bottom bar. */
    public boolean rail() { return rail; }

    /** The rail's width in pixels (0 for a bar). */
    public int railWidthPx() { return rail ? dp(WindowClass.RAIL_DP) : 0; }

    private List<Destination> shown;
    private int shownKey;
    private Consumer<Destination> shownChosen;
    private final Runnable lockChanged = () -> { if (shown != null) show(shown, shownKey, shownChosen); };

    /**
     * Draws {@code destinations} with {@code selectedKey} selected; a tap calls {@code chosen}.
     * While a locked tablet is open ({@link LockControl}) its Lock destination comes last, pinned
     * to the bottom of a rail.
     */
    public void show(List<Destination> destinations, int selectedKey, Consumer<Destination> chosen) {
        shown = destinations;
        shownKey = selectedKey;
        shownChosen = chosen;
        if (!listening) {
            listening = true;
            view.addOnAttachStateChangeListener(new View.OnAttachStateChangeListener() {
                @Override public void onViewAttachedToWindow(View v) { LockControl.listen(lockChanged); }
                @Override public void onViewDetachedFromWindow(View v) { LockControl.unlisten(lockChanged); }
            });
            if (view.isAttachedToWindow()) LockControl.listen(lockChanged);
        }
        view.removeAllViews();
        int n = destinations.size();
        for (int i = 0; i < n; i++) {
            Destination d = destinations.get(i);
            boolean selected = d.key == selectedKey;
            int count = badges.getOrDefault(d.key, 0);
            View item = item(context, t, d.name, d.icon, selected, rail, count);
            String said = count > 0 ? d.name + ", " + count + " " + badgeWords.getOrDefault(d.key, "") : d.name;
            item.setContentDescription(spoken(said.trim(), i, n, selected));
            item.setSelected(selected);
            item.setOnClickListener(v -> chosen.accept(d));
            UiTelemetry.tag(item, telemetryPrefix + d.name.toLowerCase(Locale.ROOT));
            view.addView(item, params());
        }
        LockControl.Mode lock = LockControl.current();
        if (lock != null && context instanceof android.app.Activity) {
            if (rail) view.addView(new View(context), new LinearLayout.LayoutParams(1, 0, 1f));
            view.addView(LockControl.destination((android.app.Activity) context, t, rail, lock), params());
        }
    }

    private boolean listening;

    /** Counts shown on destinations by key (0 or absent: none), and what each counts ("playing"). */
    private final java.util.Map<Integer, Integer> badges = new java.util.HashMap<>();
    private final java.util.Map<Integer, String> badgeWords = new java.util.HashMap<>();

    /**
     * A count on a destination's icon (M3's large badge): {@code count} of {@code word} ("2", read as
     * "Devices, 2 playing"); 0 takes it away. Redraws only when the count changes.
     */
    public void badge(int key, int count, String word) {
        int now = Math.max(0, count);
        Integer was = badges.get(key);
        if (was != null && was == now || was == null && now == 0) return;
        if (now == 0) badges.remove(key); else badges.put(key, now);
        badgeWords.put(key, word);
        if (shown != null) show(shown, shownKey, shownChosen);
    }

    /** The badge's text: the count, "9+" past nine; "" for none. */
    public static String badgeText(int count) {
        return count <= 0 ? "" : count > 9 ? "9+" : String.valueOf(count);
    }

    private LinearLayout.LayoutParams params() {
        if (!rail) return new LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1);
        LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(dp(WindowClass.RAIL_DP - Space.S), LinearLayout.LayoutParams.WRAP_CONTENT);
        lp.bottomMargin = dp(Space.XS);
        return lp;
    }

    /** One destination: its icon (on the soft indicator when selected) over its name. */
    static LinearLayout item(Context context, DaysideTheme t, String name, int icon, boolean selected, boolean rail) {
        return item(context, t, name, icon, selected, rail, 0);
    }

    /** One destination with {@code count} on its icon's top end (none for 0). */
    static LinearLayout item(Context context, DaysideTheme t, String name, int icon, boolean selected, boolean rail, int count) {
        float density = context.getResources().getDisplayMetrics().density;
        java.util.function.IntUnaryOperator dp = v -> Math.round(v * density);
        LinearLayout item = new LinearLayout(context);
        item.setOrientation(LinearLayout.VERTICAL);
        item.setGravity(Gravity.CENTER);
        item.setPadding(0, dp.applyAsInt(rail ? Space.XS : Space.M), 0, dp.applyAsInt(rail ? Space.S : Space.L));
        FrameLayout indicator = new FrameLayout(context);
        if (selected) indicator.setBackground(DaysideTheme.round(t.surfaceVariant, dp.applyAsInt(16)));
        ImageView iv = new ImageView(context);
        iv.setImageResource(icon);
        iv.setImageTintList(ColorStateList.valueOf(selected ? t.ink : t.inkMuted));
        indicator.addView(iv, new FrameLayout.LayoutParams(dp.applyAsInt(24), dp.applyAsInt(24), Gravity.CENTER));
        if (count > 0) {
            // M3's large badge: a 16 dp pill on the icon's top end, the accent with the ink that reads on it.
            TextView badge = t.text(context, badgeText(count), DaysideTheme.Type.LABEL, t.onPrimary, true);
            badge.setTextSize(android.util.TypedValue.COMPLEX_UNIT_SP, 11);
            badge.setIncludeFontPadding(false);
            badge.setGravity(Gravity.CENTER);
            badge.setMinWidth(dp.applyAsInt(16));
            badge.setPadding(dp.applyAsInt(4), 0, dp.applyAsInt(4), 0);
            badge.setBackground(DaysideTheme.round(t.primary, dp.applyAsInt(8)));
            badge.setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_NO);
            FrameLayout.LayoutParams bp = new FrameLayout.LayoutParams(FrameLayout.LayoutParams.WRAP_CONTENT, dp.applyAsInt(16), Gravity.CENTER);
            // From the indicator's centre: over the icon's top end, its top at the indicator's top edge (32 dp
            // high, the icon 24 dp in its middle). Higher, it left the indicator and was clipped (owner, 2026-12-16).
            bp.leftMargin = dp.applyAsInt(14);
            bp.bottomMargin = dp.applyAsInt(8);
            indicator.addView(badge, bp);
        }
        item.addView(indicator, new LinearLayout.LayoutParams(dp.applyAsInt(rail ? 56 : 64), dp.applyAsInt(32)));
        TextView label = t.text(context, name, DaysideTheme.Type.LABEL, selected ? t.ink : t.inkMuted, selected);
        label.setGravity(Gravity.CENTER);
        label.setMaxLines(1);
        label.setPadding(0, dp.applyAsInt(Space.XS), 0, 0);
        item.addView(label);
        item.setBackground(t.pressable(rail ? DaysideTheme.round(0x00000000, dp.applyAsInt(16)) : null));
        return item;
    }

    /** What TalkBack says for a destination: "Play, tab 1 of 5, selected". {@code index} from 0. */
    public static String spoken(String name, int index, int count, boolean selected) {
        return name + ", tab " + (index + 1) + " of " + count + (selected ? ", selected" : "");
    }

    private int dp(int v) { return Math.round(v * context.getResources().getDisplayMetrics().density); }
}
