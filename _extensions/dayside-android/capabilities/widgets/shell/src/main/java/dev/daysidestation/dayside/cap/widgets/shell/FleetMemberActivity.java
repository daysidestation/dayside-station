package dev.daysidestation.dayside.cap.widgets.shell;

import android.app.Activity;
import android.content.Context;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.text.InputType;
import android.view.Gravity;
import android.view.KeyEvent;
import android.view.View;
import android.view.inputmethod.EditorInfo;
import android.view.inputmethod.InputMethodManager;
import android.widget.EditText;
import android.widget.ImageView;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;

import dev.daysidestation.dayside.api.PayloadPort;
import dev.daysidestation.dayside.shellkit.DaysideTheme;
import dev.daysidestation.dayside.shellkit.DaysideTheme.Radius;
import dev.daysidestation.dayside.shellkit.DaysideTheme.Type;
import dev.daysidestation.dayside.shellkit.MaxWidthFrame;
import dev.daysidestation.dayside.shellkit.ShellStart;
import dev.daysidestation.dayside.shellkit.Space;
import dev.daysidestation.dayside.shellkit.UiTelemetry;
import dev.daysidestation.dayside.shellkit.WindowClass;

import org.json.JSONArray;
import org.json.JSONObject;

import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * One member of the Devices tab's Other pane, drilled into: its state, what it is (the
 * server's build, the hub's lanes, a panel's battery and signal: {label, value} pairs from
 * GET /api/v1/fleet/<id>), and its newest log events from the household log store, through
 * the server (the payload's media port, op fleet-member). A search narrows the events to
 * those holding every word; for the Dayside app it looks through everything it logged,
 * not only its warnings and errors.
 */
public final class FleetMemberActivity extends Activity {
    static final String EXTRA_ID = "id";
    static final String EXTRA_NAME = "name";
    /** In the result: the Devices pane to come back on ("speakers" from the hub's page). */
    static final String EXTRA_OPEN = "open";
    private static final long WAIT_MS = 15_000;

    private final Handler main = new Handler(Looper.getMainLooper());
    private final ExecutorService worker = Executors.newSingleThreadExecutor();
    private DaysideTheme t;
    private String id;
    private LinearLayout head, details, events;
    private TextView eventsNote;
    private EditText search;
    private int asked;

    @Override protected void attachBaseContext(Context base) {
        super.attachBaseContext(DaysideTheme.wrap(base));
    }

    @Override protected void onCreate(Bundle state) {
        super.onCreate(state);
        if (getActionBar() != null) getActionBar().setDisplayHomeAsUpEnabled(true);
        UiTelemetry.install(this);
        id = getIntent().getStringExtra(EXTRA_ID);
        String name = getIntent().getStringExtra(EXTRA_NAME);
        setTitle(name == null || name.isEmpty() ? "Device" : name);
        t = DaysideTheme.of(this);
        getWindow().setStatusBarColor(t.background);
        getWindow().setNavigationBarColor(t.background);
        ScrollView scroll = new ScrollView(this);
        scroll.setBackgroundColor(t.background);
        scroll.setFillViewport(true);
        LinearLayout page = column();
        page.setPadding(0, dp(Space.S), 0, dp(Space.XL));
        head = column();
        page.addView(head);
        details = group(page, "Details");
        heading(page, "Recent events");
        search = new EditText(this);
        search.setHint("Search the log");
        search.setSingleLine(true);
        search.setInputType(InputType.TYPE_CLASS_TEXT);
        search.setImeOptions(EditorInfo.IME_ACTION_SEARCH);
        search.setTextColor(t.ink);
        search.setHintTextColor(t.inkMuted);
        search.setBackground(t.round(t.surface, Radius.MEDIUM));
        search.setPadding(dp(Space.M), dp(Space.S), dp(Space.M), dp(Space.S));
        search.setOnEditorActionListener((v, action, key) -> {
            boolean go = action == EditorInfo.IME_ACTION_SEARCH
                    || (key != null && key.getKeyCode() == KeyEvent.KEYCODE_ENTER && key.getAction() == KeyEvent.ACTION_DOWN);
            if (!go) return false;
            InputMethodManager im = getSystemService(InputMethodManager.class);
            if (im != null) im.hideSoftInputFromWindow(search.getWindowToken(), 0);
            load();
            return true;
        });
        UiTelemetry.tag(search, "fleet.search");
        page.addView(search, new LinearLayout.LayoutParams(-1, dp(48)));
        eventsNote = t.text(this, "Loading…", Type.LABEL, t.inkMuted, false);
        eventsNote.setPadding(dp(Space.XS), dp(Space.S), dp(Space.XS), dp(Space.XS));
        page.addView(eventsNote);
        events = column();
        events.setBackground(t.round(t.surface, Radius.MEDIUM));
        events.setClipToOutline(true);
        page.addView(events, new LinearLayout.LayoutParams(-1, -2));
        scroll.addView(MaxWidthFrame.centred(this, page, WindowClass.READABLE_MAX_DP));
        setContentView(scroll);
        ShellStart.ensure(this);
        load();
    }

    @Override protected void onDestroy() {
        worker.shutdownNow();
        main.removeCallbacksAndMessages(null);
        super.onDestroy();
    }

    @Override public boolean onOptionsItemSelected(android.view.MenuItem item) {
        if (item.getItemId() == android.R.id.home) { finish(); return true; }
        return super.onOptionsItemSelected(item);
    }

    private void load() {
        final int mine = ++asked;
        final String q = search.getText().toString().trim();
        eventsNote.setText(q.isEmpty() ? "Loading…" : "Searching for “" + q + "”…");
        worker.execute(() -> {
            JSONObject answer;
            try {
                String request = new JSONObject().put("op", "fleet-member").put("id", id).put("q", q).put("hours", 24).toString();
                answer = new JSONObject(PayloadPort.named("media").call(request, WAIT_MS));
            } catch (Exception unavailable) {
                answer = null;
            }
            JSONObject reply = answer;
            main.post(() -> {
                if (isFinishing() || isDestroyed() || mine != asked) return;
                if (reply == null || !reply.optBoolean("ok")) {
                    eventsNote.setText("Couldn't reach home. Try again in a moment.");
                    return;
                }
                render(reply, q);
            });
        });
    }

    private void render(JSONObject reply, String q) {
        long now = System.currentTimeMillis();
        JSONObject m = reply.optJSONObject("member");
        head.removeAllViews();
        if (m != null) {
            String state = m.optString("state");
            LinearLayout r = new LinearLayout(this);
            r.setGravity(Gravity.CENTER_VERTICAL);
            r.setPadding(dp(Space.M), dp(Space.M), dp(Space.M), dp(Space.M));
            r.setBackground(t.round(t.surface, Radius.MEDIUM));
            ImageView badge = new ImageView(this);
            badge.setImageResource(FleetWords.icon(m.optString("kind")));
            badge.setImageTintList(android.content.res.ColorStateList.valueOf(t.primary));
            badge.setBackground(t.round(t.surfaceVariant, Radius.SMALL));
            badge.setPadding(dp(8), dp(8), dp(8), dp(8));
            badge.setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_NO);
            r.addView(badge, new LinearLayout.LayoutParams(dp(40), dp(40)));
            TextView line = t.text(this, FleetWords.line(m, now), Type.BODY,
                    "offline".equals(state) ? t.danger : t.ink, false);
            line.setPaddingRelative(dp(Space.M), 0, 0, 0);
            r.addView(line, new LinearLayout.LayoutParams(0, -2, 1));
            head.addView(r, new LinearLayout.LayoutParams(-1, -2));
            if ("speakers".equals(m.optString("opens"))) head.addView(opensSpeakers());
        }
        details.removeAllViews();
        JSONArray info = reply.optJSONArray("info");
        for (int i = 0; info != null && i < info.length(); i++) {
            JSONObject p = info.optJSONObject(i);
            if (p == null) continue;
            LinearLayout row = column();
            row.setPadding(dp(Space.M), dp(Space.S), dp(Space.M), dp(Space.S));
            row.addView(t.text(this, p.optString("label"), Type.LABEL, t.inkMuted, false));
            TextView value = t.text(this, p.optString("value"), Type.BODY, t.ink, false);
            value.setTextIsSelectable(true);
            row.addView(value);
            addRow(details, row);
        }
        if (details.getChildCount() == 0) {
            TextView none = t.text(this, "Nothing more to show.", Type.LABEL, t.inkMuted, false);
            none.setPadding(dp(Space.M), dp(Space.S), dp(Space.M), dp(Space.S));
            details.addView(none);
        }
        events.removeAllViews();
        JSONObject logs = reply.optJSONObject("logs");
        JSONArray list = logs == null ? null : logs.optJSONArray("events");
        if (logs == null || !logs.optBoolean("available")) {
            eventsNote.setText(logs == null ? "No log events." : logs.optString("reason", "No log events."));
            search.setVisibility(View.GONE);
            return;
        }
        int n = list == null ? 0 : list.length();
        eventsNote.setText(FleetWords.eventsNote(n, logs.optInt("hours", 24), q, "app".equals(m == null ? "" : m.optString("kind"))));
        for (int i = 0; i < n; i++) {
            JSONObject e = list.optJSONObject(i);
            if (e != null) addRow(events, eventRow(e, now));
        }
    }

    /** The hub's speakers are on the Speakers pane: a row that goes back there. */
    private View opensSpeakers() {
        LinearLayout r = new LinearLayout(this);
        r.setGravity(Gravity.CENTER_VERTICAL);
        r.setPadding(dp(Space.M), dp(Space.M), dp(Space.M), dp(Space.M));
        r.setBackground(t.pressable(t.round(t.surface, Radius.MEDIUM)));
        r.addView(t.text(this, "Open Speakers", Type.BODY, t.primary, true), new LinearLayout.LayoutParams(0, -2, 1));
        ImageView chevron = new ImageView(this);
        chevron.setImageResource(dev.daysidestation.dayside.shellkit.R.drawable.dayside_ic_chevron);
        chevron.setImageTintList(android.content.res.ColorStateList.valueOf(t.inkMuted));
        chevron.setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_NO);
        r.addView(chevron, new LinearLayout.LayoutParams(dp(24), dp(24)));
        r.setContentDescription("Open Speakers");
        r.setOnClickListener(v -> {
            setResult(RESULT_OK, new android.content.Intent().putExtra(EXTRA_OPEN, "speakers"));
            finish();
        });
        UiTelemetry.tag(r, "fleet.open-speakers");
        LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(-1, -2);
        lp.topMargin = dp(Space.S);
        r.setLayoutParams(lp);
        return r;
    }

    /** One event: a dot in its level's color, its name, its time, and its data on a line under. */
    private View eventRow(JSONObject e, long now) {
        String level = e.optString("level", "info");
        LinearLayout row = column();
        row.setPadding(dp(Space.M), dp(Space.S), dp(Space.M), dp(Space.S));
        LinearLayout top = new LinearLayout(this);
        top.setGravity(Gravity.CENTER_VERTICAL);
        android.graphics.drawable.GradientDrawable dot = new android.graphics.drawable.GradientDrawable();
        dot.setShape(android.graphics.drawable.GradientDrawable.OVAL);
        dot.setColor("error".equals(level) ? t.danger : "warn".equals(level) ? t.attention : t.outline);
        View d = new View(this);
        d.setBackground(dot);
        LinearLayout.LayoutParams dl = new LinearLayout.LayoutParams(dp(8), dp(8));
        dl.setMarginEnd(dp(Space.S));
        top.addView(d, dl);
        top.addView(t.text(this, e.optString("event"), Type.LABEL, t.ink, true), new LinearLayout.LayoutParams(0, -2, 1));
        top.addView(t.text(this, FleetWords.ago(e.optString("at"), now), Type.LABEL, t.inkMuted, false));
        row.addView(top);
        String text = e.optString("text", "");
        if (!text.isEmpty()) {
            TextView body = t.text(this, text, Type.LABEL, t.inkMuted, false);
            body.setMaxLines(3);
            body.setEllipsize(android.text.TextUtils.TruncateAt.END);
            body.setPaddingRelative(dp(Space.S + 8), dp(2), 0, 0);
            row.addView(body);
            row.setOnClickListener(v -> body.setMaxLines(body.getMaxLines() == 3 ? 40 : 3));
        }
        row.setContentDescription(level + ", " + e.optString("event") + ", " + FleetWords.ago(e.optString("at"), now) + ". " + text);
        return row;
    }

    private LinearLayout group(LinearLayout into, String title) {
        heading(into, title);
        LinearLayout g = column();
        g.setBackground(t.round(t.surface, Radius.MEDIUM));
        g.setClipToOutline(true);
        into.addView(g, new LinearLayout.LayoutParams(-1, -2));
        return g;
    }

    private void heading(LinearLayout into, String title) {
        TextView h = t.text(this, title, Type.LABEL, t.inkMuted, true);
        h.setPadding(dp(Space.XS), dp(Space.L), 0, dp(Space.XS));
        if (android.os.Build.VERSION.SDK_INT >= 28) h.setAccessibilityHeading(true);
        into.addView(h);
    }

    private void addRow(LinearLayout group, View row) {
        if (group.getChildCount() > 0) {
            View rule = new View(this);
            rule.setBackgroundColor(t.background);
            group.addView(rule, new LinearLayout.LayoutParams(-1, Math.max(1, dp(1) / 2)));
        }
        group.addView(row);
    }

    private LinearLayout column() {
        LinearLayout l = new LinearLayout(this);
        l.setOrientation(LinearLayout.VERTICAL);
        return l;
    }

    private int dp(int v) { return Space.px(this, v); }
}
