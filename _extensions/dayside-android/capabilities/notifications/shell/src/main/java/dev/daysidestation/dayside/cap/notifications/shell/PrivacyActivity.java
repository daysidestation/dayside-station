package dev.daysidestation.dayside.cap.notifications.shell;

import android.app.Activity;
import android.content.Context;
import android.content.Intent;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.view.Gravity;
import android.view.View;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.Switch;
import android.widget.TextView;
import android.widget.Toast;

import dev.daysidestation.dayside.api.PayloadPort;
import dev.daysidestation.dayside.shellkit.Buttons;
import dev.daysidestation.dayside.shellkit.DaysideTheme;
import dev.daysidestation.dayside.shellkit.DaysideTheme.Radius;
import dev.daysidestation.dayside.shellkit.DaysideTheme.Type;
import dev.daysidestation.dayside.shellkit.MaxWidthFrame;
import dev.daysidestation.dayside.shellkit.PayloadReady;
import dev.daysidestation.dayside.shellkit.ShellStart;
import dev.daysidestation.dayside.shellkit.Space;
import dev.daysidestation.dayside.shellkit.SpecialPermissionChecks;
import dev.daysidestation.dayside.shellkit.Toggle;
import dev.daysidestation.dayside.shellkit.WindowClass;

import org.json.JSONArray;
import org.json.JSONObject;

import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * This device: everything about managing the device the app runs on, phone or tablet. First its
 * connections (the Freematics, the car's OBD dongle, where the build has it), then its battery
 * budget drawn as meters (the push link's, where the build has one), then Privacy & permissions:
 * every special permission this build asks for, what it is for, where
 * its data goes, whether Android allows it, and, where the person may turn the feature
 * off, its switch. Then the location trail's state and this phone's keys. Everything is
 * read from the payload's "privacy" port (the notifications capability, GET /privacy) and
 * read again each time the screen comes back.
 *
 * Opened from the Devices tab's header and from every setup notice (dayside://settings,
 * settings/permission/<id>, settings/location, settings/keys, through the link activity).
 * The extra {@link #FOCUS} names the card to scroll to and light up briefly:
 * permission/<id>, location or keys (PrivacyWords.focus).
 */
public final class PrivacyActivity extends Activity {
    /** The card to bring into view: permission/<id>, location or keys. */
    public static final String FOCUS = "focus";
    static final String PORT = "privacy";
    private static final long WAIT_MS = 6000;
    private static final long HIGHLIGHT_MS = 1600;

    private final Handler main = new Handler(Looper.getMainLooper());
    private final ExecutorService worker = Executors.newSingleThreadExecutor();
    private DaysideTheme t;
    private ScrollView scroll;
    private TextView statement;
    private LinearLayout cards;
    /** Connections and Battery, above the statement. */
    private LinearLayout deviceCards;
    private LinearLayout batteryBox;
    private String batteryShown = "";
    private String rendered = "";
    private String focus = "";
    /** The scroll position to put back after the next render (a switch moved); -1 for none. */
    private int keepScrollY = -1;
    private boolean active;
    private boolean loading;

    @Override protected void attachBaseContext(Context base) {
        super.attachBaseContext(DaysideTheme.wrap(base));
    }

    @Override protected void onCreate(Bundle state) {
        super.onCreate(state);
        if (getActionBar() != null) getActionBar().setDisplayHomeAsUpEnabled(true);
        dev.daysidestation.dayside.shellkit.UiTelemetry.install(this);
        setTitle(PrivacyWords.TITLE);
        focus = state == null ? PrivacyWords.focus(getIntent().getStringExtra(FOCUS)) : "";
        t = DaysideTheme.of(this);
        scroll = new ScrollView(this);
        scroll.setBackgroundColor(t.background);
        scroll.setFillViewport(true);
        getWindow().setStatusBarColor(t.background);
        getWindow().setNavigationBarColor(t.background);
        getWindow().getDecorView().setSystemUiVisibility(t.dark ? 0 : View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR
                | View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR);
        LinearLayout page = column();
        page.setPadding(0, dp(Space.XL), 0, dp(Space.XL));
        // The title is the action bar's: the page opens on the statement, then the groups.
        page.setPadding(0, dp(Space.S), 0, dp(Space.XL));
        deviceCards = column();
        page.addView(deviceCards);
        addConnections();
        TextView privacy = t.text(this, PrivacyWords.PRIVACY_TITLE, Type.LABEL, t.inkMuted, true);
        privacy.setPadding(dp(Space.XS), dp(Space.L), 0, dp(Space.XS));
        if (android.os.Build.VERSION.SDK_INT >= 28) privacy.setAccessibilityHeading(true);
        page.addView(privacy);
        statement = t.text(this, PrivacyWords.statement(""), Type.LABEL, t.inkMuted, false);
        statement.setPadding(dp(Space.XS), 0, dp(Space.XS), 0);
        page.addView(statement);
        cards = column();
        LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(-1, -2);
        lp.topMargin = dp(Space.L);
        page.addView(cards, lp);
        scroll.addView(MaxWidthFrame.centred(this, page, WindowClass.READABLE_MAX_DP));
        setContentView(scroll);
        ShellStart.ensure(this);
    }

    /** A notice tapped while the page is open: the new card comes into view. */
    @Override protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        focus = PrivacyWords.focus(intent.getStringExtra(FOCUS));
        rendered = "";
    }

    @Override protected void onResume() {
        super.onResume();
        active = true;
        load();
        loadBattery();
        loadTablet();
        // Drawn again on each return: a category may have been switched in Settings meanwhile.
        renderCategories();
    }

    @Override protected void onPause() {
        active = false;
        super.onPause();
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

    // ── the payload ───────────────────────────────────────────────────────────

    private void load() {
        if (loading) return;
        loading = true;
        ShellStart.ensure(this);
        if (cards.getChildCount() == 0) showWaiting(PayloadReady.now(PORT).ready() ? "Loading…" : PayloadReady.now(PORT).words());
        worker.execute(() -> {
            JSONObject answer = ask("{\"op\":\"get\"}");
            main.post(() -> {
                loading = false;
                if (isFinishing() || isDestroyed()) return;
                if (answer == null || !answer.optBoolean("ok")) {
                    // Cards already shown stay; an empty page says why.
                    if (rendered.isEmpty()) {
                        PayloadReady.Answer now = PayloadReady.now(PORT);
                        showWaiting(now.ready() ? "This page did not load. Try again in a moment." : now.words());
                    }
                    return;
                }
                render(answer);
            });
        });
    }

    /** Null when the payload did not answer. Never on the main thread. */
    private JSONObject ask(String request) {
        try {
            return new JSONObject(PayloadPort.named(PORT).call(request, WAIT_MS));
        } catch (Exception unavailable) {
            return null;
        }
    }

    private void setSwitch(String id, String label, boolean on, Switch control) {
        dev.daysidestation.dayside.shellkit.UiTelemetry.note("Privacy", "privacy.switch", "id", id, "on", on);
        Buttons.enable(control, false);
        worker.execute(() -> {
            JSONObject answer = null;
            try {
                answer = ask(new JSONObject().put("op", "set").put("id", id).put("on", on).toString());
            } catch (org.json.JSONException impossible) { /* answered as a failure below */ }
            JSONObject result = answer;
            main.post(() -> {
                if (isFinishing() || isDestroyed()) return;
                Buttons.enable(control, true);
                // The page is drawn again from the payload's answer, so the switch shows what holds.
                if (result == null || !result.optBoolean("ok")) {
                    Toast.makeText(this, label + " could not be turned " + (on ? "on" : "off") + ". Try again.", Toast.LENGTH_SHORT).show();
                }
                // Drawn anew from the answer: the page stays where the person was.
                keepScrollY = scroll.getScrollY();
                rendered = "";
                load();
            });
        });
    }

    // ── connections and battery ───────────────────────────────────────────────

    private static final String FREEMATICS = "dev.daysidestation.dayside.cap.widgets.shell.FreematicsActivity";
    private static final String BATTERY_PORT = "push-battery";
    /** A locked tablet's own: its kid's session and its Wi-Fi, answered only while a parent has it open. */
    private static final String DEVICE_PORT = "home-device";
    private static final int R_WIFI = dev.daysidestation.dayside.shellkit.R.drawable.dayside_ic_wifi;
    private static final int R_TIMER = dev.daysidestation.dayside.shellkit.R.drawable.dayside_ic_timer;
    private static final int MORE_MINUTES = 15;
    private static final int R_SPEED = dev.daysidestation.dayside.shellkit.R.drawable.dayside_ic_speed;
    private static final int R_BATTERY = dev.daysidestation.dayside.shellkit.R.drawable.dayside_ic_battery;

    private LinearLayout connections;
    private LinearLayout categoriesBox;

    /** What this device links to: the Freematics where the build has it. Nothing else yet, so no group without it. */
    private void addConnections() {
        Intent freematics = new Intent().setClassName(this, FREEMATICS);
        if (getPackageManager().resolveActivity(freematics, 0) == null) return;
        LinearLayout g = connections();
        LinearLayout row = row(null, R_SPEED, "Freematics", "The car's OBD dongle over Bluetooth, for the car screen", false, null, null);
        View r = row.getChildAt(0);
        android.widget.ImageView chevron = new android.widget.ImageView(this);
        chevron.setImageResource(dev.daysidestation.dayside.shellkit.R.drawable.dayside_ic_chevron);
        chevron.setImageTintList(android.content.res.ColorStateList.valueOf(t.inkMuted));
        chevron.setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_NO);
        ((LinearLayout) r).addView(chevron, new LinearLayout.LayoutParams(dp(24), dp(24)));
        r.setBackground(t.pressable(null));
        r.setContentDescription("Freematics, the car's OBD dongle over Bluetooth. Manage the connection");
        r.setOnClickListener(v -> startActivity(freematics));
        dev.daysidestation.dayside.shellkit.UiTelemetry.tag(r, "device.freematics");
        addRow(g, row);
    }

    private LinearLayout connections() {
        if (connections == null) connections = group(deviceCards, "Connections");
        return connections;
    }

    /**
     * The notifications this app posts on this device, in two short groups: Household (the
     * household's pushes and its messages in the car) and This phone (the app's own notices). Each
     * row is the category's name, one line saying what the person sees and hears
     * (NotificationCategories.state), and its switch. The switch is the app's (shell-kit
     * NotificationChoices): a category switched off is not posted and what it shows is cleared;
     * "Connected to home" off takes the link's service out of the foreground. Where Android itself
     * blocks a category the switch reads off, and a tap says so and opens that category's Android
     * setting, the only place it can come back on. A running service's own notice (a recording, Now
     * playing, a play starting) has no switch and says when it shows; a tap opens its Android
     * setting. Each group ends with "Sound and vibration", Android's page for its categories.
     * Each group is one card headed by its name and a summary ("6 on", "4 on · 1 off", "All off");
     * the header folds the rows in place, closed by default, and each group's fold is remembered.
     * Row names are NotificationCategories.rowName ("Calendar", "Household alerts — urgent").
     * Drawn again on each return.
     */
    private void renderCategories() {
        android.app.NotificationManager nm = getSystemService(android.app.NotificationManager.class);
        java.util.List<android.app.NotificationChannel> all = nm == null ? null : nm.getNotificationChannels();
        if (all == null || all.isEmpty()) return;
        if (categoriesBox == null) {
            categoriesBox = column();
            deviceCards.addView(categoriesBox);
        }
        categoriesBox.removeAllViews();
        boolean appOff = !nm.areNotificationsEnabled();
        java.util.Map<String, String> groupNames = new java.util.HashMap<>();
        java.util.Set<String> blockedGroups = new java.util.HashSet<>();
        for (android.app.NotificationChannelGroup g : nm.getNotificationChannelGroups()) {
            groupNames.put(g.getId(), String.valueOf(g.getName()));
            if (android.os.Build.VERSION.SDK_INT >= 28 && g.isBlocked()) blockedGroups.add(g.getId());
        }
        java.util.List<android.app.NotificationChannel> household = new java.util.ArrayList<>();
        java.util.List<android.app.NotificationChannel> phone = new java.util.ArrayList<>();
        for (android.app.NotificationChannel c : all) (NotificationCategories.household(c.getId()) ? household : phone).add(c);
        // The switchable first, then the notices a running service shows; within each by family, loudest tier, then name.
        java.util.Comparator<android.app.NotificationChannel> byName = NotificationCategories.rowOrder(
                c -> c.getId(), c -> groupNames.get(c.getGroup()), c -> String.valueOf(c.getName()));
        household.sort(byName);
        phone.sort(byName);
        TextView heading = t.text(this, "Notifications", Type.LABEL, t.inkMuted, true);
        heading.setPadding(dp(Space.XS), dp(Space.L), 0, 0);
        if (android.os.Build.VERSION.SDK_INT >= 28) heading.setAccessibilityHeading(true);
        categoriesBox.addView(heading);
        categoryGroup(NotificationCategories.HOUSEHOLD, household, groupNames, blockedGroups, appOff);
        categoryGroup(NotificationCategories.THIS_PHONE, phone, groupNames, blockedGroups, appOff);
    }

    private static final String OPEN_PREFS = "dayside_this_device", OPEN_KEY = "notifications.open.";
    private static final long FOLD_MS = 150;

    private void categoryGroup(String heading, java.util.List<android.app.NotificationChannel> channels,
                               java.util.Map<String, String> groupNames, java.util.Set<String> blockedGroups, boolean appOff) {
        if (channels.isEmpty()) return;
        // One card: a header row (name, "6 on", chevron) that folds the rows below it in place.
        LinearLayout card = column();
        card.setBackground(t.round(t.surface, Radius.MEDIUM));
        card.setClipToOutline(true);
        LinearLayout.LayoutParams cardLp = new LinearLayout.LayoutParams(-1, -2);
        cardLp.topMargin = dp(Space.S);
        categoriesBox.addView(card, cardLp);
        LinearLayout g = column();
        g.addView(rule(Space.M));
        // A family with more than one tier names each tier ("Household alerts — urgent").
        java.util.Map<String, Integer> tiers = new java.util.HashMap<>();
        for (android.app.NotificationChannel c : channels) {
            if (c.getGroup() != null && NotificationCategories.tier(c.getId()) != null) tiers.merge(c.getGroup(), 1, Integer::sum);
        }
        java.util.ArrayList<String> ids = new java.util.ArrayList<>();
        int on = 0, off = 0;
        for (android.app.NotificationChannel c : channels) {
            ids.add(c.getId());
            boolean manyTiers = c.getGroup() != null && tiers.getOrDefault(c.getGroup(), 0) > 1;
            String name = NotificationCategories.rowName(c.getId(), String.valueOf(c.getName()), groupNames.get(c.getGroup()), manyTiers);
            boolean androidOff = appOff || c.getImportance() == android.app.NotificationManager.IMPORTANCE_NONE
                    || (c.getGroup() != null && blockedGroups.contains(c.getGroup()));
            if (addCategoryRow(g, c.getId(), name, c.getImportance(), androidOff, appOff,
                    NotificationCategories.purpose(c.getId(), c.getDescription() == null ? "" : c.getDescription()))) on++;
            else off++;
        }
        addSoundRow(g, heading, ids);
        card.addView(groupHeader(heading, NotificationCategories.summary(on, off), g));
        card.addView(g);
    }

    /** A group's header: its name over "6 on", a chevron; a tap folds or unfolds the group, remembered per group. */
    private View groupHeader(String heading, String summary, LinearLayout rows) {
        android.content.SharedPreferences prefs = getSharedPreferences(OPEN_PREFS, MODE_PRIVATE);
        boolean open = prefs.getBoolean(OPEN_KEY + heading, false);
        rows.setVisibility(open ? View.VISIBLE : View.GONE);
        LinearLayout h = new LinearLayout(this);
        h.setGravity(Gravity.CENTER_VERTICAL);
        h.setMinimumHeight(dp(56));
        h.setPaddingRelative(dp(Space.M), dp(Space.XS), dp(Space.M), dp(Space.XS));
        LinearLayout words = column();
        TextView nameView = t.text(this, heading, Type.BODY, t.ink, true);
        nameView.setTextSize(android.util.TypedValue.COMPLEX_UNIT_SP, 15);
        words.addView(nameView);
        TextView summaryView = t.text(this, summary, Type.LABEL, t.inkMuted, false);
        summaryView.setTextSize(android.util.TypedValue.COMPLEX_UNIT_SP, 13);
        words.addView(summaryView);
        h.addView(words, new LinearLayout.LayoutParams(0, -2, 1));
        android.widget.ImageView chevron = new android.widget.ImageView(this);
        chevron.setImageResource(dev.daysidestation.dayside.shellkit.R.drawable.dayside_ic_chevron);
        chevron.setImageTintList(android.content.res.ColorStateList.valueOf(t.inkMuted));
        chevron.setRotation(open ? -90 : 90);
        chevron.setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_NO);
        h.addView(chevron, new LinearLayout.LayoutParams(dp(24), dp(24)));
        h.setBackground(t.pressable(null));
        if (android.os.Build.VERSION.SDK_INT >= 28) h.setAccessibilityHeading(true);
        h.setContentDescription(NotificationCategories.headerSaid(heading, summary, open));
        h.setOnClickListener(v -> {
            boolean opening = rows.getVisibility() != View.VISIBLE;
            android.view.ViewGroup root = scroll != null && scroll.getChildCount() > 0 && scroll.getChildAt(0) instanceof android.view.ViewGroup
                    ? (android.view.ViewGroup) scroll.getChildAt(0) : categoriesBox;
            android.transition.TransitionManager.beginDelayedTransition(root, new android.transition.AutoTransition().setDuration(FOLD_MS));
            rows.setVisibility(opening ? View.VISIBLE : View.GONE);
            chevron.animate().rotation(opening ? -90 : 90).setDuration(FOLD_MS).start();
            prefs.edit().putBoolean(OPEN_KEY + heading, opening).apply();
            h.setContentDescription(NotificationCategories.headerSaid(heading, summary, opening));
            dev.daysidestation.dayside.shellkit.UiTelemetry.note("Privacy", "device.notification-group.fold", "group", heading, "open", opening);
        });
        dev.daysidestation.dayside.shellkit.UiTelemetry.tag(h, "device.notification-group");
        return h;
    }

    /** One category's row; true when it counts as on (its state does not read "Off"). */
    private boolean addCategoryRow(LinearLayout g, String channel, String name, int importance, boolean androidOff, boolean appOff, String what) {
        boolean switchable = dev.daysidestation.dayside.shellkit.NotificationChoices.switchable(channel);
        boolean personOn = dev.daysidestation.dayside.shellkit.NotificationChoices.allows(this, channel);
        String state = NotificationCategories.state(channel, importance, androidOff, personOn);
        LinearLayout r = new LinearLayout(this);
        r.setGravity(Gravity.CENTER_VERTICAL);
        r.setMinimumHeight(dp(56));
        r.setPaddingRelative(dp(Space.M), dp(Space.XS), dp(Space.S), dp(Space.XS));
        LinearLayout words = column();
        TextView nameView = t.text(this, name, Type.BODY, t.ink, false);
        nameView.setTextSize(android.util.TypedValue.COMPLEX_UNIT_SP, 15);
        nameView.setMaxLines(1);
        nameView.setEllipsize(android.text.TextUtils.TruncateAt.END);
        words.addView(nameView);
        TextView stateView = t.text(this, state, Type.LABEL, t.inkMuted, false);
        stateView.setTextSize(android.util.TypedValue.COMPLEX_UNIT_SP, 13);
        stateView.setMaxLines(1);
        stateView.setEllipsize(android.text.TextUtils.TruncateAt.END);
        words.addView(stateView);
        r.addView(words, new LinearLayout.LayoutParams(0, -2, 1));
        r.setBackground(t.pressable(null));
        String said = name + ", " + state + (what.isEmpty() ? "" : ". " + what);
        if (!switchable) {
            r.setContentDescription(said + ". Open Android's setting to hide it");
            r.setOnClickListener(v -> openAndroidSetting(channel, false));
        } else {
            Switch control = Toggle.create(this, personOn && !androidOff, name);
            control.setMinimumHeight(dp(48));
            control.setMinWidth(dp(48));
            control.setGravity(Gravity.CENTER);
            r.addView(control, new LinearLayout.LayoutParams(-2, dp(48)));
            if (androidOff) {
                // Android's block wins over the app's switch: the switch is not the one to move, so a tap explains and opens it.
                control.setClickable(false);
                control.setFocusable(false);
                r.setContentDescription(said + ". Turned off in Android's settings; open them");
                r.setOnClickListener(v -> {
                    Toast.makeText(this, name + (appOff ? ": this app's notifications are off in Android's settings. Turn them on there"
                            : " is turned off in Android's settings. Turn it on there"), Toast.LENGTH_LONG).show();
                    openAndroidSetting(channel, appOff);
                });
            } else {
                // Set before the listener; the list is drawn anew after each change, so only the person moves it.
                control.setOnCheckedChangeListener((button, checked) -> {
                    dev.daysidestation.dayside.shellkit.NotificationChoices.set(this, channel, checked);
                    dev.daysidestation.dayside.shellkit.UiTelemetry.note("Privacy", "device.notification-category.switch", "channel", channel, "on", checked);
                    button.post(this::renderCategories); // after the switch finishes its own change
                });
                r.setContentDescription(said + (personOn ? ". Switch it off" : ". Switch it on"));
                r.setOnClickListener(v -> control.toggle());
            }
        }
        dev.daysidestation.dayside.shellkit.UiTelemetry.tag(r, "device.notification-category");
        addRule(g, Space.M);
        g.addView(r);
        return NotificationCategories.on(state);
    }

    /** "Sound and vibration ›": Android's page for this group's categories (filtered to them where Android allows). */
    private void addSoundRow(LinearLayout g, String heading, java.util.ArrayList<String> ids) {
        LinearLayout r = new LinearLayout(this);
        r.setGravity(Gravity.CENTER_VERTICAL);
        r.setMinimumHeight(dp(48));
        r.setPaddingRelative(dp(Space.M), dp(Space.XS), dp(Space.M), dp(Space.XS));
        TextView words = t.text(this, NotificationCategories.SOUND_ROW, Type.BODY, t.ink, false);
        words.setTextSize(android.util.TypedValue.COMPLEX_UNIT_SP, 15);
        r.addView(words, new LinearLayout.LayoutParams(0, -2, 1));
        android.widget.ImageView chevron = new android.widget.ImageView(this);
        chevron.setImageResource(dev.daysidestation.dayside.shellkit.R.drawable.dayside_ic_chevron);
        chevron.setImageTintList(android.content.res.ColorStateList.valueOf(t.inkMuted));
        chevron.setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_NO);
        r.addView(chevron, new LinearLayout.LayoutParams(dp(24), dp(24)));
        r.setBackground(t.pressable(null));
        r.setContentDescription(heading + " notifications, sound and vibration. Opens Android's settings");
        r.setOnClickListener(v -> {
            Intent open = new Intent(android.provider.Settings.ACTION_APP_NOTIFICATION_SETTINGS)
                    .putExtra(android.provider.Settings.EXTRA_APP_PACKAGE, getPackageName());
            if (android.os.Build.VERSION.SDK_INT >= 30) open.putStringArrayListExtra(android.provider.Settings.EXTRA_CHANNEL_FILTER_LIST, ids);
            try { startActivity(open); } catch (RuntimeException noSettings) {
                Toast.makeText(this, "Open Settings, Notifications, to change it", Toast.LENGTH_SHORT).show();
            }
        });
        dev.daysidestation.dayside.shellkit.UiTelemetry.tag(r, "device.notification-sound");
        addRule(g, Space.M);
        g.addView(r);
    }

    /** One category's Android setting, or the app's notification page when the app's notifications are off. */
    private void openAndroidSetting(String channel, boolean wholeApp) {
        Intent open = wholeApp
                ? new Intent(android.provider.Settings.ACTION_APP_NOTIFICATION_SETTINGS)
                        .putExtra(android.provider.Settings.EXTRA_APP_PACKAGE, getPackageName())
                : new Intent(android.provider.Settings.ACTION_CHANNEL_NOTIFICATION_SETTINGS)
                        .putExtra(android.provider.Settings.EXTRA_APP_PACKAGE, getPackageName())
                        .putExtra(android.provider.Settings.EXTRA_CHANNEL_ID, channel);
        try { startActivity(open); } catch (RuntimeException noSettings) {
            Toast.makeText(this, "Open Settings, Notifications, to change it", Toast.LENGTH_SHORT).show();
        }
    }

    /** A hairline between rows that have no icon tile, inset by {@code insetDp}. */
    private void addRule(LinearLayout group, int insetDp) {
        if (group.getChildCount() == 0) return;
        group.addView(rule(insetDp));
    }

    private View rule(int insetDp) {
        View rule = new View(this);
        rule.setBackgroundColor(t.background);
        LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(-1, Math.max(1, dp(1) / 2));
        lp.setMarginStart(dp(insetDp));
        rule.setLayoutParams(lp);
        return rule;
    }

    // ── a locked tablet, open for a parent: the session running and Wi-Fi ──

    private LinearLayout sessionBox;
    private View wifiRow;

    /** The tablet's port, where the build has one (a locked tablet); elsewhere nothing shows. */
    private void loadTablet() {
        if (!PayloadPort.named(DEVICE_PORT).ready()) return;
        worker.execute(() -> {
            JSONObject got = tablet("{\"op\":\"get\"}");
            main.post(() -> {
                if (isFinishing() || isDestroyed() || got == null || !got.optBoolean("open")) return;
                renderSession(got.optJSONObject("session"));
                if (got.optBoolean("wifi") && wifiRow == null) addWifiRow();
            });
        });
    }

    private static JSONObject tablet(String request) {
        try { return new JSONObject(PayloadPort.named(DEVICE_PORT).call(request, WAIT_MS)); }
        catch (Exception e) { return null; }
    }

    /** One row: who has the tablet, with what and how long left, and More time and End. Or that none runs. */
    private void renderSession(JSONObject s) {
        if (sessionBox == null) sessionBox = group(deviceCards, "Session");
        sessionBox.removeAllViews();
        if (s == null) {
            addRow(sessionBox, row(null, R_TIMER, "No session is running", "Start one from the padlock: the code, then a child's face", false, null, null));
            return;
        }
        long min = (s.optLong("remainingMs") + 59_999) / 60_000;
        LinearLayout r = row(null, R_TIMER, s.optString("name", s.optString("for")),
                s.optString("title") + ", " + min + " min left", false, null, null);
        LinearLayout buttons = new LinearLayout(this);
        buttons.setPadding(dp(Space.M + 40 + Space.M), 0, dp(Space.M), dp(Space.M));
        buttons.addView(pill("More time (+" + MORE_MINUTES + " min)", true, "device.session.more",
                "{\"op\":\"more\",\"minutes\":" + MORE_MINUTES + "}"));
        View gap = new View(this);
        buttons.addView(gap, new LinearLayout.LayoutParams(dp(Space.S), 1));
        buttons.addView(pill("End", false, "device.session.end", "{\"op\":\"end\"}"));
        r.addView(buttons);
        addRow(sessionBox, r);
    }

    private TextView pill(String words, boolean primary, String tag, String request) {
        TextView b = t.text(this, words, Type.LABEL, primary ? t.onPrimary : t.ink, true);
        b.setGravity(Gravity.CENTER);
        b.setPadding(dp(Space.L), 0, dp(Space.L), 0);
        b.setMinHeight(dp(40));
        b.setBackground(t.pressable(t.round(primary ? t.primary : t.surfaceVariant, Radius.LARGE)));
        dev.daysidestation.dayside.shellkit.UiTelemetry.tag(b, tag);
        b.setOnClickListener(v -> worker.execute(() -> {
            JSONObject r = tablet(request);
            main.post(() -> {
                if (isFinishing() || isDestroyed()) return;
                if (r == null || !r.optBoolean("ok")) {
                    android.widget.Toast.makeText(this, r == null ? "The tablet did not answer" : r.optString("message"), android.widget.Toast.LENGTH_LONG).show();
                }
                loadTablet();
            });
        }));
        return b;
    }

    /** Join Wi-Fi, in Connections: the networks in range, then the password. */
    private void addWifiRow() {
        LinearLayout row = row(null, R_WIFI, "Wi-Fi", "Join a network", false, null, null);
        View r = row.getChildAt(0);
        android.widget.ImageView chevron = new android.widget.ImageView(this);
        chevron.setImageResource(dev.daysidestation.dayside.shellkit.R.drawable.dayside_ic_chevron);
        chevron.setImageTintList(android.content.res.ColorStateList.valueOf(t.inkMuted));
        chevron.setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_NO);
        ((LinearLayout) r).addView(chevron, new LinearLayout.LayoutParams(dp(24), dp(24)));
        r.setBackground(t.pressable(null));
        r.setContentDescription("Wi-Fi. Join a network");
        r.setOnClickListener(v -> pickNetwork());
        dev.daysidestation.dayside.shellkit.UiTelemetry.tag(r, "device.wifi");
        wifiRow = row;
        addRow(connections(), row);
    }

    private void pickNetwork() {
        android.widget.Toast.makeText(this, "Looking for networks...", android.widget.Toast.LENGTH_SHORT).show();
        worker.execute(() -> {
            JSONObject r = tablet("{\"op\":\"scan\"}");
            org.json.JSONArray nets = r == null ? null : r.optJSONArray("networks");
            main.post(() -> {
                if (isFinishing() || isDestroyed()) return;
                java.util.List<String> names = new java.util.ArrayList<>();
                if (nets != null) for (int i = 0; i < nets.length(); i++) names.add(nets.optString(i));
                names.add("Another network...");
                final int other = names.size() - 1;
                new android.app.AlertDialog.Builder(this)
                        .setTitle(names.size() == 1 ? "No network found: type its name" : "Join Wi-Fi")
                        .setItems(names.toArray(new String[0]), (d, which) -> askPassword(which == other ? null : names.get(which)))
                        .setNegativeButton("Cancel", null)
                        .show();
            });
        });
    }

    private void askPassword(String picked) {
        LinearLayout form = column();
        form.setPadding(dp(Space.XL), dp(Space.S), dp(Space.XL), 0);
        android.widget.EditText ssid = new android.widget.EditText(this);
        ssid.setHint("Network name");
        ssid.setSingleLine(true);
        if (picked == null) form.addView(ssid);
        else ssid.setText(picked);
        android.widget.EditText pw = new android.widget.EditText(this);
        pw.setHint("Password");
        pw.setSingleLine(true);
        pw.setInputType(android.text.InputType.TYPE_CLASS_TEXT | android.text.InputType.TYPE_TEXT_VARIATION_PASSWORD);
        // Nothing typed here is recorded: no touch on it reaches telemetry.
        dev.daysidestation.dayside.shellkit.UiTelemetry.secret(form);
        form.addView(pw);
        new android.app.AlertDialog.Builder(this)
                .setTitle(picked == null ? "Another network" : picked)
                .setView(form)
                .setPositiveButton("Join", (d, w) -> {
                    String name = ssid.getText().toString().trim();
                    if (name.isEmpty()) return;
                    JSONObject req = new JSONObject();
                    try { req.put("op", "join").put("ssid", name).put("password", pw.getText().toString()); }
                    catch (Exception never) { return; }
                    worker.execute(() -> {
                        JSONObject r = tablet(req.toString());
                        main.post(() -> {
                            if (isFinishing() || isDestroyed()) return;
                            android.widget.Toast.makeText(this, r != null && r.optBoolean("ok") ? "Saved and joining " + name
                                    : "Not joined: " + (r == null ? "the tablet did not answer" : r.optString("message")), android.widget.Toast.LENGTH_LONG).show();
                        });
                    });
                })
                .setNegativeButton("Cancel", null)
                .show();
    }

    /** The battery budget, where the build has a push link; a device without one shows no Battery group. */
    private void loadBattery() {
        worker.execute(() -> {
            JSONObject status;
            try {
                status = new JSONObject(PayloadPort.named(BATTERY_PORT).call("{\"op\":\"status\"}", WAIT_MS));
            } catch (Exception noPushLink) {
                status = null;
            }
            JSONObject answer = status;
            main.post(() -> {
                if (isFinishing() || isDestroyed() || answer == null) return;
                String next = answer.toString();
                if (next.equals(batteryShown)) return;
                batteryShown = next;
                renderBattery(answer);
            });
        });
    }

    /** Whether the Battery card is open; kept across a re-render. */
    private boolean batteryOpen;

    /**
     * One row, collapsed: the headline, the measure nearest its budget as a percentage, and its bar. A tap opens
     * every measure against its budget and the notifications shown smaller.
     */
    private void renderBattery(JSONObject status) {
        if (batteryBox == null) batteryBox = group(deviceCards, "Battery");
        batteryBox.removeAllViews();
        boolean saving = DeviceBattery.saving(status);
        java.util.List<DeviceBattery.Meter> meters = DeviceBattery.meters(status);
        DeviceBattery.Meter closest = DeviceBattery.closest(meters);
        boolean over = closest != null && closest.over;

        LinearLayout top = new LinearLayout(this);
        top.setGravity(Gravity.CENTER_VERTICAL);
        top.setMinimumHeight(dp(64));
        top.setPadding(dp(Space.M), dp(Space.S), dp(Space.M), dp(Space.S));
        android.widget.ImageView badge = new android.widget.ImageView(this);
        badge.setImageResource(R_BATTERY);
        badge.setImageTintList(android.content.res.ColorStateList.valueOf(saving ? t.attention : t.primary));
        badge.setBackground(t.round(t.surfaceVariant, Radius.SMALL));
        badge.setPadding(dp(8), dp(8), dp(8), dp(8));
        badge.setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_NO);
        top.addView(badge, new LinearLayout.LayoutParams(dp(40), dp(40)));
        LinearLayout words = column();
        words.setPaddingRelative(dp(Space.M), 0, dp(Space.S), 0);
        String headline = DeviceBattery.headline(status), summary = DeviceBattery.summary(closest);
        words.addView(t.text(this, headline, Type.BODY, t.ink, true));
        words.addView(t.text(this, summary, Type.LABEL, over ? t.attention : t.inkMuted, false));
        if (closest != null) {
            LinearLayout.LayoutParams bp = new LinearLayout.LayoutParams(-1, dp(10));
            bp.topMargin = dp(Space.XS);
            words.addView(new MeterBar(this, closest), bp);
        }
        top.addView(words, new LinearLayout.LayoutParams(0, -2, 1));
        android.widget.ImageView chevron = new android.widget.ImageView(this);
        chevron.setImageResource(dev.daysidestation.dayside.shellkit.R.drawable.dayside_ic_chevron);
        chevron.setImageTintList(android.content.res.ColorStateList.valueOf(t.inkMuted));
        chevron.setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_NO);
        top.addView(chevron, new LinearLayout.LayoutParams(dp(24), dp(24)));
        top.setBackground(t.pressable(null));
        batteryBox.addView(top);

        LinearLayout open = column();
        open.setPadding(dp(Space.M + 40 + Space.M), 0, dp(Space.M), dp(Space.M));
        String detail = DeviceBattery.detail(status);
        if (!detail.isEmpty()) open.addView(t.text(this, detail, Type.LABEL, t.attention, false));
        for (DeviceBattery.Meter m : meters) {
            LinearLayout labels = new LinearLayout(this);
            labels.setPadding(0, dp(Space.S), 0, 0);
            labels.addView(t.text(this, m.name, Type.LABEL, t.ink, false), new LinearLayout.LayoutParams(0, -2, 1));
            labels.addView(t.text(this, m.reading, Type.LABEL, m.over ? t.attention : t.inkMuted, false));
            labels.setContentDescription(m.name + ", " + m.reading + (m.over ? ", over budget" : ""));
            open.addView(labels);
            open.addView(new MeterBar(this, m), new LinearLayout.LayoutParams(-1, dp(10)));
        }
        JSONArray downs = DeviceBattery.downgrades(status);
        java.text.DateFormat time = android.text.format.DateFormat.getTimeFormat(this);
        TextView smaller = t.text(this, downs.length() == 0
                ? "No notification shown smaller. The mark on each bar is its budget."
                : "Shown smaller to save battery:", Type.LABEL, t.inkMuted, false);
        smaller.setPadding(0, dp(Space.M), 0, 0);
        open.addView(smaller);
        for (int i = 0; i < Math.min(5, downs.length()); i++) {
            JSONObject d = downs.optJSONObject(i);
            if (d == null) continue;
            open.addView(t.text(this, DeviceBattery.downgradeTitle(d) + " · "
                    + DeviceBattery.downgradeAsked(d, time.format(new java.util.Date(d.optLong("at")))), Type.LABEL, t.ink, false));
        }
        open.setVisibility(batteryOpen ? View.VISIBLE : View.GONE);
        chevron.setRotation(batteryOpen ? -90 : 90);
        batteryBox.addView(open);
        String said = "Battery, " + headline + ". " + summary;
        top.setContentDescription(said + (batteryOpen ? ". Hide details" : ". Show details"));
        top.setOnClickListener(v -> {
            batteryOpen = !batteryOpen;
            open.setVisibility(batteryOpen ? View.VISIBLE : View.GONE);
            chevron.setRotation(batteryOpen ? -90 : 90);
            top.setContentDescription(said + (batteryOpen ? ". Hide details" : ". Show details"));
        });
        dev.daysidestation.dayside.shellkit.UiTelemetry.tag(top, "device.battery");
    }

    /** A measure's bar: the track, the fill (attention past the budget), and a mark at the budget. */
    private final class MeterBar extends View {
        private final DeviceBattery.Meter m;
        private final android.graphics.Paint paint = new android.graphics.Paint(android.graphics.Paint.ANTI_ALIAS_FLAG);
        private final android.graphics.RectF box = new android.graphics.RectF();

        MeterBar(Context c, DeviceBattery.Meter m) {
            super(c);
            this.m = m;
            setImportantForAccessibility(IMPORTANT_FOR_ACCESSIBILITY_NO);
        }

        @Override protected void onDraw(android.graphics.Canvas canvas) {
            float w = getWidth(), h = getHeight(), bar = dp(8), top = (h - bar) / 2, r = bar / 2;
            paint.setColor(t.surfaceVariant);
            box.set(0, top, w, top + bar);
            canvas.drawRoundRect(box, r, r, paint);
            if (m.measured && m.fill > 0) {
                paint.setColor(m.over ? t.attention : t.primary);
                box.set(0, top, Math.max(bar, w * m.fill), top + bar);
                canvas.drawRoundRect(box, r, r, paint);
            }
            if (m.budgetAt > 0) {
                paint.setColor(t.ink);
                float x = w * m.budgetAt, half = Math.max(1, dp(1));
                canvas.drawRect(x - half, 0, x + half, h, paint);
            }
        }
    }

    // ── the page ──────────────────────────────────────────────────────────────

    private void showWaiting(String words) {
        cards.removeAllViews();
        rendered = "";
        cards.addView(t.text(this, words, Type.BODY, t.inkMuted, false));
    }

    private void render(JSONObject page) {
        String next = page.toString();
        if (next.equals(rendered)) return;
        rendered = next;
        statement.setText(PrivacyWords.statement(page.optString("server", "")));
        cards.removeAllViews();
        JSONArray entries = page.optJSONArray("entries");
        if (entries != null && entries.length() > 0) {
            LinearLayout group = group("Permissions");
            for (int i = 0; i < entries.length(); i++) {
                JSONObject e = entries.optJSONObject(i);
                if (e != null) addRow(group, entryRow(e));
            }
        }
        JSONObject location = page.optJSONObject("location");
        if (location != null) {
            String state = location.optString("state", "");
            LinearLayout group = group(PrivacyWords.LOCATION_TITLE);
            addRow(group, row("location", R_LOCATION, PrivacyWords.LOCATION_TITLE,
                    PrivacyWords.location(state, location.optString("detail", "")), "refused".equals(state), null, null));
        }
        JSONArray keys = page.optJSONArray("keys");
        if (keys != null && keys.length() > 0) {
            LinearLayout group = group(PrivacyWords.KEYS_TITLE);
            group.setTag("keys");
            for (int i = 0; i < keys.length(); i++) {
                JSONObject k = keys.optJSONObject(i);
                if (k == null) continue;
                String purpose = k.optString("purpose");
                addRow(group, row(null, "biometric".equals(purpose) ? R_FINGERPRINT : R_KEY, PrivacyWords.keyPurpose(purpose),
                        PrivacyWords.keyStatus(k.optString("status")), false, null, null));
            }
            TextView note = line(PrivacyWords.KEYS_NOTE, Type.LABEL, t.inkMuted, Space.XS);
            note.setPadding(dp(Space.XS), dp(Space.XS), dp(Space.XS), 0);
            cards.addView(note);
        }
        int y = keepScrollY;
        keepScrollY = -1;
        if (y >= 0) scroll.post(() -> scroll.scrollTo(0, y));
        bringFocusIntoView();
    }

    private static final int R_LOCATION = dev.daysidestation.dayside.shellkit.R.drawable.dayside_ic_location;
    private static final int R_FINGERPRINT = dev.daysidestation.dayside.shellkit.R.drawable.dayside_ic_fingerprint;
    private static final int R_KEY = dev.daysidestation.dayside.shellkit.R.drawable.dayside_ic_key;

    /** The Material icon for a permission's check (Apache 2.0, shell-kit). */
    private static int iconFor(String check) {
        switch (check) {
            case "postNotifications": return dev.daysidestation.dayside.shellkit.R.drawable.dayside_ic_notifications;
            case "fullScreenIntent": return dev.daysidestation.dayside.shellkit.R.drawable.dayside_ic_fullscreen;
            case "batteryUnrestricted": return dev.daysidestation.dayside.shellkit.R.drawable.dayside_ic_battery;
            case "nfcOn": return dev.daysidestation.dayside.shellkit.R.drawable.dayside_ic_nfc;
            case "biometricEnrolled": return R_FINGERPRINT;
            case "activityRecognition": return dev.daysidestation.dayside.shellkit.R.drawable.dayside_ic_walk;
            case "fineLocation": case "backgroundLocation": case "locationOn": return R_LOCATION;
            case "microphone": return dev.daysidestation.dayside.shellkit.R.drawable.dayside_ic_mic;
            case "camera": return dev.daysidestation.dayside.shellkit.R.drawable.dayside_ic_camera;
            case "nearbyDevices": return dev.daysidestation.dayside.shellkit.R.drawable.dayside_ic_bluetooth;
            case "installApps": return dev.daysidestation.dayside.shellkit.R.drawable.dayside_ic_download;
            case "appOnly": return dev.daysidestation.dayside.shellkit.R.drawable.dayside_ic_list;
            default: return dev.daysidestation.dayside.shellkit.R.drawable.dayside_ic_shield;
        }
    }

    /**
     * A permission as one row: its icon, its name, Allowed / Not allowed / Off, and its switch where it has one.
     * A tap opens what it is for, where its data goes and the Android settings button under it.
     */
    private View entryRow(JSONObject e) {
        String id = e.optString("id"), label = e.optString("label", id), check = e.optString("check", "");
        boolean switchable = e.optBoolean("switchable"), on = e.optBoolean("on", true), granted = e.optBoolean("granted");
        boolean onUse = e.optBoolean("onUse");
        String status = PrivacyWords.status(switchable, on, granted, onUse);
        Switch control;
        if (switchable) {
            control = Toggle.create(this, on, label);
            // Set before the listener, and the page is drawn anew after each change: only the person moves it.
            control.setOnCheckedChangeListener((button, checked) -> setSwitch(id, label, checked, (Switch) button));
        } else {
            // Every row has a switch. Where the only off is Android's own grant, it shows the grant and
            // moving it opens Android's screen for it; the page redraws from the real state on return.
            control = Toggle.create(this, granted, label);
            control.setContentDescription(label + ", " + PrivacyWords.ANDROID_SWITCH);
            control.setOnCheckedChangeListener((button, checked) -> {
                button.setChecked(!checked);
                dev.daysidestation.dayside.shellkit.UiTelemetry.note("Privacy", "privacy.grant-screen", "check", check, "granted", granted);
                if (!SpecialPermissionChecks.openGrantScreen(this, check)) {
                    Toast.makeText(this, "Open Settings to change " + label, Toast.LENGTH_SHORT).show();
                }
            });
        }
        LinearLayout details = column();
        details.setPadding(dp(Space.M + 40 + Space.M), 0, dp(Space.M), dp(Space.XS));
        String uses = e.optString("uses", "");
        if (!uses.isEmpty()) details.addView(line(uses, Type.LABEL, t.ink, 0));
        String sendsTo = e.optString("sendsTo", "");
        if (!sendsTo.isEmpty()) details.addView(line(PrivacyWords.GOES_TO + sendsTo, Type.LABEL, t.inkMuted, Space.XS));
        if (!check.isEmpty()) {
            TextView settings = Buttons.text(this, PrivacyWords.ANDROID_SETTINGS);
            settings.setContentDescription(PrivacyWords.ANDROID_SETTINGS + ", " + label);
            settings.setOnClickListener(v -> {
                if (!SpecialPermissionChecks.openGrantScreen(this, check)) {
                    Toast.makeText(this, "Open Settings to allow " + label, Toast.LENGTH_SHORT).show();
                }
            });
            LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(-2, -2);
            lp.setMarginStart(-dp(Space.M));
            details.addView(settings, lp);
        }
        details.setVisibility(View.GONE);
        if (!switchable) details.addView(line(PrivacyWords.ANDROID_SWITCH_NOTE, Type.LABEL, t.inkMuted, Space.XS), 0);
        return row(PrivacyWords.entryFocus(id), iconFor(check), label, status, "Not allowed".equals(status), control, details);
    }

    /**
     * One row: a 40 dp icon tile, the name over its state, and at the end a switch, or a chevron when the row
     * opens details. {@code tag} names it for a notice's focus (null for none).
     */
    private LinearLayout row(String tag, int icon, String name, String state, boolean attention, Switch control, View details) {
        LinearLayout wrap = column();
        if (tag != null) wrap.setTag(tag);
        LinearLayout r = new LinearLayout(this);
        r.setGravity(Gravity.CENTER_VERTICAL);
        r.setMinimumHeight(dp(64));
        r.setPadding(dp(Space.M), dp(Space.S), dp(Space.M), dp(Space.S));
        android.widget.ImageView badge = new android.widget.ImageView(this);
        badge.setImageResource(icon);
        badge.setImageTintList(android.content.res.ColorStateList.valueOf(attention ? t.attention : t.primary));
        badge.setBackground(t.round(t.surfaceVariant, Radius.SMALL));
        badge.setPadding(dp(8), dp(8), dp(8), dp(8));
        badge.setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_NO);
        r.addView(badge, new LinearLayout.LayoutParams(dp(40), dp(40)));
        LinearLayout words = column();
        words.setPaddingRelative(dp(Space.M), 0, dp(Space.S), 0);
        words.addView(t.text(this, name, Type.BODY, t.ink, true));
        if (state != null && !state.isEmpty()) words.addView(t.text(this, state, Type.LABEL, attention ? t.attention : t.inkMuted, false));
        r.addView(words, new LinearLayout.LayoutParams(0, -2, 1));
        if (control != null) r.addView(control);
        wrap.addView(r);
        if (details != null) {
            android.widget.ImageView chevron = new android.widget.ImageView(this);
            chevron.setImageResource(dev.daysidestation.dayside.shellkit.R.drawable.dayside_ic_chevron);
            chevron.setImageTintList(android.content.res.ColorStateList.valueOf(t.inkMuted));
            chevron.setRotation(90);
            chevron.setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_NO);
            if (control == null) r.addView(chevron, new LinearLayout.LayoutParams(dp(24), dp(24)));
            else {
                LinearLayout.LayoutParams clp = new LinearLayout.LayoutParams(dp(24), dp(24));
                clp.setMarginStart(dp(Space.S));
                r.addView(chevron, 2, clp);
            }
            wrap.addView(details);
            r.setBackground(t.pressable(null));
            r.setContentDescription(name + ", " + state + ". Details");
            r.setOnClickListener(v -> {
                boolean open = details.getVisibility() != View.VISIBLE;
                details.setVisibility(open ? View.VISIBLE : View.GONE);
                chevron.setRotation(open ? -90 : 90);
            });
        } else {
            r.setContentDescription(name + ", " + state);
        }
        return wrap;
    }

    /** A titled group: a small heading over one rounded container whose rows are split by hairlines. */
    private LinearLayout group(String heading) { return group(cards, heading); }

    private LinearLayout group(LinearLayout into, String heading) {
        TextView h = t.text(this, heading, Type.LABEL, t.inkMuted, true);
        h.setPadding(dp(Space.XS), dp(Space.L), 0, dp(Space.XS));
        if (android.os.Build.VERSION.SDK_INT >= 28) h.setAccessibilityHeading(true);
        into.addView(h);
        LinearLayout g = column();
        g.setBackground(t.round(t.surface, Radius.MEDIUM));
        g.setClipToOutline(true);
        into.addView(g, new LinearLayout.LayoutParams(-1, -2));
        return g;
    }

    private void addRow(LinearLayout group, View row) {
        if (group.getChildCount() > 0) {
            View rule = new View(this);
            rule.setBackgroundColor(t.background);
            LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(-1, Math.max(1, dp(1) / 2));
            lp.setMarginStart(dp(Space.M + 40 + Space.M));
            group.addView(rule, lp);
        }
        group.addView(row);
    }

    private TextView line(String words, Type type, int color, int topDp) {
        TextView v = t.text(this, words, type, color, false);
        v.setPadding(0, dp(topDp), 0, 0);
        return v;
    }

    /** Once per open (or per notice tapped while open): scroll to the card and light it up briefly. */
    /** Once, at the first render after the focus was set: a card that is not on the page is not waited for. */
    private void bringFocusIntoView() {
        String wanted = focus;
        focus = "";
        if (wanted.isEmpty()) return;
        View target = cards.findViewWithTag(wanted);
        if (target == null) return;
        scroll.post(() -> {
            int y = 0;
            for (View v = target; v != null && v != scroll; v = (View) v.getParent()) y += v.getTop();
            scroll.smoothScrollTo(0, Math.max(0, y - dp(Space.L)));
            android.graphics.drawable.Drawable was = target.getBackground();
            target.setBackground(t.round(t.attentionContainer, Radius.MEDIUM));
            main.postDelayed(() -> target.setBackground(was), HIGHLIGHT_MS);
        });
    }

    private LinearLayout column() {
        LinearLayout layout = new LinearLayout(this);
        layout.setOrientation(LinearLayout.VERTICAL);
        return layout;
    }

    private int dp(int v) { return Space.px(this, v); }
}
