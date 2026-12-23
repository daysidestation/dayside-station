package dev.daysidestation.dayside.cap.widgets.shell;

import dev.daysidestation.dayside.api.MediaPartition;
import dev.daysidestation.dayside.shellkit.MediaHistory;

import android.app.Activity;
import android.app.AlertDialog;
import android.app.PendingIntent;
import android.appwidget.AppWidgetManager;
import android.content.ComponentName;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.ShortcutInfo;
import android.content.pm.ShortcutManager;
import android.graphics.Bitmap;
import dev.daysidestation.dayside.shellkit.ThemeColors;
import dev.daysidestation.dayside.shellkit.UiTelemetry;
import dev.daysidestation.dayside.shellkit.NowPlayingNote;
import dev.daysidestation.dayside.shellkit.PlaylistArtwork;
import android.graphics.drawable.Icon;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.view.accessibility.AccessibilityNodeInfo;
import android.widget.*;

import dev.daysidestation.dayside.api.PayloadPort;
import dev.daysidestation.dayside.shellkit.AdaptiveGrid;
import dev.daysidestation.dayside.shellkit.AdaptiveNav;
import dev.daysidestation.dayside.shellkit.DaysideTheme;
import dev.daysidestation.dayside.shellkit.ListItem;
import dev.daysidestation.dayside.shellkit.MaxWidthFrame;
import dev.daysidestation.dayside.shellkit.Motion;
import dev.daysidestation.dayside.shellkit.Shelf;
import dev.daysidestation.dayside.shellkit.Space;
import dev.daysidestation.dayside.shellkit.WindowClass;
import dev.daysidestation.dayside.shellkit.DaysideTheme.Radius;
import dev.daysidestation.dayside.shellkit.DaysideTheme.Type;
import dev.daysidestation.dayside.shellkit.ShellStart;
import dev.daysidestation.dayside.shellkit.PlaylistWidgetState;
import dev.daysidestation.dayside.shellkit.SurfaceCache;
import dev.daysidestation.dayside.shellkit.DrivingRadioSettings;
import dev.daysidestation.dayside.shellkit.LauncherCaptureShortcut;

import org.json.JSONArray;
import org.json.JSONObject;

import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/** The phone launcher. Incoming intents never select or run an action. */
public class PhoneHomeActivity extends Activity {
    private final MediaHistory history = new MediaHistory();
    private static final String NOW_PLAYING = "dev.daysidestation.dayside.cap.mediaservice.shell.NowPlayingActivity";
    private final dev.daysidestation.dayside.shellkit.TapGuard playGuard = new dev.daysidestation.dayside.shellkit.TapGuard();
    // Bookmarks, actions, Continue and the screens list are asked at once, not one behind another.
    private final ExecutorService worker = Executors.newFixedThreadPool(4);
    private JSONArray pages = new JSONArray();
    private JSONArray configuredActions = new JSONArray();
    private LinearLayout column;
    /**
     * The grid the rows being added go into (design system: boxed choices, flat list items or
     * game tiles flow into columns by the window's width); a section heading ends it.
     */
    private AdaptiveGrid grid;
    private int gridKind;
    private static final int GRID_BOXES = 1, GRID_LIST = 2, GRID_COVERS = 4;
    /** The window's size class (Material 3), read each time the home is drawn. */
    private WindowClass wc = WindowClass.COMPACT;
    private LinearLayout placementPanel;
    private PlacementStore placements;
    private final List<View> setupRows = new ArrayList<>();
    private final Handler timer = new Handler(android.os.Looper.getMainLooper());
    private final Runnable placementTimeout = this::drawPlacement;
    /** Requests whose "Android did not confirm" is already logged (drawPlacement runs often). */
    private final java.util.Set<String> unconfirmedLogged = new java.util.HashSet<>();
    private String addedSeen = "";
    /** The confirmed placement requests already shown, so each new one is announced once. */
    private java.util.Set<String> confirmedSeen = new java.util.HashSet<>();
    private final SharedPreferences.OnSharedPreferenceChangeListener placementChanged =
            (prefs, key) -> onPlacementChanged();
    private final ExecutorService artworkWorker = Executors.newFixedThreadPool(3);
    private LinearLayout playlistScreen;
    private LinearLayout playlistGrid;
    private LinearLayout playlistRow;
    private TextView playlistStatus;
    private boolean observingPlacement;
    /** The Services (bookmarks) and Capture (actions) answers: until each comes only its tab says it is loading. */
    private boolean pagesLoaded, actionsLoaded;
    private String pagesError, actionsError;
    /** A wait for the payload to attach, after which the failed loads run again on their own. */
    private boolean retryArmed;
    private boolean launcherPicker;
    private DaysideTheme t;

    @Override protected void attachBaseContext(android.content.Context base) {
        super.attachBaseContext(DaysideTheme.wrap(base));
    }

    @Override protected void onCreate(Bundle state) {
        super.onCreate(state);
        // Its navigation carries a locked tablet's Lock as its last destination (AdaptiveNav).
        dev.daysidestation.dayside.shellkit.LockControl.ownSlot(getClass().getName());
        // Covers of collections kept on this phone show offline (media-service saves them).
        dev.daysidestation.dayside.shellkit.PlaylistArtwork.useKept(new java.io.File(MediaPartition.files(getFilesDir()), "kept-art"));
        dev.daysidestation.dayside.shellkit.UiTelemetry.install(this);
        t = DaysideTheme.of(this);
        launcherPicker = Intent.ACTION_CREATE_SHORTCUT.equals(getIntent().getAction());
        if (launcherPicker) setResult(RESULT_CANCELED);
        // One category of games, opened from the Library's Games tiles: that category's games alone, no tabs.
        gamesGroup = launcherPicker ? null : getIntent().getStringExtra(EXTRA_GAMES_GROUP);
        if (gamesGroup != null) tab = HomeSections.GAMES;
        placements = new PlacementStore(this);
        swipe = makeSwipe();
        addedSeen = placements.addedSignature();
        confirmedSeen = placements.addedRequestIds();
        getWindow().setStatusBarColor(t.background);
        getWindow().setNavigationBarColor(t.background);
        // Dark bar icons on the light page; the system's light icons on the dark one.
        getWindow().getDecorView().setSystemUiVisibility(t.dark ? 0 : View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR
                | View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR);
        ShellStart.ensure(this);
        // The screens in the top row of the share sheet (Direct Share), refreshed on every start; absent in a build without quick-input.
        try { Class.forName("dev.daysidestation.dayside.cap.quickinput.shell.DirectSharePublisher").getMethod("refreshAsync", android.content.Context.class).invoke(null, this); }
        catch (ReflectiveOperationException | RuntimeException absent) { /* no sharing in this build */ }
        draw();
        refresh();
    }

    @Override protected void onStart() {
        super.onStart();
        // Opened: kept downloads catch up (after an update, a reboot), kept lists re-sync online.
        keepJob("resync-open", "");
        if (mini != null) mini.start();
        dev.daysidestation.dayside.shellkit.LiveDownloads.listen(liveRedraw);
        if (keptBox != null) fillKept();   // a collection kept from Now playing shows on return (in place)
        if (continueBox != null && continueBox.getParent() != null) {
            // Redrawn from the last answer (the offline marks follow the network now), then asked
            // again: a book marked finished or hidden elsewhere leaves at once, not minutes later.
            loadContinue(continueBox);
        }
        if (watchingBox != null && watchingBox.getParent() != null) loadWatching(watchingBox);
        timer.post(livePoll);
        timer.post(playingPoll);
        if (!launcherPicker) {
            observingPlacement = true;
            placements.prefs.registerOnSharedPreferenceChangeListener(placementChanged);
            drawPlacement();
            // Back from Home (an icon removed there) or from a game: each game's state is asked again.
            if ((tab == HomeSections.GAMES || gamesBox != null) && pageHost != null) loadGames();
            // The kept list does not say where the games go (kept before games.placement): asked once,
            // so the bar and the Play tab follow the device file without a visit to the Games tab.
            else if (pageHost != null && gamesOnDevice() && !placementKnown()) loadGames();
        }
    }

    private boolean placementKnown() {
        JSONObject known = gamesKnown();
        return known != null && known.has("placement");
    }

    @Override protected void onStop() {
        if (mini != null) mini.stop();
        observingPlacement = false;
        placements.prefs.unregisterOnSharedPreferenceChangeListener(placementChanged);
        timer.removeCallbacks(placementTimeout);
        timer.removeCallbacks(keptTick);
        timer.removeCallbacks(gamePoll);
        timer.removeCallbacks(livePoll);
        timer.removeCallbacks(playingPoll);
        ++activityRead;
        if (activityDialog != null) activityDialog.dismiss();
        showActivities(new JSONObject(),legacyPlaying);
        dev.daysidestation.dayside.shellkit.LiveDownloads.unlisten(liveRedraw);
        super.onStop();
    }

    @Override protected void onDestroy() {
        if (mini != null) mini.release();
        worker.shutdownNow();
        artworkWorker.shutdownNow();
        super.onDestroy();
    }

    private interface Reply { void accept(JSONObject reply); }

    private void call(String port, String body, Reply success) {
        call(port, body, success, this::toast);
    }

    /**
     * Asks the payload on {@code port}. A cold start is waited for as long as the loader
     * gives a payload to start (PayloadReady), never dropped after a shorter timer; the
     * failure words are "Starting Dayside…" while it still starts, or the loader's own.
     */
    private void call(String port, String body, Reply success, java.util.function.Consumer<String> failure) {
        call(port, body, 1000, success, failure);
    }

    private void call(String port, String body, long waitMs, Reply success, java.util.function.Consumer<String> failure) {
        // The service is on demand: Android stops it after a while in the background, so a screen
        // left open can come back to no payload. Start it again before asking.
        ShellStart.ensure(this);
        worker.execute(() -> {
            try {
                dev.daysidestation.dayside.shellkit.PayloadReady.Answer ready = dev.daysidestation.dayside.shellkit.PayloadReady.await(port);
                if (!ready.ready()) {
                    runOnUiThread(() -> { if (!isDestroyed() && !isFinishing()) failure.accept(ready.words()); });
                    return;
                }
                JSONObject result = new JSONObject(PayloadPort.named(port).call(body, waitMs));
                runOnUiThread(() -> { if (!isDestroyed() && !isFinishing()) success.accept(result); });
            } catch (Exception e) {
                runOnUiThread(() -> {
                    if (isDestroyed() || isFinishing()) return;
                    String message = e instanceof PayloadPort.NotReadyException ? dev.daysidestation.dayside.shellkit.PayloadReady.STARTING : e.getMessage();
                    failure.accept(message == null ? "Could not complete the action." : message);
                });
            }
        });
    }

    private JSONObject request(String op, String... fields) {
        JSONObject result = new JSONObject();
        try {
            result.put("op", op);
            for (int i = 0; i < fields.length; i += 2) result.put(fields[i], fields[i + 1]);
        } catch (org.json.JSONException invalid) { throw new IllegalArgumentException(invalid); }
        return result;
    }

    /**
     * Asks for the bookmarks (Services) and the actions (Capture), both at once. The tabs, Play
     * and Devices are drawn before either answers; only the tab whose answer it is redraws.
     * A load that could not run (Dayside still starting) runs again on its own the moment
     * the payload attaches: there is no Try again to press.
     */
    private void refresh() {
        if (!pagesLoaded) pagesError = null;
        if (!actionsLoaded) actionsError = null;
        seedFromLast();
        SharedPreferences last = getSharedPreferences("dayside.home", MODE_PRIVATE);
        call("phone-bookmarks", request("list").toString(), result -> {
            pages = result.optJSONArray("items");
            if (pages == null) pages = new JSONArray();
            pagesLoaded = pagesFresh = true;
            pagesError = null;
            last.edit().putString("pages", pages.toString()).apply();
            answered(0);
        }, message -> { pagesError = message; answered(0); retryWhenAttached("phone-bookmarks"); });
        call("phone-pin-action", "", actions -> {
            configuredActions = actions.optJSONArray("items");
            if (configuredActions == null) configuredActions = new JSONArray();
            actionsLoaded = actionsFresh = true;
            actionsError = null;
            last.edit().putString("actions", configuredActions.toString()).apply();
            answered(1);
        }, message -> { actionsError = message; answered(1); retryWhenAttached("phone-pin-action"); });
    }

    /** This payload run's own answers have come (the shown ones may be the last run's). */
    private boolean pagesFresh, actionsFresh;

    /**
     * A cold start draws Services and Capture from the last answers at once (audit H17: they
     * said "Loading…" until the payload was up); this run's answers replace them.
     */
    private void seedFromLast() {
        SharedPreferences last = getSharedPreferences("dayside.home", MODE_PRIVATE);
        try {
            if (!pagesLoaded && last.contains("pages")) { pages = new JSONArray(last.getString("pages", "[]")); pagesLoaded = true; }
            if (!actionsLoaded && last.contains("actions")) {
                configuredActions = new JSONArray(last.getString("actions", "[]"));
                actionsLoaded = true;
            }
        } catch (Exception unreadable) { /* asked afresh */ }
    }

    /** An answer for tab {@code which} came: that tab is redrawn when it is the one showing. */
    private void answered(int which) {
        if (launcherPicker) { rebuildPage(); return; }
        // The bar shows Games only on a device with game actions, which this answer says.
        if (which == HomeSections.CAPTURE && nav != null) fillTabs();
        if (playlistScreen == null && tab == which) rebuildPage();
    }

    /** Waits (off the main thread) for the payload's port, then loads again. One wait at a time. */
    private void retryWhenAttached(String port) {
        if (retryArmed) return;
        retryArmed = true;
        new Thread(() -> {
            boolean attached = PayloadPort.named(port).awaitReady(10 * 60_000L);
            runOnUiThread(() -> {
                retryArmed = false;
                if (attached && !isDestroyed() && !isFinishing() && (!pagesFresh || !actionsFresh)) refresh();
            });
        }, "Dayside-home-retry").start();
    }

    private static final String[] TABS = HomeSections.NAMES;
    /** The section shown (HomeSections: 0 Services, 1 Capture, 2 Play, 3 Devices); a cold start opens on Play. */
    private int tab = HomeSections.first();
    /** Made in onCreate: a detector needs the activity's context, which does not exist yet at construction. */
    private android.view.GestureDetector swipe;

    private android.view.GestureDetector makeSwipe() {
        return new android.view.GestureDetector(this,
                new android.view.GestureDetector.SimpleOnGestureListener() {
                    @Override public boolean onFling(android.view.MotionEvent down, android.view.MotionEvent up, float vx, float vy) {
                        // A clear sideways flick on the tabs' page moves to the next or previous tab.
                        if (!tabsShown() || Math.abs(vx) < 900 || Math.abs(vx) < Math.abs(vy) * 1.8f) return false;
                        // A flick along a shelf scrolls the shelf, not the tabs.
                        if (inShelf(down)) return false;
                        // On Devices the panes take a sideways flick (SwipeTabs); past the first or last pane, the tabs.
                        if (devicesTabs != null && inView(devicesTabs, down)) {
                            int at = devicesTabs.pageAtDown();
                            if (vx < 0 ? at < devicesTabs.count() - 1 : at > 0) return false;
                        }
                        // The neighbour in the bar's order (Play, Capture, Devices, Services).
                        selectTab(HomeSections.step(tab, vx < 0 ? 1 : -1, gamesTab()), vx < 0 ? 1 : -1);
                        return false;
                    }
                });
    }

    /** The Continue shelf, whose sideways swipes are its own. */
    private View shelfView;

    private boolean inShelf(android.view.MotionEvent down) {
        if (down == null || shelfView == null || !shelfView.isShown()) return false;
        android.graphics.Rect r = new android.graphics.Rect();
        return shelfView.getGlobalVisibleRect(r) && r.contains((int) down.getRawX(), (int) down.getRawY());
    }

    private static boolean inView(View v, android.view.MotionEvent down) {
        if (down == null || v == null || !v.isShown()) return false;
        android.graphics.Rect r = new android.graphics.Rect();
        return v.getGlobalVisibleRect(r) && r.contains((int) down.getRawX(), (int) down.getRawY());
    }

    private boolean tabsShown() {
        return !launcherPicker && playlistScreen == null && gamesGroup == null;
    }

    /** The extra naming one category of games (a games.groups heading, or a console's name) to show alone. */
    static final String EXTRA_GAMES_GROUP = "dev.daysidestation.dayside.home.GAMES_GROUP";
    /** This screen shows one category of games (EXTRA_GAMES_GROUP), or null for the home with its tabs. */
    private String gamesGroup;

    @Override public boolean dispatchTouchEvent(android.view.MotionEvent event) {
        if (swipe != null) swipe.onTouchEvent(event);
        return super.dispatchTouchEvent(event);
    }

    @Override protected void onSaveInstanceState(Bundle state) {
        super.onSaveInstanceState(state);
        state.putInt("tab", tab);
    }

    @Override protected void onRestoreInstanceState(Bundle state) {
        super.onRestoreInstanceState(state);
        tab = gamesGroup != null ? HomeSections.GAMES : HomeSections.restored(state.getInt("tab", HomeSections.first()), gamesTab());
        if (tabsShown()) draw();
    }

    /** The bottom bar (a phone) or the navigation rail (a wider window). */
    private AdaptiveNav nav;
    private android.widget.FrameLayout pageHost;
    private View page;

    private void selectTab(int index, int direction) {
        if (gamesGroup != null) return;
        int next = Math.max(0, Math.min(TABS.length - 1, index));
        if (next == tab || pageHost == null) return;
        tab = next;
        fillTabs();
        fillTopBar();
        if (nav != null) nav.view().announceForAccessibility(TABS[tab]);
        // A quick second swipe: drop whatever is still sliding out before starting the next.
        for (int i = pageHost.getChildCount() - 1; i >= 0; i--) {
            View child = pageHost.getChildAt(i);
            if (child != page) {
                child.animate().cancel();
                pageHost.removeViewAt(i);
            }
        }
        View leaving = page;
        page = buildPage();
        pageHost.addView(page);
        // Games is drawn from the last answer and asked again: a game placed or removed elsewhere shows.
        if (tab == HomeSections.GAMES && gamesAnswer != null) loadGames();
        if (leaving == null || direction == 0) {
            if (leaving != null) pageHost.removeView(leaving);
            return;
        }
        // Both pages move: the old one out the way the finger went, the new one in behind it.
        int width = pageHost.getWidth() > 0 ? pageHost.getWidth() : getResources().getDisplayMetrics().widthPixels;
        android.view.animation.Interpolator ease = Motion.standard();
        page.setTranslationX(direction * width);
        page.animate().translationX(0).setDuration(Motion.MOVE_MS).setInterpolator(ease).start();
        leaving.animate().translationX(-direction * width).setDuration(Motion.MOVE_MS).setInterpolator(ease)
                .withEndAction(() -> pageHost.removeView(leaving)).start();
    }

    /**
     * The navigation (design sweep D2; design system 2026-11-28): Play, Capture, Devices,
     * Services (and Games after Play on a device with games), each an icon and its name, as a
     * bottom bar on a phone and a navigation rail from 600 dp up (shell-kit AdaptiveNav). The
     * selected one is ink with a soft indicator behind its icon; the others are muted.
     */
    private void fillTabs() {
        if (nav == null) return;
        final boolean games = gamesTab();
        List<AdaptiveNav.Destination> destinations = new ArrayList<>();
        for (int section : HomeSections.order(games)) {
            destinations.add(new AdaptiveNav.Destination(section, TABS[section], navIcon(section)));
        }
        nav.badge(HomeSections.DEVICES, playingCount, "playing");
        nav.show(destinations, tab, d -> selectTab(d.key,
                HomeSections.position(d.key, games) > HomeSections.position(tab, games) ? 1 : -1));
    }

    private static int navIcon(int section) {
        switch (section) {
            case HomeSections.PLAY: return R.drawable.dayside_nav_play;
            case HomeSections.CAPTURE: return R.drawable.dayside_nav_capture;
            case HomeSections.DEVICES: return R.drawable.dayside_nav_devices;
            case HomeSections.GAMES: return R.drawable.dayside_nav_games;
            default: return R.drawable.dayside_nav_services;
        }
    }

    private LinearLayout topBar;

    /** The top bar: the section's name on the left, its actions on the right (Play: Search). */
    private void fillTopBar() {
        if (topBar == null) return;
        topBar.removeAllViews();
        if (gamesGroup != null) {
            android.widget.ImageButton back = new android.widget.ImageButton(this);
            android.content.res.TypedArray up = obtainStyledAttributes(new int[] { android.R.attr.homeAsUpIndicator });
            back.setImageDrawable(up.getDrawable(0));
            up.recycle();
            back.setImageTintList(android.content.res.ColorStateList.valueOf(t.ink));
            back.setBackground(t.pressable(DaysideTheme.round(0x00000000, dp(24))));
            back.setContentDescription("Back");
            back.setOnClickListener(v -> finish());
            LinearLayout.LayoutParams bp = new LinearLayout.LayoutParams(dp(48), dp(48));
            bp.setMarginEnd(dp(Space.XS));
            topBar.addView(back, bp);
            TextView title = t.text(this, gamesGroup, Type.TITLE, t.ink, true);
            if (android.os.Build.VERSION.SDK_INT >= 28) title.setAccessibilityHeading(true);
            topBar.addView(title, new LinearLayout.LayoutParams(0, -2, 1));
            return;
        }
        TextView name = t.text(this, launcherPicker ? "Choose a shortcut" : TABS[tab], Type.TITLE, t.ink, true);
        if (android.os.Build.VERSION.SDK_INT >= 28) name.setAccessibilityHeading(true); // API 28; the phone floor is 26
        if (!launcherPicker && (nav == null || !nav.rail())) {
            // The section's icon before its name (spec §13): the bottom bar's, 24 dp, muted.
            // A rail shows the same icon right beside it, so with a rail the name stands alone.
            ImageView icon = new ImageView(this);
            icon.setImageResource(navIcon(tab));
            icon.setImageTintList(android.content.res.ColorStateList.valueOf(t.inkMuted));
            icon.setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_NO);
            LinearLayout.LayoutParams ip = new LinearLayout.LayoutParams(dp(24), dp(24));
            ip.setMarginEnd(dp(12));
            topBar.addView(icon, ip);
        }
        topBar.addView(name, new LinearLayout.LayoutParams(0, -2, 1));
        if (!launcherPicker && tab == HomeSections.DEVICES && getPackageManager().resolveActivity(new Intent().setClassName(this, NFC_MANAGER), 0) != null) {
            android.widget.ImageButton editNfc = new android.widget.ImageButton(this);
            editNfc.setImageResource(dev.daysidestation.dayside.shellkit.R.drawable.dayside_ic_nfc);
            editNfc.setImageTintList(android.content.res.ColorStateList.valueOf(t.ink));
            editNfc.setBackground(t.pressable(DaysideTheme.round(0x00000000, dp(24))));
            editNfc.setContentDescription("NFC tags");
            editNfc.setTooltipText("NFC tags");
            // Shown at once on a phone home has let in before: the list can take longer than this page waits, and
            // the button went missing. Only home's own refusal takes it away; no answer changes nothing.
            android.content.SharedPreferences allowed = getSharedPreferences("nfc-manager", MODE_PRIVATE);
            boolean before = allowed.getBoolean("allowed", false);
            editNfc.setVisibility(before ? View.VISIBLE : View.GONE);
            call("nfc", request("manager", "action", "read").toString(), before ? 1000 : 6000, answer -> {
                boolean listed = answer.optBoolean("ok") && "listed".equals(answer.optString("status"));
                if (!listed && !"denied".equals(answer.optString("status"))) return;
                allowed.edit().putBoolean("allowed", listed).apply();
                editNfc.setVisibility(listed ? View.VISIBLE : View.GONE);
            }, ignored -> { });
            editNfc.setOnClickListener(v -> startActivity(new Intent().setClassName(this, NFC_MANAGER)));
            dev.daysidestation.dayside.shellkit.UiTelemetry.tag(editNfc, "devices.nfc-edit");
            topBar.addView(editNfc, new LinearLayout.LayoutParams(dp(48), dp(48)));
        }
        Intent privacy = new Intent().setClassName(this, PRIVACY);
        if (!launcherPicker && tab == HomeSections.DEVICES && getPackageManager().resolveActivity(privacy, 0) != null) {
            // This device: its connections, battery and permissions on one page, a tablet's as much as a phone's.
            android.widget.ImageButton device = new android.widget.ImageButton(this);
            boolean tablet = getResources().getConfiguration().smallestScreenWidthDp >= 600;
            device.setImageResource(dev.daysidestation.dayside.shellkit.DeviceTile.icon(tablet ? "tablet" : "phone", ""));
            device.setImageTintList(android.content.res.ColorStateList.valueOf(t.ink));
            device.setBackground(t.pressable(DaysideTheme.round(0x00000000, dp(24))));
            device.setContentDescription("This device");
            device.setTooltipText("This device");
            device.setOnClickListener(v -> startActivity(privacy));
            dev.daysidestation.dayside.shellkit.UiTelemetry.tag(device, "devices.this-device");
            topBar.addView(device, new LinearLayout.LayoutParams(dp(48), dp(48)));
        }
        if (!launcherPicker && tab == HomeSections.PLAY && getPackageManager().resolveActivity(new Intent().setClassName(this, BROWSE), 0) != null) {
            android.widget.ImageButton search = new android.widget.ImageButton(this);
            search.setImageResource(R.drawable.dayside_nav_search);
            search.setImageTintList(android.content.res.ColorStateList.valueOf(t.ink));
            search.setBackground(t.pressable(DaysideTheme.round(0x00000000, dp(24))));
            search.setContentDescription("Search");
            search.setTooltipText("Search");
            search.setOnClickListener(v -> openBrowse("search"));
            dev.daysidestation.dayside.shellkit.UiTelemetry.tag(search, "play.search");
            topBar.addView(search, new LinearLayout.LayoutParams(dp(48), dp(48)));
        }
    }

    private void draw() {
        wc = WindowClass.of(this);
        // The section's column: the top bar, the page, the mini player.
        LinearLayout content = new LinearLayout(this);
        content.setOrientation(LinearLayout.VERTICAL);
        content.setBackgroundColor(t.background);
        // No "Dayside" header (design sweep D3): the top bar names the section and holds its actions.
        topBar = new LinearLayout(this);
        topBar.setGravity(Gravity.CENTER_VERTICAL);
        topBar.setPaddingRelative(dp(wc.marginDp()), dp(Space.S), dp(Space.XS), dp(Space.XS));
        topBar.setMinimumHeight(dp(64));
        content.addView(topBar, new LinearLayout.LayoutParams(-1, -2));
        nav = tabsShown() ? new AdaptiveNav(this, t, wc, "home.nav.") : null;
        fillTopBar();
        pageHost = new android.widget.FrameLayout(this);
        pageHost.setBackgroundColor(t.background);
        content.addView(pageHost, new LinearLayout.LayoutParams(-1, 0, 1));
        if (!launcherPicker) {
            // The one mini player (shell-kit MiniPlayer), the same on every browse screen.
            if (mini == null) mini = dev.daysidestation.dayside.shellkit.MiniPlayer.attach(this, "Home");
            View bar = mini.view();
            if (bar.getParent() instanceof ViewGroup) ((ViewGroup) bar.getParent()).removeView(bar);
            content.addView(bar, new LinearLayout.LayoutParams(-1, -2));
        }
        View root = content;
        if (nav != null) {
            fillTabs();
            LinearLayout frame = new LinearLayout(this);
            frame.setBackgroundColor(t.background);
            if (nav.rail()) {
                // A rail down the start edge (600 dp and up), the section beside it.
                frame.setOrientation(LinearLayout.HORIZONTAL);
                frame.addView(nav.view(), new LinearLayout.LayoutParams(nav.railWidthPx(), -1));
                frame.addView(content, new LinearLayout.LayoutParams(0, -1, 1));
            } else {
                // The bottom bar, under the mini player; it stays when the mini player slides away.
                frame.setOrientation(LinearLayout.VERTICAL);
                frame.addView(content, new LinearLayout.LayoutParams(-1, 0, 1));
                frame.addView(nav.view(), new LinearLayout.LayoutParams(-1, -2));
            }
            root = frame;
        }
        // The system's bar under a bottom bar takes its color; beside a rail, the page's.
        getWindow().setNavigationBarColor(nav != null && !nav.rail() ? t.surfaceContainer : t.background);
        setContentView(root);
        page = buildPage();
        pageHost.addView(page);
    }

    private dev.daysidestation.dayside.shellkit.MiniPlayer mini;

    /** One page: the section the selected tab names, in its own scrolling view (Devices: tabs over panes). */
    private View buildPage() {
        setupRows.clear();
        grid = null;
        shelfView = null;
        placementPanel = null;
        devicesTabs = null;
        devicesView = null;
        otherBox = null;
        intakeBox = null;
        ScrollView scroll = new ScrollView(this);
        scroll.setFillViewport(true);
        scroll.setBackgroundColor(t.background);
        column = new LinearLayout(this);
        column.setOrientation(LinearLayout.VERTICAL);
        // Side margins by window class (16 dp on a phone, 24 dp wider); past 1440 dp the page
        // stops widening and is centred.
        int margin = dp(wc.marginDp());
        column.setPadding(margin, dp(Space.XS), margin, dp(Space.XL));
        // Shelves and flat lists reach into the margin (to the screen's edge on a phone).
        column.setClipToPadding(false);
        MaxWidthFrame bounded = new MaxWidthFrame(this, WindowClass.PAGE_MAX_DP + 2 * wc.marginDp());
        bounded.addView(column, new android.widget.FrameLayout.LayoutParams(-1, -2));
        android.widget.FrameLayout centre = new android.widget.FrameLayout(this);
        centre.addView(bounded, new android.widget.FrameLayout.LayoutParams(-1, -2, Gravity.CENTER_HORIZONTAL));
        scroll.addView(centre);
        // Services and Capture wait for their own answer; Play and Devices draw from this phone at once.
        boolean needsPages = launcherPicker || tab == 0, needsActions = launcherPicker || tab == 1;
        if ((needsPages && !pagesLoaded) || (needsActions && !actionsLoaded)) {
            String error = needsPages && !pagesLoaded ? pagesError : actionsError;
            String what = launcherPicker ? "shortcuts" : tab == 0 ? "services" : "capture shortcuts";
            column.addView(label(error != null ? error : "Loading " + what + "…", Type.BODY, t.ink));
            if (error != null && !error.equals(dev.daysidestation.dayside.shellkit.PayloadReady.STARTING)) {
                row("Try again", "Try again", "open", "›", this::refresh);
            } else if (error != null) {
                column.addView(label("They show here once started up.", Type.LABEL, t.inkMuted));
            }
            return scroll;
        }
        if (!launcherPicker && tab == HomeSections.DEVICES) return devicesPage();
        if (!launcherPicker) {
            placementPanel = new LinearLayout(this);
            placementPanel.setOrientation(LinearLayout.VERTICAL);
            placementPanel.setAccessibilityLiveRegion(View.ACCESSIBILITY_LIVE_REGION_POLITE);
            // A banner is read, not scanned: no wider than a readable line.
            column.addView(readable(placementPanel));
        }
        if (launcherPicker) {
            // The launcher's shortcut chooser is short: two sections on one page, no tabs.
            section("Services");
            addServices();
            section("Quick capture");
            addCapture();
            return scroll;
        }
        if (tab == 0) addServices();
        else if (tab == 1) addCapture();
        else if (tab == 2) addPlay();
        else if (tab == HomeSections.GAMES) addGames();
        drawPlacement();
        return scroll;
    }

    /**
     * The items whose pinned shortcut (pin-&lt;id&gt;) the launcher holds and has not had disabled:
     * Android's own list, as the Games tab reads it, so an icon taken off Home shows as Available
     * and one placed while no record was kept shows as on the home screen. Null when the list
     * cannot be read (the placement records stand in).
     */
    private java.util.Set<String> pinnedOnHome() {
        try {
            android.content.pm.ShortcutManager m = getSystemService(android.content.pm.ShortcutManager.class);
            if (m == null) return null;
            java.util.Set<String> out = new java.util.HashSet<>();
            for (android.content.pm.ShortcutInfo s : m.getPinnedShortcuts()) {
                String id = s.getId();
                if (s.isEnabled() && id.startsWith("pin-")) out.add(id.substring("pin-".length()));
            }
            return out;
        } catch (RuntimeException unreadable) {
            return null;
        }
    }

    /** Rows for items, with the ones already on the home screen grouped first when there are any. */
    private void addGrouped(List<JSONObject> items, java.util.function.Function<JSONObject, Runnable> addAction) {
        List<JSONObject> added = new ArrayList<>(), rest = new ArrayList<>();
        java.util.Set<String> pinned = pinnedOnHome();
        JSONArray onHomeIds = new JSONArray(), staleRecords = new JSONArray();
        for (JSONObject item : items) {
            String id = item.optString("id");
            boolean recorded = placements.isAdded(id);
            boolean onHome = pinned != null ? pinned.contains(id) : recorded;
            if (onHome) onHomeIds.put(id);
            if (pinned != null && recorded != onHome) staleRecords.put(id);
            (onHome ? added : rest).add(item);
        }
        placementEvent("home.on_home", new String[] {"tab", String.valueOf(tab),
                "source", pinned != null ? "android" : "records", "launcher", launcherPackage()},
                "ids", onHomeIds, "disagree", staleRecords);
        if (!added.isEmpty()) {
            section("On your home screen");
            for (JSONObject item : added) {
                row(item.optString("label"), "On your home screen", item.optString("icon"), "✓",
                        () -> showAddedSheet(item.optString("id"), item.optString("label")));
            }
            if (!rest.isEmpty()) section("Available");
        }
        for (JSONObject item : rest) {
            row(item.optString("label"), "Add to home screen", item.optString("icon"), "+", addAction.apply(item));
        }
    }

    /** What to do with something already on the home screen. */
    private void showAddedSheet(String id, String label) {
        placementEvent("placement.added_sheet", new String[] {"id", id});
        new Sheet(this).heading(label, "On your home screen")
                .note("To take it off, touch and hold its icon on Home and choose Remove. "
                        + "Can't find it? Add it again and Android puts another one on Home.")
                .button("Go to Home", Sheet.Style.PRIMARY, () -> {
                    placementEvent("placement.added_sheet.go_home", new String[] {"id", id});
                    startActivity(new Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_HOME)
                            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
                })
                .button("Add it again", Sheet.Style.TONAL, () -> {
                    placementEvent("placement.added_sheet.add_again", new String[] {"id", id});
                    confirmShortcut(id, label);
                })
                .show();
    }

    /** The launcher Home opens to (Apex, One UI Home): pins and widgets behave differently per launcher. */
    private String launcherPackage() {
        try {
            android.content.pm.ResolveInfo home = getPackageManager().resolveActivity(
                    new Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_HOME),
                    android.content.pm.PackageManager.MATCH_DEFAULT_ONLY);
            return home == null || home.activityInfo == null ? "" : home.activityInfo.packageName;
        } catch (RuntimeException unreadable) {
            return "";
        }
    }

    /** One placement event: string pairs, then optional name/array pairs. Never throws. */
    private static void placementEvent(String name, String[] pairs, Object... arrays) {
        try {
            JSONObject data = new JSONObject();
            for (int i = 0; i + 1 < pairs.length; i += 2) data.put(pairs[i], pairs[i + 1]);
            for (int i = 0; i + 1 < arrays.length; i += 2) data.put((String) arrays[i], arrays[i + 1]);
            UiTelemetry.event("Home", name, data);
        } catch (Exception ignored) {
            // Telemetry never stops a placement.
        }
    }

    private void addServices() {
        if (launcherPicker) {
            for (int i = 0; i < pages.length(); i++) {
                JSONObject page = pages.optJSONObject(i);
                if (page == null) continue;
                // This result goes to the caller. Only stable, unkeyed page bookmarks may leave the app.
                String id = page.optString("id");
                if (java.util.Arrays.asList("health", "home", "lifelog", "media").contains(id)) {
                    row(page.optString("label"), "Choose shortcut", page.optString("icon"), "›",
                            () -> returnLauncherShortcut(page));
                }
            }
            return;
        }
        // The one line of explanation the header used to give every tab: true of Services only.
        TextView why = label("Pages of the household site. Tap + to add one to your Android home screen.", Type.BODY, t.inkMuted);
        why.setPadding(0, dp(4), 0, dp(8));
        column.addView(why);
        List<JSONObject> items = new ArrayList<>();
        for (int i = 0; i < pages.length(); i++) {
            JSONObject page = pages.optJSONObject(i);
            if (page != null) items.add(page);
        }
        addGrouped(items, page -> () -> pinPage(page));
    }

    private static final String CAPTURE_STATUS = "dev.daysidestation.dayside.cap.quickinput.shell.CaptureStatusActivity";

    /**
     * Capture status, reachable from the Capture tab (audit H16: the confirmation pointed to
     * a screen nothing opened), with its counts: "1 needs attention · 2 waiting to send · 3
     * sent". The counts are the payload's capture rows for the bound account (quick-input's
     * CaptureScope, by name: widgets does not link quick-input).
     */
    private void addCaptureStatus() {
        if (getPackageManager().resolveActivity(new Intent().setClassName(this, CAPTURE_STATUS), 0) == null) return;
        TextView counts = flatRow("Capture status", "Checking your captures…", "open", "›", () -> {
            Intent open = new Intent().setClassName(this, CAPTURE_STATUS);
            String owner = captureOwner();
            if (owner != null) open.putExtra("capture-owner", owner);
            try { startActivity(open); } catch (RuntimeException absent) { toast("Capture status is not in this build"); }
        });
        if (counts == null) return;
        worker.execute(() -> {
            String line;
            String owner = captureOwner();
            if (owner == null) {
                line = "Quick inputs aren't set up on this phone yet";
            } else {
                try {
                    JSONObject reply = new JSONObject(dev.daysidestation.dayside.api.PayloadPort.named("inputs")
                            .call(new JSONObject().put("op", "status").put("owner", owner).toString(), 4_000));
                    line = reply.optBoolean("ok") ? CaptureCounts.line(reply.optJSONArray("inputs")) : "Open to see your captures";
                } catch (Exception notNow) {
                    line = dev.daysidestation.dayside.shellkit.PayloadReady.now("inputs").ready()
                            ? "Open to see your captures" : dev.daysidestation.dayside.shellkit.PayloadReady.STARTING;
                }
            }
            String shown = line;
            runOnUiThread(() -> {
                counts.setText(shown);
                if (counts.getParent() != null && counts.getParent().getParent() instanceof ListItem) {
                    ((ListItem) counts.getParent().getParent()).describe("Capture status, " + shown);
                }
            });
        });
    }

    /** The bound capture account (quick-input's CaptureScope.current()), or null. */
    private static String captureOwner() {
        try {
            Object k = Class.forName("dev.daysidestation.dayside.cap.quickinput.shell.CaptureScope").getMethod("current").invoke(null);
            return k instanceof String ? (String) k : null;
        } catch (ReflectiveOperationException | RuntimeException absent) { return null; }
    }

    private void addCapture() {
        if (!launcherPicker) addCaptureStatus();
        List<JSONObject> items = new ArrayList<>();
        for (int i = 0; i < configuredActions.length(); i++) {
            JSONObject action = configuredActions.optJSONObject(i);
            if (action == null || !("INPUT".equals(action.optString("kind")) || "meal-barcode".equals(action.optString("id")))) continue;
            if (launcherPicker) {
                if (!LauncherCaptureShortcut.supports(action.optString("id"))) continue;
                row(action.optString("label"), "Choose shortcut", action.optString("icon"), "›",
                        () -> returnCaptureShortcut(action));
            } else {
                items.add(action);
            }
        }
        if (!launcherPicker) addGrouped(items, action -> () -> confirmShortcut(action.optString("id"), action.optString("label")));
    }


    // ── Games ─────────────────────────────────────────────────────────────────

    private static final String GAMES_PORT = "phone-games";
    /** The payload's last answer for the Games tab (the library and each game's state), or null. */
    private JSONObject gamesAnswer;
    private boolean gamesLoading, gamesRetryArmed;
    private String gamesError;
    /** Games whose download was started here: when one finishes, Android is asked to place it. */
    private final java.util.Set<String> pinWhenDone = new java.util.HashSet<>();
    /** Games downloading from a tap: each starts when its download is done (and this screen still shows). */
    private final java.util.Set<String> playWhenDone = new java.util.HashSet<>();
    /** Each game's row (its tag is the cue), for the download's progress without a redraw. */
    private final java.util.Map<String, View> gameRows = new java.util.HashMap<>();
    private final java.util.Map<String, TextView> gameLines = new java.util.HashMap<>();
    private final java.util.Map<String, JSONObject> gameJobs = new java.util.HashMap<>();
    private final Runnable gamePoll = this::pollGames;
    private final java.util.Map<String, android.graphics.Bitmap> localCovers = new java.util.HashMap<>();

    /** Asks the payload for the library; the tab draws the last answer meanwhile. */
    private void loadGames() {
        if (gamesLoading) return;
        gamesLoading = true;
        if (gamesAnswer == null) {
            try {
                String kept = getSharedPreferences("dayside.home", MODE_PRIVATE).getString("games", null);
                if (kept != null) gamesAnswer = new JSONObject(kept);
            } catch (Exception unreadable) { /* asked afresh */ }
        }
        call(GAMES_PORT, request("list").toString(), answer -> {
            gamesLoading = false;
            gamesError = null;
            String placedBefore = gamesPlacement();
            gamesAnswer = answer;
            getSharedPreferences("dayside.home", MODE_PRIVATE).edit().putString("games", answer.toString()).apply();
            takeJobs(answer.optJSONArray("jobs"));
            if (!placedBefore.equals(gamesPlacement())) placementMoved();
            else if (tab == HomeSections.GAMES && playlistScreen == null) rebuildPage();
            else refillGamesSection();
            schedulePoll();
        }, message -> {
            gamesLoading = false;
            gamesError = message;
            if (tab == HomeSections.GAMES && playlistScreen == null) rebuildPage();
            else refillGamesSection();
            if (dev.daysidestation.dayside.shellkit.PayloadReady.STARTING.equals(message)) retryGamesWhenAttached();
        });
    }

    /** Dayside was still starting: the list is asked again the moment it is up. One wait at a time. */
    private void retryGamesWhenAttached() {
        if (gamesRetryArmed) return;
        gamesRetryArmed = true;
        new Thread(() -> {
            boolean attached = PayloadPort.named(GAMES_PORT).awaitReady(10 * 60_000L);
            runOnUiThread(() -> {
                gamesRetryArmed = false;
                if (attached && !isDestroyed() && !isFinishing()) loadGames();
            });
        }, "Dayside-games-retry").start();
    }

    /**
     * The Games tab: the household's game library on the systems RetroArch here can start,
     * grouped by system, each with its cover. A game on the home screen has ✓; a downloaded
     * one is placed again with a tap; any other downloads with + and is then placed, with
     * Android's own Add dialog as the confirmation. The game: lines of the device's settings
     * are listed in their system too. A long press offers Play now and Remove.
     */
    private void addGames() {
        gameLines.clear();
        gameRows.clear();
        if (gamesAnswer == null) {
            if (!gamesLoading && gamesError == null) loadGames();
            if (gamesAnswer == null && gamesError == null) {
                column.addView(label("Loading games…", Type.BODY, t.ink));
                return;
            }
        }
        if (gamesAnswer == null) {
            column.addView(label(gamesError, Type.BODY, t.ink));
            if (dev.daysidestation.dayside.shellkit.PayloadReady.STARTING.equals(gamesError)) {
                column.addView(label("The games show here once it has started.", Type.LABEL, t.inkMuted));
            } else {
                row("Try again", "Try again", "open", "›", () -> { gamesError = null; loadGames(); rebuildPage(); });
            }
            return;
        }
        String offline = gamesAnswer.optString("offline", "");
        if (!offline.isEmpty()) {
            // The last list kept: downloaded games still play; new ones wait for home.
            column.addView(label(offline + ". This is the list from the last time home answered; "
                    + "downloaded games still play.", Type.LABEL, t.inkMuted));
            row("Try again", "Try again", "open", "›", this::loadGames);
        }
        addRunnerCard(gamesAnswer.optJSONObject("runner"));
        // Under the device file's headings (games.groups: "Handheld=gb,gbc; Console=nes"), else by system,
        // in the payload's order (GamesLayout).
        List<JSONObject> all = new ArrayList<>();
        for (String key : new String[] { "games", "configured" }) {
            JSONArray list = gamesAnswer.optJSONArray(key);
            for (int i = 0; list != null && i < list.length(); i++) {
                JSONObject g = list.optJSONObject(i);
                if (g != null) all.add(g);
            }
        }
        java.util.LinkedHashMap<String, List<JSONObject>> bySystem = GamesLayout.group(all, gamesAnswer.optString("groups", ""));
        if (gamesGroup != null) {
            // One category (a Library tile): its games alone, under no heading (the top bar names it).
            List<JSONObject> mine = bySystem.get(gamesGroup);
            if (mine == null) mine = bySystem.get(gamesGroup + " ");
            bySystem = new java.util.LinkedHashMap<>();
            if (mine != null) bySystem.put("", mine);
        }
        if (bySystem.isEmpty()) {
            column.addView(label("Home's game library has no games for this device's systems yet.", Type.BODY, t.ink));
            return;
        }
        // One shelf: a console with a row of games keeps its own rows; the smaller ones share
        // rows at the end (shell-kit ShelfMath), so a console with one game does not take a row.
        dev.daysidestation.dayside.shellkit.SystemShelf shelf = new dev.daysidestation.dayside.shellkit.SystemShelf(this, 76, 8).gutter(Space.S).divider(t.outline);
        for (java.util.Map.Entry<String, List<JSONObject>> group : bySystem.entrySet()) {
            List<JSONObject> rows = new ArrayList<>(group.getValue());
            // On the home screen first, then downloaded, then the rest of the library.
            java.util.Collections.sort(rows, (a, b) -> gameRank(a) - gameRank(b));
            List<View> tiles = new ArrayList<>();
            for (JSONObject g : rows) tiles.add(gameTile(g));
            double aspect = rows.isEmpty() ? 1.0 : rows.get(0).optDouble("coverAspect", 1.0);
            View heading = group.getKey().isEmpty() ? new View(this) : systemHeading(group.getKey().trim());
            shelf.addGroup(heading, tiles, dev.daysidestation.dayside.shellkit.ShelfMath.shape(aspect));
        }
        grid = null;
        column.addView(shelf, new LinearLayout.LayoutParams(-1, -2));
        TextView foot = label("Games play in RetroArch. A downloaded game stays on this device until you remove it: "
                + "touch and hold it.", Type.LABEL, t.inkMuted);
        foot.setPadding(0, dp(Space.XL), 0, 0);
        column.addView(foot);
    }

    /** The payload's job id for the emulator app's download (GameShelf.RUNNER_JOB). */
    private static final String RUNNER_JOB = "runner";
    private static final String INSTALLER = "dev.daysidestation.dayside.cap.onetap.shell.EmulatorInstallActivity";
    /** The emulator app's download was started here: when it finishes, Android's installer is asked. */
    private boolean installRunnerWhenDone;
    /** The download's last drawn 5% step, so the page is rebuilt twenty times, not every poll. */
    private int runnerStep = -1;

    /**
     * Where the emulator (RetroArch) is not installed: what home offers for this device and an
     * Install row. The download runs in the payload; Android's own installer confirms it.
     */
    private void addRunnerCard(JSONObject runner) {
        if (runner == null || runner.optBoolean("installed", true)) return;
        String name = runner.optString("label", "RetroArch");
        JSONObject offer = runner.optJSONObject("offer");
        JSONObject job = gameJobs.get(RUNNER_JOB);
        if (offer == null) {
            column.addView(label("Games play in " + name + ", which is not installed. Home has no copy for this device yet.", Type.BODY, t.ink));
            return;
        }
        long bytes = offer.optLong("bytes", -1);
        String size = bytes > 0 ? " (" + Math.round(bytes / 1048576.0) + " MB)" : "";
        column.addView(label("Games play in " + name + ", which is not installed yet.", Type.BODY, t.ink));
        if (job != null && "downloading".equals(job.optString("state"))) {
            long total = job.optLong("total", -1), got = job.optLong("bytes", 0);
            column.addView(label("Downloading " + name + (total > 0 ? " · " + (got * 100 / total) + "%" : "…"), Type.LABEL, t.inkMuted));
            return;
        }
        row("Install " + name + size, "Install " + name, "game", "›", () -> {
            installRunnerWhenDone = true;
            call(GAMES_PORT, request("install-runner").toString(), started -> {
                // Known as waiting until the first status, so the poll runs.
                try { gameJobs.put(RUNNER_JOB, new JSONObject().put("id", RUNNER_JOB).put("label", name).put("state", "waiting")); }
                catch (org.json.JSONException impossible) { /* a literal */ }
                rebuildPage();
                schedulePoll();
            }, message -> toast(message));
        });
    }

    /** Hands the downloaded emulator app to the shell's installer (Android asks the owner). */
    private void installRunner(String file) {
        try {
            startActivity(new Intent().setClassName(this, INSTALLER).putExtra("file", file));
        } catch (RuntimeException missing) {
            toast("This build cannot install apps");
        }
    }

    private static int gameRank(JSONObject g) {
        switch (g.optString("state")) {
            case "home": return 0;
            case "downloaded": case "set-up": return 1;
            default: return 2;
        }
    }

    /**
     * One game as a tile for the games shelf (shell-kit SystemShelf: four across a phone, eight
     * on the tablet): the box art whole in a frame of the system's box shape (fitted, never cropped or stretched),
     * the title under it (and a download's progress or failure), the ✓, › or + in the art's corner. Its tag is the
     * cue and its line is kept, so a download's progress updates it in place.
     */
    private View gameTile(JSONObject g) {
        final String id = g.optString("id");
        final String title = g.optString("title", g.optString("label"));
        LinearLayout tile = new LinearLayout(this);
        tile.setOrientation(LinearLayout.VERTICAL);
        tile.setPadding(dp(Space.XS), dp(Space.XS), dp(Space.XS), dp(Space.S));
        tile.setBackground(t.pressable(t.round(t.surface, Radius.MEDIUM)));
        tile.setFocusable(true);
        tile.setAccessibilityDelegate(new View.AccessibilityDelegate() {
            @Override public void onInitializeAccessibilityNodeInfo(View host, AccessibilityNodeInfo info) {
                super.onInitializeAccessibilityNodeInfo(host, info);
                info.setClassName(Button.class.getName());
            }
        });
        // A frame the width of the tile in the system's box shape (the library's coverAspect:
        // a Super Nintendo box is wide, a Genesis box tall), so every tile of a system is the
        // same height and the cover fills it; FIT_CENTER keeps an odd one whole, never cropped.
        final double boxAspect = Math.max(0.6, Math.min(1.6, g.optDouble("coverAspect", 1.0)));
        android.widget.FrameLayout art = new android.widget.FrameLayout(this) {
            @Override protected void onMeasure(int w, int h) {
                int width = View.MeasureSpec.getSize(w);
                super.onMeasure(w, View.MeasureSpec.makeMeasureSpec((int) Math.round(width / boxAspect), View.MeasureSpec.EXACTLY));
            }
        };
        ImageView cover = new ImageView(this);
        cover.setScaleType(ImageView.ScaleType.FIT_CENTER);
        cover.setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_NO);
        art.addView(cover, new android.widget.FrameLayout.LayoutParams(-1, -1));
        TextView cue = PlaylistPicker.glyph(this, "", 16, t.ink);
        cue.setGravity(Gravity.CENTER);
        cue.setBackground(DaysideTheme.round(t.surfaceVariant, dp(12)));
        cue.setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_NO);
        android.widget.FrameLayout.LayoutParams cp = new android.widget.FrameLayout.LayoutParams(dp(24), dp(24), Gravity.TOP | Gravity.END);
        art.addView(cue, cp);
        tile.addView(art, new LinearLayout.LayoutParams(-1, -2));
        String artPath = g.optString("art", "");
        if (!artPath.isEmpty()) loadLocalCover(cover, artPath);
        else loadCover(cover, g.optString("cover", ""));
        TextView name = t.text(this, title, Type.CAPTION, t.ink, true);
        name.setMaxLines(2);
        name.setEllipsize(android.text.TextUtils.TruncateAt.END);
        name.setPadding(dp(Space.XS), dp(Space.XS), dp(Space.XS), 0);
        name.setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_NO);
        tile.addView(name);
        TextView line = label("", Type.CAPTION, t.inkMuted);
        line.setMaxLines(1);
        line.setEllipsize(android.text.TextUtils.TruncateAt.END);
        line.setPadding(dp(Space.XS), 0, dp(Space.XS), 0);
        line.setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_NO);
        tile.addView(line);
        tile.setTag(cue);
        gameRows.put(id, tile);
        gameLines.put(id, line);
        describeGame(g, line, cue, tile);
        tile.setOnClickListener(v -> tapGame(g));
        tile.setOnLongClickListener(v -> { gameSheet(g); return true; });
        dev.daysidestation.dayside.shellkit.UiTelemetry.tag(tile, "games.tile");
        if (placementPanel != null) setupRows.add(tile);
        return tile;
    }

    /** A console's heading in the games shelf: a section title that may take two lines over a shared row. */
    private TextView systemHeading(String name) {
        // Under the Library's Games rail a step down (the rail is the title); on the Games tab, the title.
        TextView heading = label(name, Type.TITLE, t.ink);
        heading.setMaxLines(2);
        heading.setEllipsize(android.text.TextUtils.TruncateAt.END);
        heading.setPadding(0, dp(Space.L), 0, dp(Space.S));
        if (Build.VERSION.SDK_INT >= 28) heading.setAccessibilityHeading(true);
        return heading;
    }

    /**
     * The tile's line and cue for a game's state and its download, if one runs: the short
     * wording a tile has room for, the full one for TalkBack.
     */
    private void describeGame(JSONObject g, TextView line, TextView cue, View row) {
        String id = g.optString("id");
        String state = g.optString("state");
        JSONObject job = gameJobs.get(id);
        String jobState = job == null ? "" : job.optString("state");
        String text, glyph;
        if ("waiting".equals(jobState) || "downloading".equals(jobState)) {
            long bytes = job.optLong("bytes"), total = job.optLong("total", -1);
            text = total > 0 ? "Downloading… " + Math.min(100, bytes * 100 / total) + "%"
                    : bytes > 0 ? "Downloading… " + (bytes / 1024) + " KB" : "Downloading…";
            glyph = "⋯";
        } else if ("failed".equals(jobState) && "available".equals(state)) {
            text = "Didn't download: " + job.optString("error", "something went wrong") + ". Tap to try again.";
            glyph = "+";
        } else if ("home".equals(state)) {
            text = "On your home screen · tap to play";
            glyph = "✓";
        } else if ("downloaded".equals(state)) {
            text = "Downloaded · tap to play, touch and hold to add it to your home screen";
            glyph = "›";
        } else if ("set-up".equals(state)) {
            text = "Set up on this device · tap to play, touch and hold to add it to your home screen";
            glyph = "›";
        } else {
            text = "Tap to download and play";
            glyph = "+";
        }
        String spoken = text;
        String shown = shortGameLine(text);
        line.setText(shown);
        // A line only while something is happening: the +, › or ✓ on the art already says
        // whether the game is on offer, on this device or on the home screen.
        line.setVisibility(shown.isEmpty() ? View.GONE : View.VISIBLE);
        cue.setText(glyph);
        row.setContentDescription(g.optString("title", g.optString("label")) + ", " + spoken);
    }

    /**
     * A tile's line: a download's progress or failure, nothing otherwise (the cue on the art
     * shows the state; TalkBack and the game's sheet carry the full wording).
     */
    static String shortGameLine(String text) {
        if (text.startsWith("Downloading")) return text;
        if (text.startsWith("Didn't download")) return "Didn't download";
        return "";
    }

    private boolean downloading(String id) {
        JSONObject job = gameJobs.get(id);
        String s = job == null ? "" : job.optString("state");
        return "waiting".equals(s) || "downloading".equals(s);
    }

    /**
     * A tap plays (owner, 2026-12-16: a game in the library opens and plays, like any title): a game
     * on this device starts at once, one only in home's library downloads and then starts. Putting
     * it on the home screen is the hold's (gameSheet).
     */
    private void tapGame(JSONObject g) {
        String id = g.optString("id");
        String label = g.optString("label", g.optString("title"));
        if (downloading(id)) { toast("Still downloading " + label + "…"); return; }
        switch (g.optString("state")) {
            case "home": case "downloaded": case "set-up": playGame(id); return;
            default: downloadGame(g);
        }
    }

    private void playGame(String id) {
        call(GAMES_PORT, request("play", "id", id).toString(), r -> { }, this::toast);
    }

    /** Starts the download; when it is done (and this screen still shows), Android is asked to place it. */
    private void downloadGame(JSONObject g) {
        String id = g.optString("id");
        playWhenDone.add(id);
        JSONObject job = new JSONObject();
        try { job.put("id", id).put("state", "waiting"); } catch (org.json.JSONException impossible) { return; }
        gameJobs.put(id, job);
        redrawGameLine(id);
        call(GAMES_PORT, request("add", "system", g.optString("system"), "gameId", g.optString("gameId")).toString(),
                started -> schedulePoll(),
                message -> {
                    playWhenDone.remove(id);
                    gameJobs.remove(id);
                    redrawGameLine(id);
                    toast(message);
                });
    }

    /** What else there is to do with a game: play it now, place it, or remove it from the tablet. */
    private void gameSheet(JSONObject g) {
        String id = g.optString("id");
        String label = g.optString("label", g.optString("title"));
        String state = g.optString("state");
        if ("available".equals(state)) {
            new Sheet(this).heading(g.optString("title", label), "In home's library")
                    .button("Play now", Sheet.Style.PRIMARY, () -> downloadGame(g))
                    .button("Add to home screen", Sheet.Style.TONAL, () -> {
                        pinWhenDone.add(id);
                        downloadGame(g);
                        playWhenDone.remove(id);
                    })
                    .show();
            return;
        }
        Sheet sheet = new Sheet(this).heading(g.optString("title", label),
                "home".equals(state) ? "On your home screen" : "set-up".equals(state) ? "Set up on this device" : "Downloaded");
        sheet.button("Play now", Sheet.Style.PRIMARY, () -> playGame(id));
        if ("home".equals(state)) {
            sheet.note("To take it off Home, touch and hold its icon and choose Remove.");
        } else {
            sheet.button("Add to home screen", Sheet.Style.TONAL, () -> confirmShortcut(id, label));
        }
        if (!"set-up".equals(state)) {
            sheet.button("Remove from this device", Sheet.Style.DANGER, () -> new Sheet(this)
                    .heading("Remove " + label + "?", "")
                    .note("Its file and cover are deleted from this device and its home screen icon stops working. "
                            + "It stays in home's library, so it can be downloaded again.")
                    .button("Remove", Sheet.Style.DANGER, () -> call(GAMES_PORT, request("remove", "id", id).toString(),
                            removed -> loadGames()))
                    .button("Keep it", Sheet.Style.TONAL, () -> { })
                    .show());
        }
        sheet.show();
    }

    /** Polls the downloads while any runs and this screen is up; a finished one is placed. */
    private void schedulePoll() {
        timer.removeCallbacks(gamePoll);
        boolean running = false;
        for (String id : gameJobs.keySet()) running |= downloading(id);
        if (running && observingPlacement) timer.postDelayed(gamePoll, 600);
    }

    private void pollGames() {
        call(GAMES_PORT, request("status").toString(), answer -> {
            List<String> finished = takeJobs(answer.optJSONArray("jobs"));
            for (String id : new ArrayList<>(gameLines.keySet())) redrawGameLine(id);
            // The emulator card's progress line is part of the page, not a game row.
            if (downloading(RUNNER_JOB) && tab == HomeSections.GAMES && playlistScreen == null) {
                JSONObject j = gameJobs.get(RUNNER_JOB);
                long total = j.optLong("total", -1);
                int pct = total > 0 ? (int) (j.optLong("bytes", 0) * 20 / total) : 0;   // in 5% steps
                if (pct != runnerStep) { runnerStep = pct; rebuildPage(); }
            }
            if (!finished.isEmpty()) loadGames();
            schedulePoll();
        }, message -> schedulePoll());
    }

    /** Records the payload's jobs; answers the ids whose download finished since the last answer. */
    private List<String> takeJobs(JSONArray jobs) {
        List<String> finished = new ArrayList<>();
        for (int i = 0; jobs != null && i < jobs.length(); i++) {
            JSONObject job = jobs.optJSONObject(i);
            if (job == null) continue;
            String id = job.optString("id");
            boolean was = downloading(id);
            gameJobs.put(id, job);
            String now = job.optString("state");
            if (!was || !("done".equals(now) || "failed".equals(now))) continue;
            finished.add(id);
            if (RUNNER_JOB.equals(id)) {
                if ("done".equals(now) && installRunnerWhenDone) {
                    installRunnerWhenDone = false;
                    installRunner(job.optString("file"));
                } else if ("failed".equals(now)) {
                    installRunnerWhenDone = false;
                    toast(job.optString("label") + " didn't download: " + job.optString("error"));
                }
                continue;
            }
            if ("done".equals(now) && playWhenDone.remove(id)) {
                if (observingPlacement) playGame(id);
            } else if ("done".equals(now) && pinWhenDone.remove(id)) {
                // Android's own dialog asks; the row shows ✓ once it is placed.
                if (observingPlacement) confirmShortcut(id, job.optString("label"));
            } else if ("failed".equals(now)) {
                pinWhenDone.remove(id);
                playWhenDone.remove(id);
                toast(job.optString("label") + " didn't download: " + job.optString("error"));
            }
        }
        return finished;
    }

    private void redrawGameLine(String id) {
        View row = gameRows.get(id);
        TextView line = gameLines.get(id);
        JSONObject g = gamesAnswer == null ? null : findGame(id);
        if (row != null && line != null && g != null && row.getTag() instanceof TextView) {
            describeGame(g, line, (TextView) row.getTag(), row);
        }
    }

    private JSONObject findGame(String id) {
        for (String key : new String[] { "games", "configured" }) {
            JSONArray list = gamesAnswer.optJSONArray(key);
            for (int i = 0; list != null && i < list.length(); i++) {
                JSONObject g = list.optJSONObject(i);
                if (g != null && id.equals(g.optString("id"))) return g;
            }
        }
        return null;
    }

    /** A downloaded game's cover, from this app's own files folder, decoded off the main thread. */
    private void loadLocalCover(ImageView into, String path) {
        into.setTag(path);
        android.graphics.Bitmap hit = localCovers.get(path);
        if (hit != null) { into.setImageBitmap(hit); return; }
        artworkWorker.execute(() -> {
            android.graphics.BitmapFactory.Options bounds = new android.graphics.BitmapFactory.Options();
            bounds.inJustDecodeBounds = true;
            android.graphics.BitmapFactory.decodeFile(path, bounds);
            android.graphics.BitmapFactory.Options opts = new android.graphics.BitmapFactory.Options();
            opts.inSampleSize = 1;
            while (Math.max(bounds.outWidth, bounds.outHeight) / (opts.inSampleSize * 2) >= 240) opts.inSampleSize *= 2;
            android.graphics.Bitmap b = android.graphics.BitmapFactory.decodeFile(path, opts);
            if (b == null) return;
            runOnUiThread(() -> {
                localCovers.put(path, b);
                if (!isDestroyed() && path.equals(into.getTag())) into.setImageBitmap(b);
            });
        });
    }

    /** Whether this device has game actions: this run's answer, else the last one kept. */
    /**
     * The Games tab is there where games can be played: RetroArch is installed, or a game:
     * line is configured. Never only "a game: line", which hid the tab on a tablet whose games
     * all come from the library (the tab is where the first one is downloaded).
     */
    /** The games list as last answered (this run's, else the one kept), or null. */
    private JSONObject gamesKnown() {
        if (gamesAnswer != null) return gamesAnswer;
        try {
            String kept = getSharedPreferences("dayside.home", MODE_PRIVATE).getString("games", null);
            return kept == null ? null : new JSONObject(kept);
        } catch (Exception unreadable) { return null; }
    }

    /** Where the device file puts the games (games.placement: tab, library or both), as the list carries it. */
    private String gamesPlacement() {
        JSONObject known = gamesKnown();
        return known == null ? "" : known.optString("placement", "");
    }

    /** A Games tab: games play here and the device file puts them in a tab (GamesLayout). */
    private boolean gamesTab() { return gamesOnDevice() && GamesLayout.tab(gamesPlacement()); }

    /** A Games section in the Play tab's library: games play here and the device file puts them there. */
    private boolean gamesInLibrary() { return gamesOnDevice() && GamesLayout.library(gamesPlacement()); }

    private boolean gamesOnDevice() {
        if (retroArchInstalled == null) {
            retroArchInstalled = false;
            for (String pkg : RETROARCH) {
                try {
                    getPackageManager().getPackageInfo(pkg, 0);
                    retroArchInstalled = true;
                    break;
                } catch (android.content.pm.PackageManager.NameNotFoundException absent) { /* the next */ }
            }
        }
        if (retroArchInstalled) return true;
        // A build that packs game cores (device file gameCores) is made to play games: the tab
        // is where RetroArch is installed from.
        if (packsGameCores()) return true;
        JSONArray actions = configuredActions;
        if (actions.length() == 0) {
            try {
                actions = new JSONArray(getSharedPreferences("dayside.home", MODE_PRIVATE).getString("actions", "[]"));
            } catch (Exception unreadable) { return false; }
        }
        for (int i = 0; i < actions.length(); i++) {
            JSONObject a = actions.optJSONObject(i);
            if (a != null && "GAME".equals(a.optString("kind"))) return true;
        }
        return false;
    }

    /** The RetroArch builds the game actions start (RetroArchGame.PACKAGES in the payload). */
    private static final String[] RETROARCH = { "com.retroarch.ra32", "com.retroarch.aarch64" };
    private boolean packsGameCores() {
        String dir = getApplicationInfo().nativeLibraryDir;
        String[] names = dir == null ? null : new java.io.File(dir).list();
        for (int i = 0; names != null && i < names.length; i++) if (names[i].endsWith("_libretro_android.so")) return true;
        return false;
    }

    /** Asked once per activity: installing RetroArch while the app is open shows on the next open. */
    private Boolean retroArchInstalled;

    private static final String BROWSE = "dev.daysidestation.dayside.cap.mediaservice.shell.BrowseActivity";

    /** The search field at the top of the Play tab: a fixed-height box that opens the search. */
    private void openBrowse(String mode) {
        try { startActivity(new Intent().setClassName(this, BROWSE).putExtra("mode", mode)); }
        catch (RuntimeException absent) { toast("Not available in this build"); }
    }

    private void addPlay() {
        // The player screen is media-service's (installed code in another capability), so
        // it is named, and offered only in a build that has it.
        Intent nowPlaying = new Intent().setClassName(this, NOW_PLAYING);
        boolean player = getPackageManager().resolveActivity(nowPlaying, 0) != null;
        // Not a library to browse: what this phone is in the middle of, and the playlists
        // already chosen (Drive, widgets, Driving Radio), each one tap from playing here.
        if (player) {
            // One "Continue" (owner, phones 391 to 393): audio and video in one paged grid, newest first (ContinueList).
            // Two reads fill it, each keeping its own last answer; the list is drawn from both.
            LinearLayout continuing = new LinearLayout(this);
            continuing.setOrientation(LinearLayout.VERTICAL);
            column.addView(continuing, new LinearLayout.LayoutParams(-1, -2));
            continueBox = continuing;
            watchingBox = continuing;
            // The grid opens on its first page (the newest) whenever the tab is built (phone 393).
            continuePage = 0;
            // Both reads' cached answers first, then one draw: never the audio half alone for a frame (393's
            // second home.continue line, {count:1, kinds:audio:1}, was that half-drawn list).
            continueReady = false;
            loadContinue(continuing);
            loadWatching(continuing);
            continueReady = true;
            drawContinue();
            addKept();
            // Your playlists, the household's starred few, with today's Driving Radio pick first as Play now (owner,
            // 2026-12-16): open the phone, press it, music.
            DrivingRadioSettings radio = new DrivingRadioSettings(this);
            java.util.List<DrivingRadioSettings.Staple> mine = radio.staged();
            java.util.List<String> today = radio.today();
            String now = PlayNow.pick(mine, today);
            if (!mine.isEmpty()) {
                section("Your playlists");
                playlistTiles(PlayNow.first(mine, now), now);
            }
            // The library itself, under them: the Play tab is the library (no "Browse library" row to tap into).
            addShelves();
        }
        // Games as a section of the library, where the device file says so (games.placement library or both).
        gamesBox = null;
        if (gamesInLibrary()) {
            grid = null;
            column.addView(dev.daysidestation.dayside.shellkit.ShelfPage.rail(this, t, "Games", true));
            gamesBox = new LinearLayout(this);
            gamesBox.setOrientation(LinearLayout.VERTICAL);
            column.addView(gamesBox, new LinearLayout.LayoutParams(-1, -2));
            refillGamesSection();
        }
        // Setting up, at the very bottom: what the car plays, Driving Radio's day rules, the home-screen widget.
        // A rail like the library's groups above it.
        grid = null;
        column.addView(dev.daysidestation.dayside.shellkit.ShelfPage.rail(this, t, "Setup", true));
        flatRow("Drive playlists", "The playlists on the car's Drive tab", "play", "›", this::showMediaChoices);
        flatRow("Driving Radio", "Set the default and day rules", "play", "›", this::showDrivingRadio);
        if (!canPinWidgets()) {
            flatRow("Widget on Home", "How to put a playlist on your home screen", "open", "›",
                    () -> showManualWidgetPlacement(null));
        }
    }

    /** The Play tab's Games section (games.placement library or both), null when it has none. */
    private LinearLayout gamesBox;

    /** Draws the games into the Play tab's section, if it is up: the Games tab's shelf, in place. */
    private void refillGamesSection() {
        if (gamesBox == null || tab != HomeSections.PLAY || playlistScreen != null) return;
        LinearLayout keep = column;
        grid = null;
        column = gamesBox;
        try {
            gamesBox.removeAllViews();
            addGameCategories();
        } finally {
            column = keep;
            grid = null;
        }
    }

    /**
     * The Library's Games section (owner, 2026-12-16: not every game on the home page): one tile per
     * category (games.groups, else per console), its cover the first game's and its count under its
     * name; a tap opens that category's games (EXTRA_GAMES_GROUP).
     */
    private void addGameCategories() {
        if (gamesAnswer == null) {
            if (!gamesLoading && gamesError == null) loadGames();
            column.addView(label(gamesError != null ? gamesError : "Loading games…", Type.LABEL, t.inkMuted));
            return;
        }
        List<JSONObject> all = new ArrayList<>();
        for (String key : new String[] { "games", "configured" }) {
            JSONArray list = gamesAnswer.optJSONArray(key);
            for (int i = 0; list != null && i < list.length(); i++) {
                JSONObject g = list.optJSONObject(i);
                if (g != null) all.add(g);
            }
        }
        java.util.LinkedHashMap<String, List<JSONObject>> groups = GamesLayout.group(all, gamesAnswer.optString("groups", ""));
        if (groups.isEmpty()) {
            column.addView(label("Home's game library has no games for this device's systems yet.", Type.LABEL, t.inkMuted));
            return;
        }
        // The library's own columns (shell-kit LibraryViews.Columns): four across, a short row spread
        // space-around, so two categories sit as the library's two-tile groups do (owner, 2026-12-16).
        dev.daysidestation.dayside.shellkit.LibraryViews.Columns tiles = new dev.daysidestation.dayside.shellkit.LibraryViews.Columns(
                this, dev.daysidestation.dayside.shellkit.LibraryTiles.COLUMNS, dp(dev.daysidestation.dayside.shellkit.LibraryTiles.GAP_DP));
        final float corner = t.radius(Radius.SMALL);
        for (java.util.Map.Entry<String, List<JSONObject>> e : groups.entrySet()) {
            String name = e.getKey().trim();
            List<JSONObject> games = e.getValue();
            LinearLayout cell = new LinearLayout(this);
            cell.setOrientation(LinearLayout.VERTICAL);
            cell.setBackground(t.pressable(null));
            dev.daysidestation.dayside.shellkit.LibraryViews.Square square = new dev.daysidestation.dayside.shellkit.LibraryViews.Square(this);
            square.setBackground(t.round(t.surfaceVariant, Radius.SMALL));
            square.setClipToOutline(true);
            square.setOutlineProvider(new android.view.ViewOutlineProvider() {
                @Override public void getOutline(View v, android.graphics.Outline o) { o.setRoundRect(0, 0, v.getWidth(), v.getHeight(), corner); }
            });
            ImageView cover = new ImageView(this);
            cover.setScaleType(ImageView.ScaleType.CENTER_CROP);
            square.addView(cover, new android.widget.FrameLayout.LayoutParams(-1, -1));
            JSONObject first = games.get(0);
            String artPath = first.optString("art", "");
            if (!artPath.isEmpty()) loadLocalCover(cover, artPath); else loadCover(cover, first.optString("cover", ""));
            cell.addView(square, new LinearLayout.LayoutParams(-1, -2));
            TextView title = t.text(this, name, Type.LABEL, t.ink, true);
            title.setMaxLines(2);
            title.setGravity(Gravity.CENTER_HORIZONTAL);
            title.setPadding(0, dp(dev.daysidestation.dayside.shellkit.LibraryTiles.TEXT_GAP_DP), 0, 0);
            cell.addView(title);
            TextView count = t.text(this, games.size() + (games.size() == 1 ? " game" : " games"), Type.CAPTION, t.inkMuted, false);
            count.setGravity(Gravity.CENTER_HORIZONTAL);
            cell.addView(count);
            cell.setContentDescription(name + ", " + count.getText());
            cell.setOnClickListener(v -> startActivity(new Intent(this, PhoneHomeActivity.class).putExtra(EXTRA_GAMES_GROUP, name)));
            dev.daysidestation.dayside.shellkit.UiTelemetry.tag(cell, "play.games-category");
            tiles.addView(cell);
        }
        column.addView(tiles, new LinearLayout.LayoutParams(-1, -2));
    }

    /** The device file moved the games (tab, library, both): the bar and the page follow. */
    private void placementMoved() {
        if (tab == HomeSections.GAMES && !gamesTab()) { selectTab(HomeSections.PLAY, 0); return; }
        fillTabs();
        if (playlistScreen == null && (tab == HomeSections.PLAY || tab == HomeSections.GAMES)) rebuildPage();
    }

    /** The Library's shelves on the Play tab: the last answer at once, then home's when it differs. */
    private void addShelves() {
        LinearLayout box = new LinearLayout(this);
        box.setOrientation(LinearLayout.VERTICAL);
        column.addView(box, new LinearLayout.LayoutParams(-1, -2));
        grid = null;
        dev.daysidestation.dayside.shellkit.ShelfPage page = new dev.daysidestation.dayside.shellkit.ShelfPage(this, t, (tile, openArt) -> {
            try {
                startActivity(new Intent().setClassName(this, BROWSE).putExtra("mode", "level").putExtra("parent", tile.optString("id"))
                        .putExtra("kind", tile.optString("pageKind", "library")).putExtra("title", tile.optString("title"))
                        .putExtra("subtitle", tile.optString("word")).putExtra("art", openArt));
            } catch (RuntimeException absent) { toast("Not available in this build"); }
        });
        int contentPx = Math.max(dp(200), getResources().getDisplayMetrics().widthPixels - 2 * dp(wc.marginDp()));
        SharedPreferences cache = history.home(this);
        String last = cache.getString(SHELVES_KEY, "");
        if (!last.isEmpty()) {
            try { page.draw(box, new JSONObject(last), contentPx, true); } catch (Exception unreadable) { /* drawn when home answers */ }
        }
        String body;
        try { body = new JSONObject().put("op", "library").put("surface", "phone").put("shelves", true).toString(); }
        catch (Exception impossible) { return; }
        call("media", body, reply -> {
            if (!reply.has("groups") || box.getParent() == null) return;
            String now = reply.toString();
            if (!reply.optBoolean("offline", false)) cache.edit().putString(SHELVES_KEY, now).apply();
            if (now.equals(last) && box.getChildCount() > 0) return;
            page.draw(box, reply, contentPx, true);
            dev.daysidestation.dayside.shellkit.UiTelemetry.event("Home", "home.shelves",
                    new JSONObject(java.util.Map.of("shelves", dev.daysidestation.dayside.shellkit.ShelfPage.shelves(reply))));
        }, failure -> { /* the last shelves stay */ });
    }

    /** The Play tab's last library answer, drawn at once on the next open. */
    private static final String SHELVES_KEY = "shelves";

    /**
     * "On this phone": the collections kept for listening without a network (media-service's
     * downloads, read from shell-kit's KeptIndex), with how far each download is and the room
     * they take against the cap. A tap plays a collection here. Redrawn every few seconds
     * while something is still downloading.
     */
    private LinearLayout keptBox, continueBox, watchingBox;
    private final Runnable keptTick = this::fillKept;

    /** Each second the keep store publishes live bytes: the downloading cards redraw their words, bar and Retry, nothing else. */
    private void redrawLive() {
        if (keptCards == null) return;
        for (int i = 0; i < keptCards.getChildCount(); i++) {
            View card = keptCards.getChildAt(i);
            Object k = card.getTag(R.id.dayside_home_kept);
            if (card.getTag() instanceof KeptCard && k instanceof JSONObject) bindKeptCard(card, (JSONObject) k);
        }
    }

    private final Runnable liveRedraw = this::redrawLive;

    private void addKept() {
        keptBox = new LinearLayout(this);
        keptBox.setOrientation(LinearLayout.VERTICAL);
        grid = null;
        // A list of downloads with their progress: no wider than a readable line on a tablet.
        column.addView(readable(keptBox));
        keptHead = null;
        keptShown = null;
        fillKept();
    }

    /** The parts of "On this phone" a refresh updates in place. */
    private LinearLayout keptHead, keptCards;
    private TextView keptRoom, keptOver;
    private dev.daysidestation.dayside.shellkit.KeyedRows<JSONObject> keptRows;
    /** What the section shows now (the index and the room line): the same again redraws nothing. */
    private String keptShown;

    /**
     * Refreshes "On this phone" in place: the heading and room line keep their views, cards
     * are kept by content id and only their words, progress and Retry change, and an index
     * equal to the one shown touches nothing. A press on a card survives the refresh.
     */
    private void fillKept() {
        timer.removeCallbacks(keptTick);
        if (keptBox == null || !onPage(keptBox) || isFinishing()) return;
        java.util.List<JSONObject> index = dev.daysidestation.dayside.shellkit.KeptIndex.read(MediaPartition.files(getFilesDir()));
        long cap = dev.daysidestation.dayside.shellkit.KeptIndex.capMb(MediaPartition.files(getFilesDir()));
        long used = dev.daysidestation.dayside.shellkit.KeptIndex.usedBytes(index);
        long free = freeOnPhone();
        // "1.2 GB kept · 4 GB limit · 15 GB free on phone": room visible before it is a problem.
        String room = dev.daysidestation.dayside.shellkit.KeptIndex.roomLine(used, cap, free);
        String over = dev.daysidestation.dayside.shellkit.KeptIndex.overLine(
                dev.daysidestation.dayside.shellkit.KeptIndex.effectiveLimitBytes(cap, free, used), used);
        dev.daysidestation.dayside.shellkit.KeptIndex.largestFirst(index);
        boolean busy = false;
        for (JSONObject k : index) if (dev.daysidestation.dayside.shellkit.KeptIndex.changing(k.optString("state"))) busy = true;
        // The first three blocks (a kept artist or author is one block, its first units under
        // it; spec §3.11); the rest on On this phone.
        java.util.List<JSONObject> first = dev.daysidestation.dayside.shellkit.KeptGroups.firstBlocks(
                dev.daysidestation.dayside.shellkit.KeptGroups.rows(index), 3, 3);
        // Moving, checking, queued or removing: refreshed every 3 s; waiting: every 30 s (a network or room may come).
        // The live bytes come through LiveDownloads (liveRedraw), not from this poll.
        if (busy) timer.postDelayed(keptTick, 3000);
        else if (!index.isEmpty()) timer.postDelayed(keptTick, 30_000);
        String shown = first + "|" + room + "|" + over + "|" + index.isEmpty();
        if (shown.equals(keptShown)) return;
        keptShown = shown;
        if (index.isEmpty()) {
            keptBox.removeAllViews();
            keptHead = null;
            return;
        }
        if (keptHead == null) {
            keptBox.removeAllViews();
            keptHead = new LinearLayout(this);
            keptHead.setOrientation(LinearLayout.VERTICAL);
            TextView heading = label("On this phone", Type.TITLE, t.ink);
            heading.setPadding(0, dp(10), 0, dp(2));
            keptHead.addView(heading);
            keptRoom = label("", Type.LABEL, t.inkMuted);
            keptHead.addView(keptRoom);
            keptOver = label("", Type.LABEL, t.attention);
            keptHead.addView(keptOver);
            keptBox.addView(keptHead);
            keptCards = new LinearLayout(this);
            keptCards.setOrientation(LinearLayout.VERTICAL);
            keptBox.addView(keptCards);
            keptRows = new dev.daysidestation.dayside.shellkit.KeyedRows<>(keptCards, new dev.daysidestation.dayside.shellkit.KeyedRows.Rows<JSONObject>() {
                @Override public String key(JSONObject k) { return dev.daysidestation.dayside.shellkit.KeptGroups.key(k); }
                @Override public String signature(JSONObject k) { return k.toString(); }
                @Override public View create(JSONObject k) { return keptCard(k); }
                @Override public View update(View card, JSONObject k) { bindKeptCard(card, k); return card; }
            });
            TextView manage = label("Manage downloads ›", Type.LABEL, t.inkMuted);
            manage.setPadding(dp(4), dp(10), dp(4), dp(6));
            manage.setContentDescription("Manage downloads: everything kept on this phone");
            dev.daysidestation.dayside.shellkit.UiTelemetry.tag(manage, "play.kept.manage");
            manage.setOnClickListener(v -> openDownloads(null));
            keptBox.addView(manage);
        }
        keptRoom.setText(room);
        keptOver.setText(over);
        keptOver.setVisibility(over.isEmpty() ? View.GONE : View.VISIBLE);
        keptRows.show(first);
    }

    /** A kept card's views, so a refresh changes its words and buttons without a new view. */
    private static final class KeptCard {
        ImageView cover;
        TextView name, sub, retry, side;
        /** The item's progress inside its card while it downloads: filled, or sliding when its length is unknown. */
        android.widget.ProgressBar bar;
    }

    private static boolean keptGroupRow(JSONObject k) {
        return dev.daysidestation.dayside.shellkit.KeptGroups.GROUP.equals(k.optString(dev.daysidestation.dayside.shellkit.KeptGroups.ROW));
    }

    private static boolean keptUnitRow(JSONObject k) {
        return dev.daysidestation.dayside.shellkit.KeptGroups.UNIT.equals(k.optString(dev.daysidestation.dayside.shellkit.KeptGroups.ROW));
    }

    /** A kept group's ⋮: Choose… (its sheet, on On this phone) and Remove all of <name> (confirmed). */
    private void keptGroupMenu(View anchor, JSONObject g) {
        JSONObject grp = g.optJSONObject("group");
        String gid = grp == null ? "" : grp.optString("id"), title = g.optString("title");
        dev.daysidestation.dayside.shellkit.ItemSheet.of(this, "Home")
                .heading(title, dev.daysidestation.dayside.shellkit.KeptGroups.line(g))
                .row(dev.daysidestation.dayside.shellkit.R.drawable.dayside_ic_tune, "Choose…", () -> {
                    Intent i = new Intent().setClassName(this, DOWNLOADS).putExtra("choose", gid)
                            .putExtra("chooseKind", g.optString("kind")).putExtra("chooseTitle", title);
                    try { startActivity(i); } catch (RuntimeException absent) { toast("Downloads are not in this build"); }
                })
                .destructive(dev.daysidestation.dayside.shellkit.R.drawable.dayside_ic_delete, "Remove all of " + title, () ->
                    new AlertDialog.Builder(this, DaysideTheme.alert()).setTitle("Remove all of " + title + "?")
                            .setMessage(dev.daysidestation.dayside.shellkit.KeptGroups.line(g) + ". Anything also kept on its own stays.")
                            .setPositiveButton("Remove", (dlg, w) -> keepJob("group-remove", gid))
                            .setNegativeButton("Cancel", null).show())
                .show();
    }

    private View keptCard(JSONObject k) {
        KeptCard h = new KeptCard();
        LinearLayout card = new LinearLayout(this);
        card.setGravity(Gravity.CENTER_VERTICAL);
        card.setMinimumHeight(dp(72));
        card.setPadding(0, dp(8), 0, dp(8));
        card.setBackground(t.pressable(null));
        h.cover = new ImageView(this);
        h.cover.setScaleType(ImageView.ScaleType.CENTER_CROP);
        dev.daysidestation.dayside.shellkit.CoverGlyph.behind(h.cover, t, dev.daysidestation.dayside.shellkit.CoverGlyph.Kind.ALBUM, dp(56), t.radius(Radius.SMALL));
        card.addView(h.cover, new LinearLayout.LayoutParams(dp(56), dp(56)));
        LinearLayout words = new LinearLayout(this);
        words.setOrientation(LinearLayout.VERTICAL);
        words.setPadding(dp(12), 0, 0, 0);
        h.name = t.listTitle(this, "");
        h.name.setMaxLines(2);
        h.name.setEllipsize(android.text.TextUtils.TruncateAt.END);
        words.addView(h.name);
        h.sub = label("", Type.LABEL, t.inkMuted);
        h.sub.setMaxLines(1);
        h.sub.setEllipsize(android.text.TextUtils.TruncateAt.END);
        words.addView(h.sub);
        h.bar = new android.widget.ProgressBar(this, null, android.R.attr.progressBarStyleHorizontal);
        h.bar.setMax(1000);
        h.bar.setProgressTintList(android.content.res.ColorStateList.valueOf(t.primary));
        h.bar.setProgressBackgroundTintList(android.content.res.ColorStateList.valueOf(t.track));
        h.bar.setIndeterminateTintList(android.content.res.ColorStateList.valueOf(t.primary));
        h.bar.setVisibility(View.GONE);
        h.bar.setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_NO);
        LinearLayout.LayoutParams barLp = new LinearLayout.LayoutParams(-1, dp(3));
        barLp.topMargin = dp(6);
        words.addView(h.bar, barLp);
        card.addView(words, new LinearLayout.LayoutParams(0, -2, 1));
        // A group's ⋮, or a unit's Remove (an icon button); none on a lone item.
        h.side = label("", Type.TITLE, t.inkMuted);
        h.side.setGravity(Gravity.CENTER);
        h.side.setMinWidth(dp(48));
        h.side.setMinHeight(dp(48));
        h.side.setBackground(t.pressable(null));
        h.retry = label("Retry", Type.LABEL, t.ink);
        h.retry.setPadding(dp(12), dp(10), dp(4), dp(10));
        dev.daysidestation.dayside.shellkit.UiTelemetry.tag(h.retry, "play.kept.retry");
        card.addView(h.retry);
        card.addView(h.side);
        dev.daysidestation.dayside.shellkit.UiTelemetry.tag(card, "play.kept");
        // Long-press: the item sheet (Open on this phone, Remove).
        card.setOnLongClickListener(v -> {
            JSONObject k2 = (JSONObject) card.getTag(R.id.dayside_home_kept);
            if (k2 == null) { openDownloads(null); return true; }
            return keepMenu(card, "c:" + k2.optString("contentId"), k2.optString("contentId"), k2.optString("kind", "album"), k2.optString("title"), k2.optString("art"));
        });
        dev.daysidestation.dayside.shellkit.MoreOptions.attach(card, () -> {
            JSONObject k2 = (JSONObject) card.getTag(R.id.dayside_home_kept);
            return k2 == null ? "" : k2.optString("title");
        }, () -> card.performLongClick());
        LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(-1, -2);
        lp.topMargin = dp(6);
        card.setLayoutParams(lp);
        card.setTag(h);
        bindKeptCard(card, k);
        return card;
    }

    /** Puts one kept collection's words, cover, Retry and tap on its card (new or refreshed). */
    private void bindKeptCard(View card, JSONObject k) {
        KeptCard h = (KeptCard) card.getTag();
        card.setTag(R.id.dayside_home_kept, k);
        String title = k.optString("title");
        boolean group = keptGroupRow(k), unit = keptUnitRow(k);
        String cid = k.optString("contentId");
        dev.daysidestation.dayside.shellkit.LiveDownload live = group ? null : dev.daysidestation.dayside.shellkit.LiveDownloads.get(cid);
        String line = group ? dev.daysidestation.dayside.shellkit.KeptGroups.line(k)
                : dev.daysidestation.dayside.shellkit.KeptIndex.describe(k, live);
        card.setPadding(unit ? dp(28) : dp(8), dp(8), dp(4), dp(8));
        h.side.setVisibility(group || unit ? View.VISIBLE : View.GONE);
        if (group) {
            h.side.setText("⋮");
            h.side.setContentDescription("More for " + title);
            h.side.setOnClickListener(v -> keptGroupMenu(v, k));
        } else if (unit) {
            h.side.setText("✕");
            h.side.setContentDescription("Remove " + title);
            h.side.setOnClickListener(v -> new AlertDialog.Builder(this, DaysideTheme.alert()).setTitle("Remove " + title + "?")
                    .setMessage("The rest of the group stays, and it is not kept again by itself.")
                    .setPositiveButton("Remove", (d, w) -> keepJob("unit-remove", cid))
                    .setNegativeButton("Cancel", null).show());
        }
        h.name.setText(title);
        h.sub.setText(line);
        loadCover(h.cover, k.optString("art"));
        // A bar inside the card while it downloads: filled, sliding while the length is unknown, standing still when stalled.
        if (live == null) h.bar.setVisibility(View.GONE);
        else {
            h.bar.setVisibility(View.VISIBLE);
            float f = live.fraction();
            boolean slides = f < 0 && !live.stalled();
            if (h.bar.isIndeterminate() != slides) h.bar.setIndeterminate(slides);
            if (!slides) h.bar.setProgress(Math.round(Math.max(0f, f) * 1000));
        }
        boolean stalled = live != null && live.stalled();
        boolean retryable = dev.daysidestation.dayside.shellkit.KeptIndex.retryable(k) || stalled;
        h.retry.setVisibility(retryable ? View.VISIBLE : View.GONE);
        h.retry.setContentDescription("Retry " + title);
        // A stalled transfer is restarted (media-service's remedy); a failed track is fetched again.
        h.retry.setOnClickListener(v -> keepJob(stalled ? "restart" : "retry", cid));
        card.setContentDescription(title + ". " + line);
        String id = "c:" + cid;
        // A group opens On this phone, where its units are; a part-kept collection plays too:
        // online it streams the rest; offline, what is here.
        if (group) card.setOnClickListener(v -> openDownloads(null));
        else if (k.optInt("total") > 0) card.setOnClickListener(v -> playHere(id, title, "", k.optString("art"), false));
        else card.setOnClickListener(v -> toast(line));
    }

    /**
     * Whether this phone has a network that reaches the internet now. ACCESS_NETWORK_STATE
     * comes from the base shell; without it this answers true (nothing is dimmed).
     */
    @android.annotation.SuppressLint("MissingPermission")
    private boolean online() {
        try {
            android.net.ConnectivityManager cm = getSystemService(android.net.ConnectivityManager.class);
            android.net.NetworkCapabilities c = cm == null ? null : cm.getNetworkCapabilities(cm.getActiveNetwork());
            return c != null && c.hasCapability(android.net.NetworkCapabilities.NET_CAPABILITY_INTERNET);
        } catch (RuntimeException unknown) {
            return true;
        }
    }

    /**
     * Asks media-service's keeper (its KeepJob, so it runs whether or not the player is up)
     * to act on one kept collection. The job id is KeepJob.actionId's: one per action and
     * item, so two quick taps on two items are two jobs.
     */
    private void keepJob(String what, String contentId) {
        try {
            android.app.job.JobScheduler js = getSystemService(android.app.job.JobScheduler.class);
            android.os.PersistableBundle extras = new android.os.PersistableBundle();
            extras.putString("action", what);
            extras.putString("contentId", contentId);
            extras.putString("mediaId", "");
            int id = KEEP_ACTION_BASE + Math.floorMod((what + "|" + contentId).hashCode(), KEEP_ACTION_SLOTS);
            js.schedule(new android.app.job.JobInfo.Builder(id,
                    new android.content.ComponentName(getPackageName(), KEEP_JOB)).setOverrideDeadline(0).setExtras(extras).build());
            timer.postDelayed(keptTick, 1500);
        } catch (RuntimeException notScheduled) {
            toast("Could not do that now");
        }
    }

    /** On this phone (media-service's screen; widgets does not link media-service). {@code keepMediaId}: Keep this first. */
    private void openDownloads(String keepMediaId) {
        Intent i = new Intent().setClassName(this, DOWNLOADS);
        if (keepMediaId != null) i.putExtra("keep", keepMediaId);
        try { startActivity(i); } catch (RuntimeException absent) { toast("Downloads are not in this build"); }
    }

    /**
     * Keep, here: media-service's keep flow by name (widgets does not link it), with its inline
     * "Checking size of <title>… · Cancel"; On this phone opens only when the build lacks it.
     */
    private void keepHere(String mediaId, String title) {
        try {
            Class.forName("dev.daysidestation.dayside.cap.mediaservice.shell.KeepEntry")
                    .getMethod("keep", android.app.Activity.class, String.class, String.class)
                    .invoke(null, this, mediaId, title == null ? "" : title);
        } catch (ReflectiveOperationException | RuntimeException older) {
            Intent i = new Intent().setClassName(this, DOWNLOADS).putExtra("keep", mediaId).putExtra("keepTitle", title);
            try { startActivity(i); } catch (RuntimeException absent) { toast("Downloads are not in this build"); }
        }
    }

    /** Long-press on something playable: Keep it on this phone, or see it there when it is kept. */
    private boolean keepMenu(View anchor, String mediaId, String contentId) {
        return keepMenu(anchor, mediaId, contentId, null, null, null);
    }

    /** Keep, or its state; and Open (the collection's page) when {@code openKind} is given: the item sheet (D17). */
    private boolean keepMenu(View anchor, String mediaId, String contentId, String openKind, String title, String art) {
        JSONObject kept = keptFor(contentId);
        dev.daysidestation.dayside.shellkit.ItemSheet sheet = dev.daysidestation.dayside.shellkit.ItemSheet.of(this, "Home")
                .item(art, dev.daysidestation.dayside.shellkit.CoverGlyph.of(openKind), title == null ? "" : title, "",
                        kept == null ? "" : dev.daysidestation.dayside.shellkit.KeptIndex.describe(kept));
        if (openKind != null && mediaId.startsWith("c:")) sheet.row(dev.daysidestation.dayside.shellkit.R.drawable.dayside_ic_open, "Open", () -> {
            dev.daysidestation.dayside.shellkit.UiTelemetry.event("Browse", "browse.open_from_tile", new JSONObject());
            try {
                startActivity(new Intent().setClassName(this, BROWSE).putExtra("mode", "level").putExtra("parent", mediaId)
                        .putExtra("kind", openKind).putExtra("title", title == null ? "" : title).putExtra("art", art == null ? "" : art));
            } catch (RuntimeException absent) { toast("Not available in this build"); }
        });
        sheet.row(dev.daysidestation.dayside.shellkit.R.drawable.dayside_ic_play, "Play on this phone", () -> playHere(mediaId, title, "", art, false));
        if (kept == null) sheet.row(dev.daysidestation.dayside.shellkit.R.drawable.dayside_ic_download, "Keep on this phone",
                () -> keepHere(mediaId, title));
        else {
            sheet.row(dev.daysidestation.dayside.shellkit.R.drawable.dayside_ic_on_phone, "On this phone", dev.daysidestation.dayside.shellkit.KeptIndex.describe(kept), () -> {
                dev.daysidestation.dayside.shellkit.UiTelemetry.event("Downloads", "keep.screen", new JSONObject());
                openDownloads(null);
            });
            sheet.destructive(dev.daysidestation.dayside.shellkit.R.drawable.dayside_ic_delete, "Remove from this phone", () -> keepJob("remove", contentId));
        }
        sheet.show();
        return true;
    }

    /** The kept collection holding {@code contentId} (itself or one of its tracks), or null. */
    private JSONObject keptFor(String contentId) {
        JSONObject kept = null;
        for (JSONObject k : dev.daysidestation.dayside.shellkit.KeptIndex.read(MediaPartition.files(getFilesDir()))) {
            if (contentId.equals(k.optString("contentId"))) kept = k;
            org.json.JSONArray ids = k.optJSONArray("trackIds");
            for (int i = 0; ids != null && i < ids.length(); i++) if (contentId.equals(ids.optString(i))) kept = k;
        }
        return kept;
    }

    private long freeOnPhone() {
        try { return new android.os.StatFs(MediaPartition.files(getFilesDir()).getPath()).getAvailableBytes(); }
        catch (RuntimeException unknown) { return 0; }
    }

    /** media-service's KeepJob and its action ids (KeepJob.ACTION_BASE, ACTION_SLOTS). */
    private static final String KEEP_JOB = "dev.daysidestation.dayside.cap.mediaservice.shell.KeepJob";
    private static final String DOWNLOADS = "dev.daysidestation.dayside.cap.mediaservice.shell.DownloadsActivity";
    private static final int KEEP_ACTION_BASE = 7_300, KEEP_ACTION_SLOTS = 100;

    /**
     * Opens Now playing on this phone and starts {@code mediaId} there (p: resumes a track, c:
     * plays a list). Now playing shows the tapped item from its first frame and starts it on
     * its own controller (media-service's Starting extras, set by name: that class is another
     * capability's). Nothing sits over it: Back works at once.
     *
     * @param longItem a book or a talk: Now playing keeps its chapter line's place from the first frame
     */
    private void playHere(String mediaId, String title, String subtitle, String art, boolean longItem) {
        // A quick double tap on a card starts it once, with one Now playing.
        if (!playGuard.admit(mediaId, android.os.SystemClock.elapsedRealtime())) return;
        playGuard.done();   // Now playing takes it from here; only the window holds a repeat
        Intent now = new Intent().setClassName(this, NOW_PLAYING).putExtra("target", "local")
                .addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP)
                .putExtra("starting.id", mediaId).putExtra("starting.title", title == null ? "" : title)
                .putExtra("starting.subtitle", subtitle == null ? "" : subtitle).putExtra("starting.art", art == null ? "" : art)
                .putExtra("starting.play", true).putExtra("starting.long", longItem);
        try { startActivity(now); }
        catch (RuntimeException absent) { toast("Not available in this build"); }
    }

    /**
     * "Continue listening": long audio this household started and did not finish (books,
     * courses, talks), newest first, from the payload's continue op. A tap resumes it here.
     * Nothing shows when there is nothing, or the payload cannot answer.
     */
    private void loadContinue(LinearLayout into) {
        // Drawn at once from the last answer, so the tab does not jump when the payload
        // answers; redrawn only when the answer is different (a book finished, a new one).
        SharedPreferences cache = history.home(this);
        String last = cache.getString("continue", "");
        fillContinue(into, last);
        String body;
        try { body = new JSONObject().put("op", "continue").put("limit", 6).toString(); }
        catch (Exception impossible) { return; }
        call("media", body, reply -> {
            org.json.JSONArray items = reply.optJSONArray("items");
            // A refusal is not "nothing to continue": the last answer stays.
            if (items == null) return;
            String now = items.toString();
            // Offline: only what plays from this phone, drawn but never kept as the last answer.
            if (reply.optBoolean("offline", false)) { if (into.getParent() != null) fillContinue(into, now, true); return; }
            int review = Math.max(0, reply.optInt("reviewCount", 0));
            boolean reviewChanged = review != cache.getInt("continueReview", 0);
            if ((now.equals(last) && !reviewChanged) || into.getParent() == null) return;
            cache.edit().putString("continue", now).putInt("continueReview", review).apply();
            fillContinue(into, now);
        }, failure -> { /* nothing to continue is not an error; the last answer stays */ });
    }

    private void fillContinue(LinearLayout into, String json) { fillContinue(into, json, false); }

    private void fillContinue(LinearLayout into, String json, boolean offline) {
        audioJson = json == null ? "" : json;
        audioOffline = offline;
        drawContinue();
    }

    /** The two reads' last answers (Continue listening's, Continue watching's), drawn as one grid. */
    private String audioJson = "", videoJson = "";
    private boolean audioOffline;
    /** Both reads' first (cached) answers are in: before that a draw would show half the list for a frame and log it. */
    private boolean continueReady;
    /** The page the grid is on; back to the first whenever the Play tab is built (the newest are on page 1). */
    private int continuePage;
    /** The last home.continue logged, so a redraw with the same list logs nothing. */
    private String continueLogged = "";

    /**
     * The one "Continue" (owner, phones 391 to 393; ContinueList, ContinueGrid): the heading, then 16:9 cards 3
     * across and 2 rows to a page, paged sideways (SnapPager) with dots under them for 2 or more pages, then the
     * one-time review row. Nothing when there is nothing to continue.
     */
    private void drawContinue() {
        LinearLayout into = continueBox;
        if (into == null || !continueReady) return;
        boolean wasEmpty = into.getChildCount() == 0;
        into.removeAllViews();
        shelfView = null;
        org.json.JSONArray audio = jsonArray(audioJson), video = jsonArray(videoJson);
        List<ContinueList.Row> rows = ContinueList.merge(audio, video, WatchingRows.drawn(online(), video));
        SharedPreferences cache = history.home(this);
        int review = cache.getInt("continueReview", 0);
        boolean reviewShown = !audioOffline && review > 0 && !cache.getBoolean("continueReviewOpened", false);
        if (rows.isEmpty() && !reviewShown) return;
        // The list arriving after the tab was drawn fades in rather than snapping what is below it down.
        if (wasEmpty) { into.setAlpha(0f); into.animate().alpha(1f).setDuration(180).start(); }
        TextView heading = label("Continue", Type.TITLE, t.ink);
        heading.setPadding(0, dp(10), 0, dp(8));
        into.addView(heading);
        int pages = ContinueList.pages(rows.size());
        artDraw = new java.util.LinkedHashMap<>();
        if (pages > 0) {
            dev.daysidestation.dayside.shellkit.SnapPager pager = new dev.daysidestation.dayside.shellkit.SnapPager(this);
            dev.daysidestation.dayside.shellkit.UiTelemetry.tag(pager, "play.continue.pager");
            for (int p = 0; p < pages; p++) {
                ContinueGrid.Page page = new ContinueGrid.Page(this, dp(ContinueList.GAP_DP), dp(ContinueList.CARD_MAX_DP));
                int[] span = ContinueList.slice(rows.size(), p);
                for (int i = span[0]; i < span[1]; i++) {
                    artDraw.put(ContinueArt.key(rows.get(i).item), "");
                    page.addView(continueCard(rows.get(i)));
                }
                pager.addView(page);
            }
            into.addView(pager, new LinearLayout.LayoutParams(-1, -2));
            ContinueGrid.Dots dots = new ContinueGrid.Dots(this, t.ink, dp(ContinueList.DOT_DP), dp(ContinueList.DOT_GAP_DP));
            if (ContinueList.dots(pages)) into.addView(dots, new LinearLayout.LayoutParams(-1, dp(ContinueList.DOTS_DP)));
            pager.setOnSettled((page, byUser) -> {
                continuePage = page;
                dots.set(pages, page);
                if (byUser) dev.daysidestation.dayside.shellkit.UiTelemetry.event("Home", "home.continue.page",
                        new JSONObject(java.util.Map.of("page", page + 1, "pages", pages)));
            });
            pager.show(Math.min(continuePage, pages - 1));
        }
        if (reviewShown) into.addView(reviewRow(review));
        String said = rows.size() + "|" + pages + "|" + ContinueList.kinds(rows);
        if (!said.equals(continueLogged)) {
            continueLogged = said;
            dev.daysidestation.dayside.shellkit.UiTelemetry.event("Home", "home.continue", new JSONObject(java.util.Map.of(
                    "count", rows.size(), "pages", pages, "layout", "grid3-paged", "kinds", ContinueList.kinds(rows))));
        }
        artSettled();
    }

    private static org.json.JSONArray jsonArray(String json) {
        try { return json == null || json.isEmpty() ? new org.json.JSONArray() : new org.json.JSONArray(json); }
        catch (Exception unreadable) { return new org.json.JSONArray(); }
    }

    /** This draw's tiles (key to kind, "" until chosen), for one home.continue.art per kind once all are chosen. */
    private java.util.Map<String, String> artDraw = new java.util.LinkedHashMap<>();
    /** The last tiles logged, so a redraw with the same tiles logs nothing. */
    private String artLogged = "";

    private void artChosen(String key, String kind) {
        if (artDraw.containsKey(key)) { artDraw.put(key, kind); artSettled(); }
    }

    /** Every tile chosen: home.continue.art {kind, count}, one event per kind, once per draw. */
    private void artSettled() {
        if (artDraw.isEmpty() || artDraw.containsValue("")) return;
        String said = artDraw.toString();
        if (said.equals(artLogged)) return;
        artLogged = said;
        for (java.util.Map.Entry<String, Integer> e : ContinueList.artCounts(artDraw.values()).entrySet()) {
            dev.daysidestation.dayside.shellkit.UiTelemetry.event("Home", "home.continue.art", new JSONObject(java.util.Map.of(
                    "kind", e.getKey(), "count", e.getValue())));
        }
    }

    /** A card's picture: the one chosen before draws in this frame; else it is chosen off the main thread. */
    private void loadTile(ImageView into, JSONObject item) {
        String key = ContinueArt.key(item);
        if (key.equals(into.getTag())) return;
        into.setTag(key);
        into.setImageDrawable(null);
        ContinueArt.Tile hit = ContinueArt.cached(key);
        if (hit != null) { into.setImageBitmap(hit.bitmap); artChosen(key, hit.kind); return; }
        String own = item.optString("art"), back = item.optString("backdrop");
        if (own.isEmpty() && back.isEmpty()) { artChosen(key, "none"); return; }
        int w = dp(ContinueList.TILE_W_DP), h = dp(ContinueList.TILE_H_DP);
        float blur = dp(ContinueArt.BLUR_DP);
        artworkWorker.execute(() -> {
            ContinueArt.Tile tile = ContinueArt.make(key, own, back, w, h, blur);
            runOnUiThread(() -> {
                if (isDestroyed()) return;
                if (tile != null && key.equals(into.getTag())) into.setImageBitmap(tile.bitmap);
                artChosen(key, tile == null ? "none" : tile.kind);
            });
        });
    }

    /**
     * One Continue card, audio or video (phone 393): the whole card is the picture (ContinueArt), a scrim over
     * all of it (35 % black to 85 %; phone 394), the words sitting on the bar, the title (one line, 12 sp, medium, white) and under it the time left ("43m left", 11 sp;
     * dropped when the font scale leaves no room), the bar on the bottom edge and, when the item is playing on
     * another device, a small cast glyph top right. The detail (part, episode, place) is the long-press sheet's.
     * A tap opens the item's page armed on its place; press and hold has its menu.
     */
    private View continueCard(ContinueList.Row r) {
        final JSONObject item = r.item;
        final String title = item.optString("title");
        final float corner = t.radius(Radius.SMALL);
        ContinueGrid.Card card = new ContinueGrid.Card(this);
        card.setClipToOutline(true);
        card.setOutlineProvider(new android.view.ViewOutlineProvider() {
            @Override public void getOutline(View v, android.graphics.Outline o) { o.setRoundRect(0, 0, v.getWidth(), v.getHeight(), corner); }
        });
        card.setBackgroundColor(t.surfaceVariant);
        // The ripple and the long-press tint take the card's rounded shape (DaysideTheme.pressable's mask).
        card.setForeground(t.pressable(DaysideTheme.round(0x00000000, corner)));
        ImageView picture = new ImageView(this);
        picture.setScaleType(ImageView.ScaleType.CENTER_CROP);
        dev.daysidestation.dayside.shellkit.CoverGlyph.behind(picture, t, dev.daysidestation.dayside.shellkit.CoverFace.glyphKind(r.video,
                dev.daysidestation.dayside.shellkit.CoverGlyph.Kind.BOOK), dp(32), 0);
        picture.setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_NO);
        card.addView(picture, new android.widget.FrameLayout.LayoutParams(-1, -1));
        loadTile(picture, item);
        // The scrim over the whole card (phone 394): 35 % black at the top, 60 % a third down, 85 % at the foot,
        // so white words are at least 4.5:1 over a white sky wherever the title starts (ContinueList.whiteContrast).
        android.graphics.drawable.GradientDrawable shade = new android.graphics.drawable.GradientDrawable(
                android.graphics.drawable.GradientDrawable.Orientation.TOP_BOTTOM, ContinueList.scrimColors());
        shade.setGradientCenter(0.5f, ContinueList.SCRIM_MID_AT);
        View shadeView = new View(this);
        shadeView.setBackground(shade);
        card.addView(shadeView, new android.widget.FrameLayout.LayoutParams(-1, -1));
        LinearLayout words = new LinearLayout(this);
        words.setOrientation(LinearLayout.VERTICAL);
        words.setPadding(dp(ContinueList.PAD_DP), 0, dp(ContinueList.PAD_DP), dp(ContinueList.UNDER_DP + ContinueList.BAR_DP));
        android.graphics.Typeface medium = Build.VERSION.SDK_INT >= 28
                ? android.graphics.Typeface.create(t.face(false), 500, false) : t.face(true);
        TextView name = new TextView(this);
        name.setText(title);
        name.setTextSize(android.util.TypedValue.COMPLEX_UNIT_SP, 12);
        name.setTypeface(medium);
        name.setTextColor(0xFFFFFFFF);
        name.setSingleLine(true);
        name.setEllipsize(android.text.TextUtils.TruncateAt.END);
        name.setShadowLayer(dp(3), 0, dp(1), 0x99000000);
        words.addView(name);
        boolean here = !r.video && dev.daysidestation.dayside.shellkit.KeptIndex.onPhone(
                dev.daysidestation.dayside.shellkit.KeptIndex.read(MediaPartition.files(getFilesDir())), item.optString("contentId"));
        boolean reachable = here || online();
        TextView left = new TextView(this);
        left.setText(reachable ? ContinueList.timeLine(item, r.video) : "Needs a connection");
        left.setTextSize(android.util.TypedValue.COMPLEX_UNIT_SP, 11);
        left.setTypeface(t.face(false));
        left.setTextColor(0xCCFFFFFF);
        left.setSingleLine(true);
        left.setShadowLayer(dp(3), 0, dp(1), 0x99000000);
        if (left.getText().length() > 0) words.addView(left);
        card.title = name;
        card.time = left;
        card.padPx = dp(ContinueList.PAD_DP);
        card.underPx = dp(ContinueList.UNDER_DP);
        card.barPx = dp(ContinueList.BAR_DP);
        card.addView(words, new android.widget.FrameLayout.LayoutParams(-1, -2, Gravity.BOTTOM));
        float done = r.video ? (WatchingRows.hasBar(item) ? WatchingRows.fill(item) : 0f)
                : ContinueList.share(item.optLong("playhead"), item.optLong("duration"));
        if (done > 0f) {
            // On the picture's bottom edge, full width; the card's rounded clip rounds its ends.
            android.widget.FrameLayout bar = new android.widget.FrameLayout(this);
            bar.setBackgroundColor(0x4DFFFFFF);
            View fill = new View(this);
            fill.setBackgroundColor(t.primary);
            fill.setPivotX(0);
            fill.setScaleX(done);
            bar.addView(fill, new android.widget.FrameLayout.LayoutParams(-1, -1));
            card.addView(bar, new android.widget.FrameLayout.LayoutParams(-1, dp(ContinueList.BAR_DP), Gravity.BOTTOM));
        }
        if (ContinueList.playingElsewhere(item)) {
            ImageView cast = new ImageView(this);
            cast.setImageResource(dev.daysidestation.dayside.shellkit.R.drawable.dayside_ic_cast);
            cast.setImageTintList(android.content.res.ColorStateList.valueOf(0xFFFFFFFF));
            cast.setBackground(DaysideTheme.round(0x80000000, dp(10)));
            cast.setPadding(dp(3), dp(3), dp(3), dp(3));
            cast.setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_NO);
            android.widget.FrameLayout.LayoutParams at = new android.widget.FrameLayout.LayoutParams(dp(20), dp(20), Gravity.TOP | Gravity.END);
            at.topMargin = dp(4);
            at.rightMargin = dp(4);
            card.addView(cast, at);
        }
        String where = ContinueRow.place(item);
        String spoken = ContinueList.spoken(r.video ? item.optString("spoken", title) : title, item, r.video, done);
        if (!reachable) spoken = title + ", needs a connection";
        card.setContentDescription(spoken + (where.isEmpty() ? "" : ", " + where));
        if (r.video) {
            dev.daysidestation.dayside.shellkit.UiTelemetry.tag(card, "play.watching");
            card.setOnClickListener(v -> {
                if (!online()) { toast("Needs a connection: video is not kept on the phone"); return; }
                // Always its season's page (a film's own), armed on this episode and the device it was left on.
                openContinue(ContinueRow.page(item, true), "watching");
            });
            // Press and hold, and TalkBack's "More options": Play from the start · Play on… · Mark watched · Remove from list.
            card.setOnLongClickListener(v -> watchingMenu(item));
            dev.daysidestation.dayside.shellkit.MoreOptions.attach(card, title, () -> watchingMenu(item));
            return card;
        }
        String id = item.optString("id"), sub = item.optString("subtitle");
        dev.daysidestation.dayside.shellkit.UiTelemetry.tag(card, "play.continue");
        if (!reachable) card.setAlpha(0.45f);
        card.setOnClickListener(v -> {
            if (!here && !online()) { toast("Needs a connection: this is not kept on the phone"); return; }
            // Always the book's or collection's page, its button armed on the resume point and the device it was left on.
            ContinueRow.Page page = ContinueRow.page(item, false);
            // Offline, a part with no book of its own can't be looked up: it resumes here, as it is kept here.
            if (page.lookup && !online()) { playHere(id, title, sub, item.optString("art"), true); return; }
            openContinue(page, "continue");
        });
        // Press and hold: Open · Keep on this phone (or its state) · Mark finished · Remove from Continue.
        card.setOnLongClickListener(v -> continueMenu(card, item));
        dev.daysidestation.dayside.shellkit.MoreOptions.attach(card, title, () -> continueMenu(card, item));
        return card;
    }

    /**
     * A Continue card's long-press (ops:docs/superpowers/specs/2026-11-26-phone-lookup-and-browse.md
     * §10; the tap is Open since 2026-12-11): Resume on this phone, Keep on this phone or its state, Mark finished (every
     * part, by the book's id), Remove from Continue listening. Remove and Mark finished take
     * the card away at once, with Undo for 6 s; the hide is home's (every device and the web)
     * and is queued on the phone while home is away.
     */
    private boolean continueMenu(View anchor, JSONObject item) {
        String id = item.optString("id"), cid = item.optString("contentId"), title = item.optString("title");
        JSONObject kept = keptFor(cid);
        long played = item.optLong("playhead"), duration = item.optLong("duration");
        String state = ContinueRow.progress(item);
        if (kept != null) state = dev.daysidestation.dayside.shellkit.KeptIndex.describe(kept) + " · " + state;
        dev.daysidestation.dayside.shellkit.ItemSheet sheet = dev.daysidestation.dayside.shellkit.ItemSheet.of(this, "Home")
                .item(item.optString("art"), dev.daysidestation.dayside.shellkit.CoverFace.glyphKind(
                        dev.daysidestation.dayside.shellkit.CoverFace.isVideo(item.optBoolean("video"), item.optString("kind")),
                        dev.daysidestation.dayside.shellkit.CoverGlyph.Kind.BOOK), title, item.optString("subtitle"), state);
        // The straight resume (the tap is Open: the book's page, armed): a move here when another device has it now.
        sheet.row(dev.daysidestation.dayside.shellkit.R.drawable.dayside_ic_play, "Resume on this phone", () -> {
            if (kept == null && !online()) { toast("Needs a connection: this is not kept on the phone"); return; }
            // Online, the part in its list (ContinueRow.listPlayId); a kept copy away from home plays as it is.
            resumeOnPhone(item, () -> playHere(online() ? ContinueRow.listPlayId(item) : id, title, item.optString("subtitle"), item.optString("art"), true));
        });
        if (kept == null) sheet.row(dev.daysidestation.dayside.shellkit.R.drawable.dayside_ic_download, "Keep on this phone",
                () -> keepHere(id, title));
        else sheet.row(dev.daysidestation.dayside.shellkit.R.drawable.dayside_ic_on_phone, "On this phone", dev.daysidestation.dayside.shellkit.KeptIndex.describe(kept), () -> {
            dev.daysidestation.dayside.shellkit.UiTelemetry.event("Downloads", "keep.screen", new JSONObject());
            openDownloads(null);
        });
        sheet.row(dev.daysidestation.dayside.shellkit.R.drawable.dayside_ic_check, "Mark finished", () -> finishFromContinue(item, true))
                .destructive(dev.daysidestation.dayside.shellkit.R.drawable.dayside_ic_remove_circle, "Remove from Continue", () -> hideFromContinue(item, true))
                .show();
        return true;
    }

    /** Browse's extras for an armed page (BrowseActivity.EXTRA_ARM_*, by name: that class is another capability's). */
    private static Intent armed(Intent i, ContinueRow.Page p) {
        return i.putExtra("arm.id", p.armId).putExtra("arm.content", p.armContent).putExtra("arm.head", p.armHead)
                .putExtra("arm.time", p.armTime).putExtra("arm.textKind", p.armTextKind)
                .putExtra("arm.media", p.media.encode())
                .putExtra("arm.target", p.target).putExtra("arm.targetName", p.targetName);
    }

    /**
     * A Continue card's or row's tap: the item's course or collection page (ContinueRow.page), its play
     * button armed on the resume point and its chip on the device the item was left on. A part with no
     * book of its own is looked up first (its album).
     */
    private void openContinue(ContinueRow.Page p, String from) {
        dev.daysidestation.dayside.shellkit.UiTelemetry.event("Home", from + ".open_page", new JSONObject(java.util.Map.of(
                "kind", p.lookup ? "lookup" : p.kind, "device", !ContinueRow.PHONE.equals(p.target))));
        if (p.lookup) { openBookOf(p.armContent, p.title, p.art, p); return; }
        try {
            startActivity(armed(new Intent().setClassName(this, BROWSE).putExtra("mode", "level").putExtra("parent", p.parent)
                    .putExtra("kind", p.kind).putExtra("title", p.title).putExtra("subtitle", p.subtitle).putExtra("art", p.art), p));
        } catch (RuntimeException absent) { toast("Not available in this build"); }
    }

    /**
     * Resume on this phone (D, a move): when the device has the item now (playing or paused), Now playing opens on
     * it and pulls it here once its session answers (the device paused, this phone at its place); otherwise it is a
     * plain resume here ({@code here}) from where home has it.
     */
    private void resumeOnPhone(JSONObject item, Runnable here) {
        boolean moves = ContinueRow.resumeHereMoves(item);
        dev.daysidestation.dayside.shellkit.UiTelemetry.event("Home", "continue.resume_here", new JSONObject(java.util.Map.of("move", moves)));
        if (!moves) { here.run(); return; }
        if (!online()) { toast("Needs a connection"); return; }
        try {
            startActivity(new Intent().setClassName(this, NOW_PLAYING).putExtra("target", ContinueRow.targetOf(item))
                    .putExtra("targetName", ContinueRow.targetNameOf(item)).putExtra("np.pull", ContinueRow.pullIds(item))
                    .addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP));
        } catch (RuntimeException absent) { toast("Not available in this build"); }
    }

    /** Open: the page of the book a Continue card's part belongs to (its info's album). */
    private void openBookOf(String contentId, String title, String art) { openBookOf(contentId, title, art, null); }

    /** {@code arm}: the tap's armed button (null: Open from the menu, nothing armed). */
    private void openBookOf(String contentId, String title, String art, ContinueRow.Page arm) {
        call("media", request("parents", "id", contentId).toString(), reply -> {
            JSONObject parents = reply.optJSONObject("parents");
            JSONObject album = parents == null ? null : parents.optJSONObject("album");
            if (album == null || album.optString("id").isEmpty()) { toast("Can't find its book now"); return; }
            try {
                Intent open = new Intent().setClassName(this, BROWSE).putExtra("mode", "level").putExtra("parent", album.optString("id"))
                        .putExtra("kind", album.optString("kind", "book")).putExtra("title", album.optString("title", title))
                        .putExtra("art", art == null ? "" : art);
                startActivity(arm == null ? open : armed(open, arm));
            } catch (RuntimeException absent) { toast("Not available in this build"); }
        }, failure -> toast("Can't reach home: " + failure));
    }

    /** The cards drawn and cached without (or, Undo, with again) {@code item}. */
    private void withoutCard(JSONObject item, boolean gone) {
        SharedPreferences cache = history.home(this);
        org.json.JSONArray now = new org.json.JSONArray();
        try {
            org.json.JSONArray all = new org.json.JSONArray(cache.getString("continue", "[]"));
            boolean present = false;
            for (int i = 0; i < all.length(); i++) {
                JSONObject o = all.optJSONObject(i);
                if (o == null) continue;
                if (item.optString("contentId").equals(o.optString("contentId"))) { present = true; if (gone) continue; }
                now.put(o);
            }
            if (!gone && !present) {
                org.json.JSONArray back = new org.json.JSONArray().put(item);
                for (int i = 0; i < now.length(); i++) back.put(now.get(i));
                now = back;
            }
        } catch (Exception unreadable) { return; }
        cache.edit().putString("continue", now.toString()).apply();
        if (continueBox != null) fillContinue(continueBox, now.toString());
    }

    private void snack(String text, Runnable undo) {
        if (pageHost != null) dev.daysidestation.dayside.shellkit.Snack.show(pageHost, t, text, "Undo", undo, dev.daysidestation.dayside.shellkit.NoticeRules.SHOW_MS);
    }

    /** Remove from Continue listening (or Undo): gone here at once, home told now or when it answers. */
    private void hideFromContinue(JSONObject item, boolean hidden) {
        String cid = item.optString("contentId");
        withoutCard(item, hidden);
        dev.daysidestation.dayside.shellkit.UiTelemetry.event("Home", hidden ? "continue.hide" : "continue.unhide", new JSONObject());
        JSONObject body;
        try { body = new JSONObject().put("op", "continue-hide").put("contentId", cid).put("hidden", hidden); }
        catch (Exception impossible) { return; }
        call("media", body.toString(), reply -> { }, failure -> { /* the payload keeps it and sends it later */ });
        if (hidden) snack("Removed from Continue", () -> hideFromContinue(item, false));
    }

    /** Mark finished (or Undo): every part of the book, and the card leaves Continue. */
    private void finishFromContinue(JSONObject item, boolean finished) {
        String cid = item.optString("contentId");
        withoutCard(item, finished);
        dev.daysidestation.dayside.shellkit.UiTelemetry.event("Home", "continue.finished", new JSONObject(java.util.Map.of("undo", !finished)));
        JSONObject body;
        try {
            body = new JSONObject().put("op", "book-finished").put("contentId", cid).put("finished", finished);
            // Undo puts the card's place back (home's "not finished" would start the part over).
            if (!finished) body.put("restoreSeconds", item.optLong("playhead")).put("durationSeconds", item.optLong("duration"))
                    .put("title", item.optString("title")).put("playContentId", item.optString("playContentId", cid));
        }
        catch (Exception impossible) { return; }
        call("media", body.toString(), reply -> {
            // A book kept automatically: its day before removal starts now.
            if (finished) keepJob("finished-check", "");
        }, failure -> {
            toast("Can't mark it finished now: " + failure);
            if (finished) withoutCard(item, false);
        });
        if (finished) snack("Marked finished", () -> finishFromContinue(item, false));
    }

    // ── Continue watching (Phase B2 of the phone video plan) ────────────────────

    /**
     * "Continue watching": the films and episodes this household started and did not finish,
     * newest first, from the payload's continue-watching op (home's carry-on read; Continue
     * listening is another read with other rules and never holds video). Drawn only when it has
     * rows and there is a connection: a video is not kept on the phone, so offline there is
     * nothing to resume and nothing is drawn (never an empty heading, never an error line).
     */
    /** Rows taken out a moment ago, kept out of any refresh until home has surely heard (WatchingRows.Held). */
    private final WatchingRows.Held watchingHeld = new WatchingRows.Held();
    /** Where each taken-out row was, so an Undo or a revert puts it back there. */
    private final java.util.Map<String, Integer> watchingWas = new java.util.HashMap<>();

    private void loadWatching(LinearLayout into) {
        SharedPreferences cache = history.home(this);
        fillWatching(into, cache.getString("watching", ""));
        String body;
        try { body = new JSONObject().put("op", "continue-watching").put("limit", 6).toString(); }
        catch (Exception impossible) { return; }
        call("media", body, reply -> {
            org.json.JSONArray items = reply.optJSONArray("items");
            // A refusal is not "nothing to continue": what is drawn stays.
            if (items == null || into.getParent() == null) return;
            // Offline: nothing to play, nothing drawn, and the last answer is not kept as if it were fresh.
            if (reply.optBoolean("offline", false)) {
                cache.edit().remove("watching").apply();
                fillWatching(into, "");
                return;
            }
            // A refresh that crossed a mark or a remove still in flight must not bring that row back for a moment.
            String now = watchingHeld.filter(items, android.os.SystemClock.elapsedRealtime()).toString();
            cache.edit().putString("watching", now).apply();
            fillWatching(into, now);
        }, failure -> { /* nothing to continue is not an error: the last answer stays */ });
    }

    private void fillWatching(LinearLayout into, String json) {
        videoJson = json == null ? "" : json;
        drawContinue();
    }

    /**
     * Opens Now playing on this phone and starts a film or an episode there as video (the
     * explicit flag), resuming where home says it was left, or from {@code atMs} (0 = Play
     * from the start). The Starting frame has the row's title and cover from the first frame.
     */
    private void playVideoHere(JSONObject item, long atMs) {
        String id = item.optString("id");
        if (!playGuard.admit(id, android.os.SystemClock.elapsedRealtime())) return;
        playGuard.done();
        dev.daysidestation.dayside.shellkit.UiTelemetry.event("Home", "watching.play", new JSONObject(java.util.Map.of(
                "kind", item.optString("kind"), "fromStart", atMs == 0, "upNext", item.optBoolean("upNext"))));
        Intent now = new Intent().setClassName(this, NOW_PLAYING).putExtra("target", "local")
                .addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP)
                .putExtra("starting.id", id).putExtra("starting.title", item.optString("title"))
                .putExtra("starting.subtitle", item.optString("label")).putExtra("starting.art", item.optString("art"))
                .putExtra("starting.play", true).putExtra("starting.long", false).putExtra("starting.video", true);
        if (atMs >= 0) now.putExtra("starting.at", atMs);
        try { startActivity(now); }
        catch (RuntimeException absent) { toast("Not available in this build"); }
    }

    private boolean watchingMenu(JSONObject item) {
        final String cid = item.optString("contentId");
        dev.daysidestation.dayside.shellkit.ItemSheet sheet = dev.daysidestation.dayside.shellkit.ItemSheet.of(this, "Home")
                .item(item.optString("art"), dev.daysidestation.dayside.shellkit.CoverFace.glyphKind(true,
                        dev.daysidestation.dayside.shellkit.CoverGlyph.Kind.BOOK), item.optString("title"), item.optString("subtitle"), "");
        // Long-press keeps the straight resume: left elsewhere it is a move here, else it plays here from its place.
        sheet.row(dev.daysidestation.dayside.shellkit.R.drawable.dayside_ic_play, "Resume on this phone",
                () -> resumeOnPhone(item, () -> playVideoHere(item, WatchingRows.resumeAtMs(item))));
        if (!item.optBoolean("upNext")) sheet.row(dev.daysidestation.dayside.shellkit.R.drawable.dayside_ic_replay, "Play from the start", () -> playVideoHere(item, 0));
        else sheet.row(dev.daysidestation.dayside.shellkit.R.drawable.dayside_ic_play, "Play", () -> playVideoHere(item, -1));
        sheet.row(dev.daysidestation.dayside.shellkit.R.drawable.dayside_ic_cast, "Play on…", () -> {
            try {
                startActivity(new Intent().setClassName(this, BROWSE).putExtra("mode", "level").putExtra("parent", item.optString("id"))
                        .putExtra("kind", item.optString("kind", "movie")).putExtra("title", item.optString("title"))
                        .putExtra("subtitle", item.optString("subtitle")).putExtra("art", item.optString("art")).putExtra("playOn", true));
            } catch (RuntimeException absent) { toast("Not available in this build"); }
        });
        sheet.row(dev.daysidestation.dayside.shellkit.R.drawable.dayside_ic_check, "Mark watched", () -> watchedFromWatching(item))
                .destructive(dev.daysidestation.dayside.shellkit.R.drawable.dayside_ic_remove_circle, "Remove from list", () -> hideFromWatching(item, true))
                .show();
        return true;
    }

    /** The cards drawn and cached without (or, Undo and a revert, with again) {@code item}. */
    private void withoutWatching(JSONObject item, boolean gone) {
        SharedPreferences cache = history.home(this);
        org.json.JSONArray all;
        try { all = new org.json.JSONArray(cache.getString("watching", "[]")); } catch (Exception unreadable) { return; }
        String cid = item.optString("contentId");
        if (gone) {
            watchingWas.put(cid, Math.max(0, WatchingRows.indexOf(all, cid)));
            watchingHeld.hold(cid, android.os.SystemClock.elapsedRealtime());
        } else {
            watchingHeld.release(cid);
        }
        org.json.JSONArray now = gone ? WatchingRows.without(all, cid)
                : WatchingRows.with(all, item, watchingWas.containsKey(cid) ? watchingWas.get(cid) : 0);
        cache.edit().putString("watching", now.toString()).apply();
        if (watchingBox != null) fillWatching(watchingBox, now.toString());
    }

    /** Remove from list (or Undo): gone here at once; home's removed list is told now, or when it answers (the payload keeps it). */
    private void hideFromWatching(JSONObject item, boolean hidden) {
        withoutWatching(item, hidden);
        dev.daysidestation.dayside.shellkit.UiTelemetry.event("Home", hidden ? "watching.hide" : "watching.unhide", new JSONObject());
        JSONObject body;
        try { body = new JSONObject().put("op", "continue-hide").put("contentId", item.optString("contentId")).put("hidden", hidden); }
        catch (Exception impossible) { return; }
        call("media", body.toString(), reply -> { }, failure -> {
            // The payload did not take it: the row comes back rather than being gone on this screen alone.
            if (hidden) { withoutWatching(item, false); toast("Can't remove it now: " + failure); }
            else { withoutWatching(item, true); toast("Can't bring it back now: " + failure); }
        });
        if (hidden) snack("Removed from Continue", () -> hideFromWatching(item, false));
    }

    /** Mark watched: the row leaves at once and comes back with a note if home did not take the mark. */
    private void watchedFromWatching(JSONObject item) {
        withoutWatching(item, true);
        dev.daysidestation.dayside.shellkit.UiTelemetry.event("Home", "watching.watched", new JSONObject());
        JSONObject body;
        try { body = new JSONObject().put("op", "mark-finished").put("ids", new org.json.JSONArray().put(item.optString("contentId"))).put("finished", true); }
        catch (Exception impossible) { return; }
        call("media", body.toString(), reply -> {
            if (reply.optInt("marked", 0) <= 0) { withoutWatching(item, false); toast("Could not mark it watched"); }
        }, failure -> { withoutWatching(item, false); toast("Can't mark it watched now: " + failure); });
    }

    /** "Review 3 older items": the one-time row at the top of Continue (§13). */
    private View reviewRow(int count) {
        LinearLayout row = new LinearLayout(this);
        row.setGravity(Gravity.CENTER_VERTICAL);
        row.setMinimumHeight(dp(56));
        row.setPaddingRelative(0, dp(4), 0, dp(4));
        row.setBackground(t.pressable(null));
        ImageView icon = new ImageView(this);
        icon.setImageResource(dev.daysidestation.dayside.shellkit.R.drawable.dayside_ic_tune);
        icon.setImageTintList(android.content.res.ColorStateList.valueOf(t.inkMuted));
        row.addView(icon, new LinearLayout.LayoutParams(dp(24), dp(24)));
        LinearLayout words = new LinearLayout(this);
        words.setOrientation(LinearLayout.VERTICAL);
        words.setPadding(dp(16), 0, 0, 0);
        words.addView(t.text(this, ContinueRow.reviewLabel(count), Type.BODY, t.ink, true));
        words.addView(label("From before listening time was counted: keep or clear them", Type.LABEL, t.inkMuted));
        row.addView(words, new LinearLayout.LayoutParams(0, -2, 1));
        row.addView(PlaylistPicker.glyph(this, "›", 20, t.inkMuted));
        row.setContentDescription(ContinueRow.reviewLabel(count) + ". Keep or clear each");
        dev.daysidestation.dayside.shellkit.UiTelemetry.tag(row, "continue.review");
        row.setOnClickListener(v -> openReview());
        return row;
    }

    /**
     * The review sheet: each older entry with Keep and Clear, and Clear all. Opening it is the
     * one time the row is offered; undecided entries stay in Continue as they are.
     */
    private void openReview() {
        history.home(this).edit().putBoolean("continueReviewOpened", true).apply();
        dev.daysidestation.dayside.shellkit.UiTelemetry.event("Home", "continue.review_open", new JSONObject());
        dev.daysidestation.dayside.shellkit.BottomSheet sheet = new dev.daysidestation.dayside.shellkit.BottomSheet(this);
        LinearLayout body = sheet.body();
        TextView heading = t.text(this, "Older items in Continue", Type.TITLE, t.ink, true);
        body.addView(heading);
        TextView why = label("These were listed before listening time was counted. Keep the ones you are listening to.", Type.LABEL, t.inkMuted);
        why.setPadding(0, dp(4), 0, dp(8));
        body.addView(why);
        LinearLayout list = new LinearLayout(this);
        list.setOrientation(LinearLayout.VERTICAL);
        body.addView(list);
        list.addView(label("Loading…", Type.LABEL, t.inkMuted));
        sheet.onDismiss(() -> { if (continueBox != null) loadContinue(continueBox); });
        sheet.show();
        call("media", request("continue-review").toString(), reply -> {
            list.removeAllViews();
            org.json.JSONArray items = reply.optJSONArray("items");
            if (items == null || items.length() == 0) { list.addView(label("Nothing to review.", Type.LABEL, t.inkMuted)); return; }
            for (int i = 0; i < items.length(); i++) {
                JSONObject item = items.optJSONObject(i);
                if (item != null) list.addView(reviewItem(item, list));
            }
            TextView all = t.text(this, "Clear all", Type.LABEL, t.danger, true);
            all.setGravity(Gravity.CENTER_VERTICAL);
            all.setMinHeight(dp(48));
            all.setBackground(t.pressable(null));
            all.setOnClickListener(v -> decide(null, "clear", () -> { list.removeAllViews(); list.addView(label("Cleared.", Type.LABEL, t.inkMuted)); }));
            dev.daysidestation.dayside.shellkit.UiTelemetry.tag(all, "continue.review_clear_all");
            body.addView(all);
        }, failure -> { list.removeAllViews(); list.addView(label("Can't reach home: " + failure, Type.LABEL, t.inkMuted)); });
    }

    private View reviewItem(JSONObject item, LinearLayout list) {
        String cid = item.optString("contentId"), title = item.optString("title");
        LinearLayout row = new LinearLayout(this);
        row.setGravity(Gravity.CENTER_VERTICAL);
        row.setMinimumHeight(dp(64));
        ImageView cover = new ImageView(this);
        cover.setScaleType(ImageView.ScaleType.CENTER_CROP);
        dev.daysidestation.dayside.shellkit.CoverGlyph.behind(cover, t, dev.daysidestation.dayside.shellkit.CoverGlyph.Kind.BOOK, dp(44), t.radius(Radius.SMALL));
        row.addView(cover, new LinearLayout.LayoutParams(dp(44), dp(44)));
        loadCover(cover, item.optString("art"));
        LinearLayout words = new LinearLayout(this);
        words.setOrientation(LinearLayout.VERTICAL);
        words.setPadding(dp(12), 0, dp(4), 0);
        TextView name = t.listTitle(this, title);
        name.setMaxLines(1);
        name.setEllipsize(android.text.TextUtils.TruncateAt.END);
        words.addView(name);
        TextView line = label(ContinueRow.line(item), Type.LABEL, t.inkMuted);
        line.setMaxLines(1);
        line.setEllipsize(android.text.TextUtils.TruncateAt.END);
        words.addView(line);
        row.addView(words, new LinearLayout.LayoutParams(0, -2, 1));
        TextView keep = t.text(this, "Keep", Type.LABEL, t.ink, true);
        TextView clear = t.text(this, "Clear", Type.LABEL, t.ink, true);
        for (TextView b : new TextView[] { keep, clear }) {
            b.setGravity(Gravity.CENTER);
            b.setMinHeight(dp(48));
            b.setMinWidth(dp(56));
            b.setBackground(t.pressable(null));
            row.addView(b);
        }
        keep.setContentDescription("Keep " + title + " in Continue");
        clear.setContentDescription("Clear " + title + " from Continue");
        keep.setOnClickListener(v -> decide(cid, "keep", () -> list.removeView(row)));
        clear.setOnClickListener(v -> decide(cid, "clear", () -> { list.removeView(row); withoutCard(item, true); }));
        return row;
    }

    /** One decision (or Clear all, contentId null) sent home; {@code done} runs when home took it. */
    private void decide(String contentId, String decision, Runnable done) {
        JSONObject body;
        try {
            body = new JSONObject().put("op", "continue-decide").put("decision", decision);
            if (contentId == null) body.put("all", true); else body.put("contentId", contentId);
            dev.daysidestation.dayside.shellkit.UiTelemetry.event("Home", "continue.review_decide",
                    new JSONObject().put("decision", decision).put("all", contentId == null));
        } catch (Exception impossible) { return; }
        call("media", body.toString(), reply -> done.run(), failure -> toast("Can't reach home: " + failure));
    }

    /** "2 h 31 min left", "18 min left", "<1 min left". */
    static String timeLeft(long seconds) {
        // One rule for "left" on every phone surface: the whole book from its place, at 1×.
        return dev.daysidestation.dayside.shellkit.TimeLeft.words(seconds);
    }

    /** The playlists already chosen, as cover tiles (three across a phone, more on a tablet); a tap plays one here. */
    private void playlistTiles(java.util.List<DrivingRadioSettings.Staple> playlists, String now) {
        AdaptiveGrid covers = gridFor(GRID_COVERS);
        for (DrivingRadioSettings.Staple p : playlists) {
            boolean pick = p.id.equals(now);
            LinearLayout tile = new LinearLayout(this);
            tile.setOrientation(LinearLayout.VERTICAL);
            // Just the cover and the name under it (design sweep D4): no box around the box.
            tile.setPadding(0, 0, 0, dp(Space.S));
            tile.setBackground(t.pressable(t.round(0x00000000, Radius.SMALL)));
            AspectCover cover = new AspectCover(this);
            cover.setScaleType(ImageView.ScaleType.CENTER_CROP);
            dev.daysidestation.dayside.shellkit.CoverGlyph.behind(cover, t, dev.daysidestation.dayside.shellkit.CoverGlyph.Kind.PLAYLIST, dp(108), t.radius(Radius.SMALL));
            tile.addView(cover, new LinearLayout.LayoutParams(-1, -2));
            loadCover(cover, p.art);
            // Today's pick says so first: "Play now", the playlist under it.
            TextView name = t.text(this, pick ? "Play now" : p.title, Type.LABEL, pick ? t.primary : t.ink, true);
            name.setMaxLines(pick ? 1 : 2);
            name.setEllipsize(android.text.TextUtils.TruncateAt.END);
            name.setPadding(0, dp(6), 0, 0);
            tile.addView(name);
            if (pick) {
                TextView which = t.text(this, p.title, Type.CAPTION, t.inkMuted, false);
                which.setMaxLines(1);
                which.setEllipsize(android.text.TextUtils.TruncateAt.END);
                tile.addView(which);
            }
            tile.setContentDescription(pick ? "Play now: " + p.title : "Play " + p.title);
            dev.daysidestation.dayside.shellkit.UiTelemetry.tag(tile, "play.playlist");
            String id = p.id;
            tile.setOnClickListener(v -> playHere("c:" + id, p.title, "", p.art, false));
            tile.setOnLongClickListener(v -> keepMenu(tile, "c:" + id, id, "playlist", p.title, p.art));
            dev.daysidestation.dayside.shellkit.MoreOptions.attach(tile, p.title, () -> keepMenu(tile, "c:" + id, id, "playlist", p.title, p.art));
            covers.addItem(tile);
        }
        grid = null;
    }

    /** A cover seen before (here or on another screen) draws in this frame; others load off the main thread. */
    private void loadCover(ImageView into, String url) {
        if (url == null) url = "";
        if (url.equals(into.getTag())) return;
        into.setTag(url);
        into.setImageDrawable(null);
        if (url.isEmpty()) return;
        android.graphics.Bitmap hit = dev.daysidestation.dayside.shellkit.PlaylistArtwork.cached(url, 360);
        if (hit != null) { into.setImageBitmap(hit); return; }
        final String wanted = url;
        artworkWorker.execute(() -> {
            android.graphics.Bitmap b = dev.daysidestation.dayside.shellkit.PlaylistArtwork.load(wanted, 360);
            if (b != null) runOnUiThread(() -> { if (!isDestroyed() && wanted.equals(into.getTag())) into.setImageBitmap(b); });
        });
    }

    /** A square cover as wide as its tile. */
    private static final class AspectCover extends ImageView {
        AspectCover(android.content.Context c) { super(c); }
        @Override protected void onMeasure(int w, int h) { super.onMeasure(w, w); }
    }

    /** The Devices tab's strip and panes; null on any other tab. */
    private dev.daysidestation.dayside.shellkit.SwipeTabs devicesTabs;
    /**
     * Playing first (owner, 2026-12-16: the badge says two are playing; a tap on Devices shows which, what
     * each plays, and a tap controls it), then every screen, every speaker, and Other.
     */
    private static final String[] DEVICE_PANES = { "Playing", "Screens", "Speakers", "Other" };
    private static final int PANE_PLAYING = 0, PANE_SCREENS = 1;
    private static final int PANE_SPEAKERS = 2;
    private static final int PANE_OTHER = 3;
    /** The Playing pane's column and its tiles by player id (filled from playingIds and the kept list). */
    private LinearLayout playingBox;
    private final java.util.Map<String, PlayerCard> playingTiles = new java.util.HashMap<>();
    /** Visible rows include activity-only devices. The badge still counts legacy playback alone. */
    private java.util.List<String> playingIds = new java.util.ArrayList<>();
    private Intent devicesRemote;

    /**
     * Devices: three panes under a fixed strip (SwipeTabs), each scrolling on its own. Screens and Speakers
     * (the household's players, live), and Other, always last (the household's own hardware and services:
     * relays, the hub, the server, with their state). This device (its connections, battery and
     * permissions) is the header's button, not a pane. The pane shown is remembered (prefs dayside.home
     * devicesPaneOf3); a first open lands on Screens.
     */
    private View devicesPage() {
        dev.daysidestation.dayside.shellkit.SwipeTabs tabs = new dev.daysidestation.dayside.shellkit.SwipeTabs(this, t);
        tabs.setBackgroundColor(t.background);
        devicesTabs = tabs;
        Intent remote = new Intent().setClassName(this, NOW_PLAYING);
        boolean players = getPackageManager().resolveActivity(remote, 0) != null;
        devicesRemote = players ? remote : null;
        tabs.add(DEVICE_PANES[PANE_PLAYING], pane(() -> {
            playingBox = new LinearLayout(this);
            playingBox.setOrientation(LinearLayout.VERTICAL);
            playingBox.setClipChildren(false);
            column.addView(playingBox);
            fillPlaying();
        }));
        LinearLayout[] boxes = new LinearLayout[2];
        for (int i = 0; i < 2; i++) {
            final int k = i;
            tabs.add(DEVICE_PANES[PANE_SCREENS + i], pane(() -> {
                // Speakers opens with the phones playing to home (the hub is their speaker); none, nothing.
                if (PANE_SCREENS + k == PANE_SPEAKERS) addIntake(players ? remote : null);
                boxes[k] = new LinearLayout(this);
                boxes[k].setOrientation(LinearLayout.VERTICAL);
                boxes[k].setClipChildren(false);
                column.addView(boxes[k]);
                if (!players) column.addView(label("This build has no player.", Type.LABEL, t.inkMuted));
            }));
        }
        tabs.add(DEVICE_PANES[PANE_OTHER], pane(this::addOther));
        devicesView = tabs;
        if (players) loadRemotes(boxes[0], boxes[1], remote);
        android.content.SharedPreferences prefs = getSharedPreferences("dayside.home", MODE_PRIVATE);
        // Something playing: Devices opens on it. Else the pane last chosen (Screens the first time).
        int remembered = Math.max(PANE_SCREENS, Math.min(PANE_OTHER, prefs.getInt("devicesPaneOf4", PANE_SCREENS)));
        tabs.select(playingIds.isEmpty() ? remembered : PANE_PLAYING, false);
        tabs.listener(index -> {
            if (index != PANE_PLAYING) prefs.edit().putInt("devicesPaneOf4", index).apply();
            try { UiTelemetry.event(this, "home", "devices.pane", new JSONObject().put("pane", DEVICE_PANES[index])); }
            catch (org.json.JSONException ignored) { }
            if (index == PANE_OTHER) refreshOther();
            if (index == PANE_SPEAKERS) refreshIntake();
        });
        return tabs;
    }

    /** A pane of the Devices tab: a scrolling column like a tab's page; {@code fill} adds to {@link #column}. */
    private ScrollView pane(Runnable fill) {
        ScrollView scroll = new ScrollView(this);
        scroll.setFillViewport(true);
        scroll.setBackgroundColor(t.background);
        LinearLayout col = new LinearLayout(this);
        col.setOrientation(LinearLayout.VERTICAL);
        int margin = dp(wc.marginDp());
        col.setPadding(margin, dp(Space.M), margin, dp(Space.XL));
        col.setClipToPadding(false);
        MaxWidthFrame bounded = new MaxWidthFrame(this, WindowClass.PAGE_MAX_DP + 2 * wc.marginDp());
        bounded.addView(col, new android.widget.FrameLayout.LayoutParams(-1, -2));
        android.widget.FrameLayout centre = new android.widget.FrameLayout(this);
        centre.addView(bounded, new android.widget.FrameLayout.LayoutParams(-1, -2, Gravity.CENTER_HORIZONTAL));
        scroll.addView(centre);
        LinearLayout kept = column;
        column = col;
        grid = null;
        fill.run();
        column = kept;
        grid = null;
        return scroll;
    }

    /** Other: the household's own hardware and services, with their state (GET /api/v1/fleet/status). */
    private LinearLayout otherBox;
    private String otherLast = "";

    private void addOther() {
        Intent cards = new Intent().setClassName(this, "dev.daysidestation.dayside.cap.nfctap.shell.CardRegistrationActivity");
        if (android.os.Build.VERSION.SDK_INT >= 30 && getPackageManager().resolveActivity(cards, 0) != null) {
            column.addView(new ListItem(this, t).headline("OTP cards")
                    .supporting("Scan a card or manage its shortcut", 1)
                    .leadingIcon(dev.daysidestation.dayside.shellkit.R.drawable.dayside_ic_nfc)
                    .trailingText("›").onClick(() -> startActivity(cards)));
        }
        otherBox = new LinearLayout(this);
        otherBox.setOrientation(LinearLayout.VERTICAL);
        column.addView(otherBox, new LinearLayout.LayoutParams(-1, -2));
        String kept = getSharedPreferences("dayside.home", MODE_PRIVATE).getString("fleet", "");
        if (kept.isEmpty()) otherBox.addView(label("Asking home…", Type.LABEL, t.inkMuted));
        else fillOther(kept, false);
        refreshOther();
    }

    private void refreshOther() {
        if (otherBox == null) return;
        LinearLayout box = otherBox;
        call("media", "{\"op\":\"fleet\"}", reply -> {
            if (box != otherBox) return;
            String now = reply.toString();
            getSharedPreferences("dayside.home", MODE_PRIVATE).edit().putString("fleet", now).apply();
            fillOther(now, false);
        }, failure -> { if (box == otherBox) fillOther(otherLast, true); });
    }

    private void fillOther(String json, boolean stale) {
        if (otherBox == null) return;
        JSONObject reply;
        try { reply = json == null || json.isEmpty() ? new JSONObject() : new JSONObject(json); }
        catch (Exception unreadable) { reply = new JSONObject(); }
        otherLast = json == null ? "" : json;
        otherBox.removeAllViews();
        org.json.JSONArray members = reply.optJSONArray("members");
        if (members == null || members.length() == 0) {
            otherBox.addView(label(stale ? "Couldn't reach home." : "Nothing to show.", Type.LABEL, t.inkMuted));
            return;
        }
        if (stale) otherBox.addView(label("Couldn't reach home · showing the last answer", Type.LABEL, t.inkMuted));
        // Two columns, the same tiles as Screens and Speakers.
        AdaptiveGrid tiles = new AdaptiveGrid(this, 148, 4).gutter(Space.S).rowGap(Space.S);
        long now = System.currentTimeMillis();
        for (int i = 0; i < members.length(); i++) {
            JSONObject m = members.optJSONObject(i);
            if (m != null) tiles.addItem(fleetTile(m, now));
        }
        otherBox.addView(tiles, new LinearLayout.LayoutParams(-1, -2));
        String since = reply.optString("watchingSince", "");
        if (!since.isEmpty()) {
            TextView note = label("Last heard is kept since the Dayside app started " + FleetWords.ago(since, now) + ".", Type.LABEL, t.inkMuted);
            note.setPadding(dp(Space.XS), dp(Space.S), 0, 0);
            otherBox.addView(note);
        }
    }

    /**
     * One member as a tile like a speaker's: its kind's icon with a dot on the corner in its
     * state's color (green online, red offline, grey not heard), its name, and one short line
     * (FleetWords.tileLine). A tap opens its page.
     */
    private View fleetTile(JSONObject m, long now) {
        String state = m.optString("state");
        String name = m.optString("name"), id = m.optString("id");
        // The device tile (shell-kit DeviceTile): its kind's icon, its health as a dot, and its line.
        dev.daysidestation.dayside.shellkit.DeviceTile tile = new dev.daysidestation.dayside.shellkit.DeviceTile(this, t,
                dev.daysidestation.dayside.shellkit.DeviceTile.Size.CARD, FleetWords.icon(m.optString("kind")));
        tile.setDot("online".equals(state) ? t.primary : "offline".equals(state) ? t.danger : t.outline);
        tile.bind(dev.daysidestation.dayside.shellkit.DeviceTileModel.status(name, FleetWords.tileLine(m, now)));
        if ("offline".equals(state)) tile.setLineColor(t.danger);
        tile.setContentDescription(name + ", " + FleetWords.line(m, now) + ". Details");
        tile.setOnClickListener(v -> openFleetMember(id, name));
        UiTelemetry.tag(tile, "devices.fleet-row");
        return tile;
    }

    /**
     * Phones playing to home: a phone streaming over Bluetooth to the playback hub (the payload's
     * {@code intake} op, GET /api/v1/intake). Tiles at the top of Speakers, only while home lists one;
     * none adds nothing. Drawn at once from the last answer (prefs dayside.home {@code intake}), asked
     * when Speakers opens and every 20 s while it is shown.
     */
    private LinearLayout intakeBox;
    /** Now playing, for Move to…; null in a build without a player. */
    private Intent intakeRemote;

    private void addIntake(Intent remote) {
        intakeRemote = remote;
        intakeBox = new LinearLayout(this);
        intakeBox.setOrientation(LinearLayout.VERTICAL);
        intakeBox.setVisibility(View.GONE);
        column.addView(intakeBox, new LinearLayout.LayoutParams(-1, -2));
        fillIntake(getSharedPreferences("dayside.home", MODE_PRIVATE).getString("intake", ""));
        refreshIntake();
    }

    private void refreshIntake() {
        if (intakeBox == null) return;
        LinearLayout box = intakeBox;
        call("media", "{\"op\":\"intake\"}", reply -> {
            if (box != intakeBox) return;
            String now = reply.toString();
            getSharedPreferences("dayside.home", MODE_PRIVATE).edit().putString("intake", now).apply();
            fillIntake(now);
        }, failure -> { /* the tiles keep their last answer */ });
    }

    private void fillIntake(String json) {
        if (intakeBox == null) return;
        java.util.List<JSONObject> sessions = IntakeWords.sessions(json);
        intakeBox.removeAllViews();
        intakeBox.setVisibility(sessions.isEmpty() ? View.GONE : View.VISIBLE);
        if (sessions.isEmpty()) return;
        String screens = getSharedPreferences("dayside.home", MODE_PRIVATE).getString("screens", "");
        AdaptiveGrid tiles = new AdaptiveGrid(this, 148, 4).gutter(Space.S).rowGap(Space.S);
        for (JSONObject s : sessions) tiles.addItem(intakeTile(s, IntakeWords.screenName(s.optString("screen"), screens)));
        intakeBox.addView(tiles, new LinearLayout.LayoutParams(-1, -2));
        View gap = new View(this);
        intakeBox.addView(gap, new LinearLayout.LayoutParams(-1, dp(Space.S)));
    }

    /** One phone as a speaker's tile: the phone's picture, its name, and what it plays and where (IntakeWords.line). */
    private View intakeTile(JSONObject s, String screenName) {
        String name = s.optString("name", s.optString("id"));
        String line = IntakeWords.line(s, screenName);
        boolean live = IntakeWords.playing(s);
        dev.daysidestation.dayside.shellkit.DeviceTile tile = new dev.daysidestation.dayside.shellkit.DeviceTile(this, t,
                dev.daysidestation.dayside.shellkit.DeviceTile.Size.CARD, dev.daysidestation.dayside.shellkit.DeviceTile.icon("phone", name));
        tile.bind(dev.daysidestation.dayside.shellkit.DeviceTileModel.status(name, line));
        if (live) tile.setLineColor(t.primary);
        tile.setContentDescription(name + ", " + line);
        tile.setOnClickListener(v -> intakeSheet(s, name, line, screenName));
        UiTelemetry.tag(tile, "devices.intake");
        return tile;
    }

    /** A phone playing to home: Play or Pause, Move to… a screen (Now playing's picker), Stop. */
    private void intakeSheet(JSONObject s, String name, String line, String screenName) {
        String id = s.optString("id"), screen = s.optString("screen");
        boolean playing = IntakeWords.playing(s);
        dev.daysidestation.dayside.shellkit.ItemSheet sheet = dev.daysidestation.dayside.shellkit.ItemSheet.of(this, "Home")
                .heading(name, line)
                .row(playing ? dev.daysidestation.dayside.shellkit.R.drawable.dayside_mini_pause : dev.daysidestation.dayside.shellkit.R.drawable.dayside_ic_play,
                        playing ? "Pause" : "Play", null, () -> intakeCommand(id, playing ? "pause" : "play"));
        if (intakeRemote != null) {
            sheet.row(dev.daysidestation.dayside.shellkit.R.drawable.dayside_ic_cast, "Move to\u2026",
                    screenName.isEmpty() ? "Show it on a screen" : "Show it on another screen", () -> {
                        UiTelemetry.note("Home", "intake.move-to", "source", id);
                        Intent open = new Intent(intakeRemote)
                                .putExtra(dev.daysidestation.dayside.shellkit.MiniPlayer.EXTRA_INTAKE_MOVE, id)
                                .putExtra(dev.daysidestation.dayside.shellkit.MiniPlayer.EXTRA_INTAKE_NAME, name)
                                .addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
                        // Over the screen it shows on, when there is one: the picker checks it.
                        if (!screen.isEmpty()) open.putExtra("target", screen).putExtra("targetName", screenName);
                        startActivity(open);
                    });
        }
        sheet.row(dev.daysidestation.dayside.shellkit.R.drawable.dayside_ic_stop, "Stop",
                screenName.isEmpty() ? "Pauses the phone" : "Pauses the phone and clears " + screenName, () -> intakeStop(id))
                .show();
    }

    private void intakeCommand(String id, String command) {
        UiTelemetry.note("Home", "intake.command", "source", id, "command", command);
        call("media", request("intake-command", "source", id, "command", command).toString(), reply -> {
            String why = IntakeWords.refusal(reply, command);
            if (why != null) toast(why);
            timer.postDelayed(this::refreshIntake, 1500);
        }, failure -> toast("Couldn't reach home"));
    }

    private void intakeStop(String id) {
        UiTelemetry.note("Home", "intake.stop", "source", id);
        call("media", request("intake-stop", "source", id).toString(), reply -> {
            String why = IntakeWords.refusal(reply, "stop");
            if (why != null) toast(why);
            timer.postDelayed(this::refreshIntake, 1500);
        }, failure -> toast("Couldn't reach home"));
    }

    private static final String PRIVACY = "dev.daysidestation.dayside.cap.notifications.shell.PrivacyActivity";
    private static final String NFC_MANAGER = "dev.daysidestation.dayside.cap.nfctap.shell.TagManagerActivity";

    private static final int FLEET_MEMBER = 0x0F1E;

    /** A member's page; the hub's page can ask to come back on Speakers. */
    private void openFleetMember(String id, String name) {
        startActivityForResult(new Intent(this, FleetMemberActivity.class)
                .putExtra(FleetMemberActivity.EXTRA_ID, id).putExtra(FleetMemberActivity.EXTRA_NAME, name), FLEET_MEMBER);
    }

    @Override protected void onActivityResult(int request, int result, Intent data) {
        super.onActivityResult(request, result, data);
        if (request == FLEET_MEMBER && result == RESULT_OK && data != null
                && "speakers".equals(data.getStringExtra(FleetMemberActivity.EXTRA_OPEN)) && devicesTabs != null) {
            devicesTabs.select(PANE_SPEAKERS, true);
        }
    }


    private void loadRemotes(LinearLayout screensBox, LinearLayout speakersBox, Intent remote) {
        android.content.SharedPreferences cache = getSharedPreferences("dayside.home", MODE_PRIVATE);
        String last = cache.getString("screens", "");
        // Never a bare pane (audit): with nothing kept yet it says it is looking.
        if (last.isEmpty()) {
            for (LinearLayout box : new LinearLayout[] { screensBox, speakersBox }) {
                box.removeAllViews();
                box.addView(label("Looking for players…", Type.LABEL, t.inkMuted));
            }
        } else {
            fillRemotes(screensBox, speakersBox, remote, last);
        }
        // Only the player needs mix advertisements. Keep the roster independent of fleet size.
        call("media", "{\"op\":\"screens\",\"includeMix\":false}", reply -> {
            org.json.JSONArray items = reply.optJSONArray("items");
            String now = items == null ? "[]" : items.toString();
            if (screensBox.getParent() == null) return;
            if (now.equals(last) && !last.isEmpty()) return;
            cache.edit().putString("screens", now).apply();
            fillRemotes(screensBox, speakersBox, remote, now);
        }, failure -> {
            if (screensBox.getParent() == null) return;
            for (LinearLayout box : new LinearLayout[] { screensBox, speakersBox }) {
                if (last.isEmpty()) {
                    box.removeAllViews();
                    box.addView(label("Players are listed when home can be reached.", Type.LABEL, t.inkMuted));
                } else {
                    // The last list stays, and says it is the last one.
                    box.addView(label("Couldn't reach home · showing the last list", Type.LABEL, t.inkMuted), 0);
                }
            }
        });
    }

    /** The screen list's wake path for a player: null when home did not say. */
    private static Boolean wakeableOf(JSONObject sc) { return sc.has("wakeable") ? sc.optBoolean("wakeable") : null; }

    /** A player's state from its last answer (UNKNOWN before one). */
    private DeviceState stateOf(String id, Boolean wakeable) {
        JSONObject reply = liveStates.get(id);
        return reply == null ? DeviceState.UNKNOWN : DeviceState.of(reply.optInt("status", 0), reply.optJSONObject("snapshot"), wakeable);
    }

    /** The Devices tab's view while it is shown: the live poll asks only then. */
    private View devicesView;
    /** The last state line per player id, so a redraw keeps it until the next answer. */
    private final java.util.Map<String, JSONObject> liveStates = new java.util.HashMap<>();
    /** The tiles on screen by player id, filled in place as each answer arrives. */
    private final java.util.Map<String, PlayerCard> deviceTiles = new java.util.HashMap<>();
    private static final long LIVE_POLL_MS = 20_000;

    private static final long PLAYING_POLL_MS = 30_000;
    private JSONObject activityLabels = new JSONObject();
    private int activityRead;
    private android.app.AlertDialog activityDialog;
    private String expandedDevice;
    private java.util.List<String> legacyPlaying = new java.util.ArrayList<>();

    private void showActivities(JSONObject labels, java.util.List<String> ids) {
        boolean hadLabels = activityLabels.length() > 0;
        activityLabels = labels == null ? new JSONObject() : labels;
        if (activityDialog != null && !activityLabels.has(expandedDevice)) activityDialog.dismiss();
        legacyPlaying = ids;
        java.util.List<String> visible = new java.util.ArrayList<>(ids);
        java.util.Iterator<String> keys = activityLabels.keys();
        while (keys.hasNext()) {
            String id = keys.next();
            if (!visible.contains(id)) visible.add(id);
        }
        if (!visible.equals(playingIds) || hadLabels != (activityLabels.length() > 0)) {
            playingIds = visible;
            fillPlaying();
        }
        for (PlayerCard card : deviceTiles.values()) card.refresh();
        for (PlayerCard card : playingTiles.values()) card.refresh();
    }

    private void expandActivities(PlayerCard card) {
        if (activityDialog != null) activityDialog.dismiss();
        android.app.AlertDialog dialog = new android.app.AlertDialog.Builder(this)
                .setTitle(card.name).setMessage(activityLabels.optString(card.id))
                .setPositiveButton("Done",null).create();
        activityDialog = dialog;
        expandedDevice = card.id;
        Runnable expire = () -> {
            if (dialog.isShowing()) dialog.setMessage(activityLabels.optString(card.id));
        };
        Runnable update = new Runnable() {
            @Override public void run() {
                if (!dialog.isShowing()) return;
                call("media",request("activity-detail","device",card.id).toString(), reply -> {
                    if (!dialog.isShowing()) return;
                    String lines = reply.optString("lines","");
                    if (lines.isEmpty()) { dialog.dismiss(); return; }
                    timer.removeCallbacks(expire);
                    long remaining = reply.optLong("expiresAt",Long.MAX_VALUE) - System.currentTimeMillis();
                    if (remaining <= 0) expire.run();
                    else {
                        dialog.setMessage(lines);
                        timer.postDelayed(expire,Math.min(15000,remaining));
                    }
                    timer.postDelayed(this,5000);
                }, failure -> dialog.dismiss());
            }
        };
        dialog.setOnDismissListener(d -> {
            timer.removeCallbacks(update);
            timer.removeCallbacks(expire);
            if (activityDialog == dialog) activityDialog = null;
        });
        dialog.show();
        update.run();
    }
    /** The Devices tab's count of players playing (PlayingCount), drawn on its icon. */
    private int playingCount;

    /** Asks home which players are playing, while home is in front, every 30 s: the Devices badge. */
    private final Runnable playingPoll = new Runnable() {
        @Override public void run() {
            timer.removeCallbacks(this);
            if (nav != null && !launcherPicker) {
                int read = ++activityRead;
                call("media", "{\"op\":\"playing\"}", reply -> {
                    if (read != activityRead) return;
                    String listed = getSharedPreferences("dayside.home", MODE_PRIVATE).getString("screens", "");
                    java.util.List<String> ids = PlayingCount.ids(reply.optJSONArray("devices"), listed);
                    playingCount = ids.size();
                    if (nav != null) nav.badge(HomeSections.DEVICES, playingCount, "playing");
                    showActivities(reply.optJSONObject("activities"),ids);
                }, failure -> {
                    if (read == activityRead) showActivities(null,legacyPlaying);
                });
            }
            timer.postDelayed(this, devicesView != null && devicesView.isShown() ? 5000 : PLAYING_POLL_MS);
        }
    };

    /** Asks every player what it is doing (and Other its state), while Devices is shown, every 20 s. */
    private final Runnable livePoll = new Runnable() {
        @Override public void run() {
            timer.removeCallbacks(this);
            if (devicesView != null && devicesView.isShown()) {
                java.util.Set<String> asked = new java.util.LinkedHashSet<>(deviceTiles.keySet());
                asked.addAll(playingTiles.keySet());
                for (String id : asked) askLive(id);
                if (devicesTabs != null && devicesTabs.current() == PANE_OTHER) refreshOther();
                if (devicesTabs != null && devicesTabs.current() == PANE_SPEAKERS) refreshIntake();
            }
            timer.postDelayed(this, LIVE_POLL_MS);
        }
    };

    private void askLive(String id) {
        String body;
        try { body = new JSONObject().put("op", "screen-session").put("device", id).toString(); }
        catch (Exception impossible) { return; }
        call("media", body, reply -> {
            liveStates.put(id, reply);
            PlayerCard tile = deviceTiles.get(id);
            if (tile != null) tile.show(reply);
            PlayerCard playingTile = playingTiles.get(id);
            if (playingTile != null) playingTile.show(reply);
        }, failure -> { /* the tile keeps its last line */ });
    }

    private void fillRemotes(LinearLayout screensBox, LinearLayout speakersBox, Intent remote, String json) {
        org.json.JSONArray items;
        try { items = json == null || json.isEmpty() ? new org.json.JSONArray() : new org.json.JSONArray(json); }
        catch (Exception unreadable) { return; }
        java.util.List<JSONObject> screens = new java.util.ArrayList<>(), speakers = new java.util.ArrayList<>();
        for (int i = 0; i < items.length(); i++) {
            JSONObject sc = items.optJSONObject(i);
            if (sc == null || sc.optString("id").isEmpty()) continue;
            ("speaker".equals(sc.optString("type")) ? speakers : screens).add(sc);
        }
        deviceTiles.clear();
        drawPlayers(screensBox, screens, remote, "No screens", deviceTiles);
        drawPlayers(speakersBox, speakers, remote, "No speakers", deviceTiles);
        fillPlaying();
        for (String id : deviceTiles.keySet()) if (!liveStates.containsKey(id)) askLive(id);
        timer.removeCallbacks(livePoll);
        timer.postDelayed(livePoll, LIVE_POLL_MS);
    }

    /**
     * The Playing pane: the players playing now (playingIds) as the Screens and Speakers tiles draw them, what
     * each plays on its tile and a tap to control it; "Nothing is playing" when none.
     */
    private void fillPlaying() {
        if (playingBox == null) return;
        playingTiles.clear();
        playingBox.removeAllViews();
        if (devicesRemote == null) return;
        java.util.Map<String, JSONObject> byId = new java.util.HashMap<>();
        try {
            org.json.JSONArray items = new org.json.JSONArray(getSharedPreferences("dayside.home", MODE_PRIVATE).getString("screens", "[]"));
            for (int i = 0; i < items.length(); i++) {
                JSONObject sc = items.optJSONObject(i);
                if (sc != null && !sc.optString("id").isEmpty()) byId.put(sc.optString("id"), sc);
            }
        } catch (Exception unreadable) { /* drawn by id alone */ }
        java.util.List<JSONObject> now = new java.util.ArrayList<>();
        for (String id : playingIds) {
            JSONObject sc = byId.get(id);
            if (sc == null) { try { sc = new JSONObject().put("id", id).put("name", id); } catch (org.json.JSONException e) { continue; } }
            now.add(sc);
        }
        drawPlayers(playingBox, now, devicesRemote, "Nothing is playing on a screen or speaker.", playingTiles);
        if (activityLabels.length() > 0) playingBox.addView(label("Touch and hold a device for activity details.",Type.LABEL,t.inkMuted));
        for (String id : playingTiles.keySet()) askLive(id);
    }

    private void drawPlayers(LinearLayout into, java.util.List<JSONObject> players, Intent remote, String none,
                             java.util.Map<String, PlayerCard> tilesById) {
        into.removeAllViews();
        if (players.isEmpty()) { into.addView(label(none, Type.LABEL, t.inkMuted)); return; }
        AdaptiveGrid tiles = new AdaptiveGrid(this, 148, 4).gutter(Space.S).rowGap(Space.S);
        // Off players last (DeviceState.rank), from the last answers: the order holds between polls.
        players = new java.util.ArrayList<>(players);
        players.sort(java.util.Comparator.comparingInt(sc -> stateOf(sc.optString("id"), wakeableOf(sc)).rank()));
        for (JSONObject sc : players) {
            String id = sc.optString("id"), name = sc.optString("name", id);
            PlayerCard tile = new PlayerCard(id, name, sc.optString("type"), remote, wakeableOf(sc));
            tilesById.put(id, tile);
            tile.refresh();
            tiles.addItem(tile.root);
        }
        into.addView(tiles, new LinearLayout.LayoutParams(-1, -2));
    }

    /**
     * One player as a short tile: its picture (the cover of what it plays, else the kind of device:
     * TV, PC, tablet, speaker, headset) with what the phone does with it as a small badge on the
     * corner (the D-pad for a screen, volume for a speaker), its name, and what it is doing now
     * ("Flows", "Flows · paused", "Ready", "Off": DeviceState). An off player is dimmed and
     * listed last. A tap opens what its state calls for ({@link #tapped}).
     */
    private final class PlayerCard {
        final dev.daysidestation.dayside.shellkit.DeviceTile root;
        final String name;
        final boolean speaker;
        final String id;
        final Boolean wakeable;
        final Intent remote;
        DeviceState now = DeviceState.UNKNOWN;
        final DeviceState.Card card;

        PlayerCard(String id, String name, String type, Intent remote, Boolean wakeable) {
            this.name = name;
            this.id = id;
            this.wakeable = wakeable;
            card = new DeviceState.Card(name,wakeable);
            this.remote = remote;
            speaker = "speaker".equals(type);
            // The device tile (shell-kit DeviceTile, phone 375): the same pattern as Move to… and Show what's playing on.
            dev.daysidestation.dayside.shellkit.DeviceTile tile = new dev.daysidestation.dayside.shellkit.DeviceTile(PhoneHomeActivity.this, t,
                    dev.daysidestation.dayside.shellkit.DeviceTile.Size.CARD, dev.daysidestation.dayside.shellkit.DeviceTile.icon(type, name));
            tile.setBadge(speaker ? dev.daysidestation.dayside.shellkit.R.drawable.dayside_ic_volume : dev.daysidestation.dayside.shellkit.R.drawable.dayside_ic_gamepad);
            tile.bind(dev.daysidestation.dayside.shellkit.DeviceTileModel.idle(name));
            dev.daysidestation.dayside.shellkit.UiTelemetry.tag(tile, speaker ? "connect.speaker" : "connect.remote");
            tile.setOnClickListener(v -> tapped());
            tile.setOnLongClickListener(v -> {
                if (!activityLabels.has(id)) return false;
                expandActivities(this);
                return true;
            });
            root = tile;
        }

        /**
         * What a tap opens follows the state: playing or paused, Now playing with the pad folded; ready, the
         * D-pad first; asleep, a choice of Play something or Turn on (both wake it); off, why the phone cannot
         * turn it on and where else to play; not answering, a wake attempt, then the pad.
         */
        void tapped() {
            switch (now) {
                case PLAYING: case PAUSED: open(false); return;
                case READY: open(!speaker); return;
                case ASLEEP: {
                    dev.daysidestation.dayside.shellkit.ItemSheet.of(PhoneHomeActivity.this, "Home")
                            .heading(name, "Asleep. Home can turn it on.")
                            .row(dev.daysidestation.dayside.shellkit.R.drawable.dayside_ic_play, "Play something", "Turns it on, then pick what to play",
                                    () -> { choice("play-something"); wake(); open(false); })
                            .row(dev.daysidestation.dayside.shellkit.R.drawable.dayside_ic_power, "Turn on", speaker ? null : "Then the D-pad, from its menu",
                                    () -> { choice("turn-on"); wake(); open(!speaker); })
                            .show();
                    return;
                }
                case OFF: {
                    dev.daysidestation.dayside.shellkit.ItemSheet.of(PhoneHomeActivity.this, "Home")
                            .heading(name, "Off. Home can't turn it on: it has to be switched on where it is.")
                            .row(dev.daysidestation.dayside.shellkit.R.drawable.dayside_ic_cast, "Play on another device", null, () -> { choice("another-device"); openPicker(); })
                            .row(dev.daysidestation.dayside.shellkit.R.drawable.dayside_ic_expand, "Open anyway", null, () -> { choice("open-anyway"); open(!speaker); })
                            .show();
                    return;
                }
                default:
                    wake();
                    open(!speaker);
            }
        }

        private void choice(String which) {
            dev.daysidestation.dayside.shellkit.UiTelemetry.note("Home", "device.choice", "device", id, "state", now.name().toLowerCase(java.util.Locale.ROOT), "choice", which);
        }

        /** Now playing on this player with its target picker open (Play on…). */
        private void openPicker() {
            startActivity(new Intent(remote).putExtra("target", id).putExtra("targetName", name)
                    .putExtra(dev.daysidestation.dayside.shellkit.MiniPlayer.EXTRA_PICKER, true)
                    .addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP));
        }

        private void open(boolean pad) {
            try {
                dev.daysidestation.dayside.shellkit.UiTelemetry.event("Home", "device.open",
                        new JSONObject().put("state", now.name().toLowerCase(java.util.Locale.ROOT)).put("pad", pad));
            } catch (org.json.JSONException ignored) { }
            startActivity(new Intent(remote).putExtra("target", id).putExtra("targetName", name).putExtra("pad", pad)
                    .addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP));
        }

        /** Asks home to turn it on (its power control); the next answer says whether it did. */
        private void wake() {
            String body;
            try { body = new JSONObject().put("op", "screen-wake").put("device", id).toString(); }
            catch (Exception impossible) { return; }
            long at = android.os.SystemClock.elapsedRealtime();
            dev.daysidestation.dayside.shellkit.UiTelemetry.note("Home", "device.wake", "device", id, "state", now.name().toLowerCase(java.util.Locale.ROOT));
            call("media", body, reply -> {
                dev.daysidestation.dayside.shellkit.UiTelemetry.note("Home", "device.wake.answer", "device", id, "woken", reply.optBoolean("woken", false),
                        "status", reply.optInt("status", 0), "ms", android.os.SystemClock.elapsedRealtime() - at);
                askLive(id);
            }, failure -> {
                dev.daysidestation.dayside.shellkit.UiTelemetry.note("Home", "device.wake.failed", "device", id, "error", String.valueOf(failure), "ms", android.os.SystemClock.elapsedRealtime() - at);
                toast("Couldn't reach home to turn " + name + " on");
            });
        }

        void refresh() {
            show(liveStates.get(id));
        }

        void show(JSONObject reply) {
            root.bind(card.render(reply,activityLabels.optString(id,""),legacyPlaying.contains(id),
                    android.os.SystemClock.elapsedRealtime()));
            now = card.state;
            root.setAlpha(!card.usesActivity && now.dimmed() ? 0.5f : 1f);
            if (reply != null) {
                dev.daysidestation.dayside.shellkit.UiTelemetry.transition("Home", "device.state", "tile:" + id,
                        now.name().toLowerCase(java.util.Locale.ROOT), "device", id,
                        "status", reply.optInt("status",0), "wakeable", wakeable);
            }
        }
    }

    private void returnCaptureShortcut(JSONObject action) {
        try {
            returnShortcut(action, LauncherCaptureShortcut.issue(this, action.optString("id")));
        } catch (RuntimeException unavailable) {
            toast("Could not save the capture shortcut. Try again.");
        }
    }

    private void returnLauncherShortcut(JSONObject page) {
        returnShortcut(page, "dayside://bookmark/" + page.optString("id"));
    }

    /** A launcher icon in the app's green with the glyph inset: white-on-transparent vanishes on most launchers. */
    private android.graphics.Bitmap greenIcon(int glyphResource, boolean adaptive) {
        int size = 192;
        android.graphics.Bitmap bitmap = android.graphics.Bitmap.createBitmap(size, size, android.graphics.Bitmap.Config.ARGB_8888);
        android.graphics.Canvas canvas = new android.graphics.Canvas(bitmap);
        android.graphics.Paint paint = new android.graphics.Paint(android.graphics.Paint.ANTI_ALIAS_FLAG);
        // A launcher icon is not themed by dark mode: always the light theme's primary.
        android.content.res.Configuration light = new android.content.res.Configuration(getResources().getConfiguration());
        light.uiMode = (light.uiMode & ~android.content.res.Configuration.UI_MODE_NIGHT_MASK)
                | android.content.res.Configuration.UI_MODE_NIGHT_NO;
        int brand = DaysideTheme.of(createConfigurationContext(light)).primary;
        paint.setColor(brand);
        if (adaptive) canvas.drawColor(brand);
        else canvas.drawRoundRect(new android.graphics.RectF(0, 0, size, size), size * 0.22f, size * 0.22f, paint);
        android.graphics.drawable.Drawable glyph = getDrawable(glyphResource);
        if (glyph != null) {
            int inset = size / 4;
            glyph.setBounds(inset, inset, size - inset, size - inset);
            glyph.draw(canvas);
        }
        return bitmap;
    }

    private void returnShortcut(JSONObject page, String link) {
        Intent open = SurfaceCache.viewIntent(this, link)
                .setClassName(this, "dev.daysidestation.dayside.cap.notifications.shell.LinkActivity");
        Intent result = new Intent().putExtra(Intent.EXTRA_SHORTCUT_NAME, page.optString("label"))
                .putExtra(Intent.EXTRA_SHORTCUT_INTENT, open)
                .putExtra(Intent.EXTRA_SHORTCUT_ICON, greenIcon(drawable(page.optString("icon")), false));
        setResult(RESULT_OK, result);
        finish();
    }

    private void pinPage(JSONObject page) {
        String id = page.optString("id");
        String title = page.optString("label");
        if (!id.startsWith("saved-")) {
            confirmShortcut(id, title);
            return;
        }
        confirmShortcut(title, () -> {
            LauncherPlacement placement = beginPlacement(id, title, false);
            if (placement == null) return;
            placementEvent("placement.request", new String[] {"id", id, "kind", "bookmark",
                    "request", placement.requestId, "launcher", launcherPackage()});
            ShortcutManager manager = getSystemService(ShortcutManager.class);
            try {
                ShortcutInfo shortcut = new ShortcutInfo.Builder(this, "bookmark-" + id)
                        .setShortLabel(title).setIcon(Icon.createWithAdaptiveBitmap(greenIcon(drawable("star"), true)))
                        .setIntent(SurfaceCache.viewIntent(this, "dayside://bookmark/" + id)).build();
                if (manager != null && manager.isRequestPinShortcutSupported()
                        && manager.requestPinShortcut(shortcut, callback(placement).getIntentSender())) return;
            } catch (RuntimeException unavailable) {
                // Report a refused handoff below.
            }
            refused(placement);
        });
    }

    private void confirmShortcut(String id, String title) {
        confirmShortcut(title, () -> {
            LauncherPlacement placement = beginPlacement(id, title, false);
            if (placement == null) return;
            String request = request("pin", "id", id, "requestId", placement.requestId).toString();
            placementEvent("placement.request", new String[] {"id", id, "kind", "action",
                    "request", placement.requestId, "launcher", launcherPackage()});
            call("phone-pin-action", request, result -> {}, message -> {
                placementEvent("placement.refused", new String[] {"id", id, "request", placement.requestId,
                        "why", message == null ? "" : message});
                refused(placement);
            });
        });
    }

    /** Asks Android to place it at once: Android's own prompt is the confirmation, and a second dialog first is friction. */
    private void confirmShortcut(String title, Runnable pin) {
        if (placementActive()) {
            placementEvent("placement.busy", new String[] {"title", title});
            return;
        }
        pin.run();
    }

    private void pickPlaylistToAdd() {
        PlaylistPicker.show(this, "Add to Drive", entry -> showPlaylistSheet(entry.id, entry.title, entry.art,
                this::drawStagedPlaylists));
    }

    private void showDrivingRadio() {
        DrivingRadioScreen.show(this);
    }

    /** The Drive list: the playlists on the car's Drive tab, and a button to add more. */
    /** The home's own root while Drive playlists covers it: Back puts it back as it was. */
    private View homeRoot;

    private void showMediaChoices() {
        if (playlistScreen != null) return;
        android.view.ViewGroup frame = findViewById(android.R.id.content);
        homeRoot = frame != null && frame.getChildCount() > 0 ? frame.getChildAt(0) : null;
        playlistRow = null;
        playlistScreen = new LinearLayout(this);
        playlistScreen.setOrientation(LinearLayout.VERTICAL);
        playlistScreen.setBackgroundColor(t.background);
        // The bar's arrow sits in the bar's own inset (as the Library's), the list in the 16 dp window margin.
        playlistScreen.setPadding(dp(4), dp(8), dp(16), 0);

        LinearLayout header = new LinearLayout(this);
        header.setGravity(Gravity.CENTER_VERTICAL);
        // The top bar as every page has it (ux-standard §2.5): the system's back arrow and the title beside it are
        // one target, the whole bar left of + Add, with one ripple.
        LinearLayout back = new LinearLayout(this);
        back.setGravity(Gravity.CENTER_VERTICAL);
        back.setMinimumHeight(dp(56));
        back.setBackground(t.pressable(null));
        android.widget.ImageView arrow = new android.widget.ImageView(this);
        android.content.res.TypedArray up = obtainStyledAttributes(new int[] { android.R.attr.homeAsUpIndicator });
        arrow.setImageDrawable(up.getDrawable(0));
        up.recycle();
        arrow.setImageTintList(android.content.res.ColorStateList.valueOf(t.ink));
        arrow.setScaleType(android.widget.ImageView.ScaleType.CENTER);
        arrow.setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_NO);
        back.addView(arrow, new LinearLayout.LayoutParams(dp(48), dp(56)));
        TextView heading = label("Drive playlists", Type.HEADLINE, t.ink);
        if (android.os.Build.VERSION.SDK_INT >= 28) heading.setAccessibilityHeading(true); // API 28; the phone floor is 26
        heading.setSingleLine(true);
        heading.setEllipsize(android.text.TextUtils.TruncateAt.END);
        back.addView(heading, new LinearLayout.LayoutParams(0, -2, 1));
        back.setContentDescription("Back to setup");
        back.setOnClickListener(v -> closeMediaChoices());
        header.addView(back, new LinearLayout.LayoutParams(0, dp(56), 1));
        TextView add = PlaylistPicker.text(this, "+ Add", Type.BODY, t.onPrimary, true);
        add.setGravity(Gravity.CENTER);
        add.setBackground(t.round(t.primary, Radius.LARGE));
        add.setOnClickListener(v -> pickPlaylistToAdd());
        header.addView(add, new LinearLayout.LayoutParams(dp(88), dp(40)));
        playlistScreen.addView(header);

        ScrollView scroll = new ScrollView(this);
        playlistScreen.addView(scroll, new LinearLayout.LayoutParams(-1, 0, 1));
        LinearLayout content = new LinearLayout(this);
        content.setOrientation(LinearLayout.VERTICAL);
        scroll.addView(content);
        playlistGrid = new LinearLayout(this);
        playlistGrid.setOrientation(LinearLayout.VERTICAL);
        playlistGrid.setPadding(dp(12), 0, 0, 0);
        content.addView(playlistGrid);
        playlistStatus = label("", Type.BODY, t.inkMuted);
        playlistStatus.setPadding(dp(12), dp(8), 0, 0);
        playlistStatus.setAccessibilityLiveRegion(View.ACCESSIBILITY_LIVE_REGION_POLITE);
        content.addView(playlistStatus);
        setContentView(playlistScreen);
        slideIn(playlistScreen, 1);
        drawStagedPlaylists();
    }

    private void drawStagedPlaylists() {
        if (playlistGrid == null) return;
        playlistGrid.removeAllViews();
        playlistRow = null;
        DrivingRadioSettings radio = new DrivingRadioSettings(this);
        String[] weekdays = new java.text.DateFormatSymbols().getWeekdays();
        int shown = 0;
        for (DrivingRadioSettings.Staple playlist : radio.staged()) {
            if (!radio.isStaple(playlist.id)) continue;
            shown++;
            String where = dev.daysidestation.dayside.shellkit.PlaylistUse.describe(radio.snapshot(), playlist.id, weekdays);
            addPlaylist(playlist.id, playlist.title, where);
            // A tile with no cover on disk fetches it (audit: it kept its placeholder for good).
            if (PlaylistWidgetArtwork.read(this, "c:" + playlist.id) == null) PlaylistPicker.cacheCover(this, playlist.id, playlist.art,
                    () -> { if (!isDestroyed() && playlistGrid != null) drawStagedPlaylists(); });
        }
        playlistStatus.setVisibility(shown == 0 ? View.VISIBLE : View.GONE);
        playlistStatus.setText("The car's Drive tab plays the playlists you add here.");
    }

    private void managePlaylist(String contentId, String title) {
        showPlaylistSheet(contentId, title, "", this::drawStagedPlaylists);
    }

    /**
     * One sheet for a playlist. The Drive list is the one curated list: the playlist is on it
     * or not, and the button says so. Shuffle is a setting of the playlist wherever it plays.
     * A playlist only a widget or a day of Driving Radio uses is remembered quietly (its title
     * and cover, for the car) but is not on Drive until it is added here.
     */
    private void showPlaylistSheet(String contentId, String title, String art, Runnable changed) {
        DrivingRadioSettings radio = new DrivingRadioSettings(this);
        boolean remembered = placements.isStaged(contentId);
        boolean onDrive = remembered && radio.isStaple(contentId);
        String cover = art == null || art.isEmpty() ? radio.art(contentId) : art;
        boolean[] shuffle = {placements.shuffle(contentId)};
        String uses = remembered ? dev.daysidestation.dayside.shellkit.PlaylistUse.describe(
                radio.snapshot(), contentId, new java.text.DateFormatSymbols().getWeekdays()) : "";
        Sheet sheet = new Sheet(this).header(contentId, cover, title, uses.isEmpty() ? "Not on Drive" : uses);
        sheet.toggle("Shuffle", "Play in random order", shuffle[0], on -> {
            shuffle[0] = on;
            if (remembered) {
                placements.stage(contentId, title, on);
                PlaylistWidgetState.redraw(this);
            }
        });
        if (!onDrive) {
            sheet.button("Add to Drive", Sheet.Style.PRIMARY, () -> {
                radio.remember(contentId, title, cover);
                placements.stage(contentId, title, shuffle[0]);
                radio.setStaple(contentId, true);
                PlaylistPicker.cacheCover(this, contentId, cover);
                PlaylistWidgetState.redraw(this);
                changed.run();
            });
        }
        if (canPinWidgets()) sheet.button("Add widget to Home", onDrive ? Sheet.Style.PRIMARY : Sheet.Style.TONAL,
                () -> pinWidget(contentId, title));
        else sheet.button("How to add it to Home", Sheet.Style.TONAL, () -> showManualWidgetPlacement(title));
        if (onDrive) {
            sheet.button("Remove from Drive", Sheet.Style.DANGER, () -> {
                radio.setStaple(contentId, false);
                radio.forgetIfUnused(contentId);
                PlaylistWidgetState.redraw(this);
                changed.run();
            });
        }
        sheet.onDismiss(changed);
        sheet.show();
    }

    private void slideIn(View screen, int direction) {
        screen.setTranslationX(direction * getResources().getDisplayMetrics().widthPixels);
        screen.animate().translationX(0).setDuration(Motion.MOVE_MS)
                .setInterpolator(Motion.enter()).start();
    }

    @Override public void onBackPressed() {
        if (playlistScreen == null) super.onBackPressed();
        else closeMediaChoices();
    }

    private void closeMediaChoices() {
        playlistScreen = null;
        playlistGrid = null;
        playlistRow = null;
        playlistStatus = null;
        // The home as it was (audit: Back rebuilt the whole home); only its page is redrawn,
        // since the Drive list may have changed what the Play tab shows.
        View root = homeRoot;
        homeRoot = null;
        if (root != null && root.getParent() == null) {
            setContentView(root);
            rebuildPage();
        } else {
            draw();
        }
        slideIn(column, -1);
    }

    private void addPlaylist(String contentId, String title, String where) {
        if (contentId.isEmpty() || title.isEmpty()) return;
        if (playlistRow == null || playlistRow.getChildCount() == 3) {
            playlistRow = new LinearLayout(this);
            playlistRow.setWeightSum(3);
            playlistGrid.addView(playlistRow, new LinearLayout.LayoutParams(-1, -2));
        }
        LinearLayout tile = new LinearLayout(this);
        tile.setOrientation(LinearLayout.VERTICAL);
        tile.setPadding(dp(4), dp(4), dp(4), dp(12));
        tile.setFocusable(true);
        tile.setContentDescription("Manage " + title + ". " + where);
        ImageView cover = new ImageView(this) {
            @Override protected void onMeasure(int width, int height) {
                int side = View.MeasureSpec.getSize(width);
                setMeasuredDimension(side, side);
            }
        };
        cover.setBackgroundColor(t.tile);
        cover.setImageResource(drawable("play"));
        cover.setScaleType(ImageView.ScaleType.CENTER);
        cover.setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_NO);
        tile.addView(cover, new LinearLayout.LayoutParams(-1, -2));
        TextView name = label(title, Type.LABEL, t.ink);
        tile.setOnClickListener(view -> managePlaylist(contentId, title));
        name.setPadding(0, dp(6), 0, 0);
        name.setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_NO);
        tile.addView(name);
        TextView note = label(where, Type.CAPTION, t.inkMuted);
        note.setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_NO);
        tile.addView(note);
        playlistRow.addView(tile, new LinearLayout.LayoutParams(0, -2, 1));

        Bitmap cached = PlaylistWidgetArtwork.read(this, "c:" + contentId);
        if (cached != null) {
            cover.setScaleType(ImageView.ScaleType.CENTER_CROP);
            cover.setImageBitmap(cached);
        }
    }

    /**
     * Whether this phone's launcher will take a pin request for a widget. Apex does not: it
     * ignores the request, so there the owner places the widget from Android Home and picks the
     * playlist in the widget's own chooser.
     */
    private boolean canPinWidgets() {
        Intent home = new Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_HOME);
        android.content.pm.ResolveInfo launcher = getPackageManager().resolveActivity(home,
                android.content.pm.PackageManager.MATCH_DEFAULT_ONLY);
        String launcherPackage = launcher == null || launcher.activityInfo == null
                ? "" : launcher.activityInfo.packageName;
        AppWidgetManager manager = AppWidgetManager.getInstance(this);
        return !"com.anddoes.launcher".equals(launcherPackage) && manager != null
                && manager.isRequestPinAppWidgetSupported();
    }

    private void pinWidget(String contentId, String title) {
        AppWidgetManager manager = AppWidgetManager.getInstance(this);
        if (!canPinWidgets()) {
            showManualWidgetPlacement(title);
            return;
        }

        LauncherPlacement placement = beginPlacement(contentId, title, true);
        if (placement == null) {
            if (placementActive()) showManualWidgetPlacement(title);
            return;
        }
        try {
            if (manager.requestPinAppWidget(new ComponentName(this, ButtonWidgetProvider.class), null,
                    callback(placement))) {
                showWidgetHandoff(placement);
                return;
            }
        } catch (RuntimeException unavailable) {
            // A launcher can become unavailable between checking and requesting.
        }
        refused(placement);
        showManualWidgetPlacement(title);
    }

    private void showWidgetHandoff(LauncherPlacement request) {
        AlertDialog progress = new AlertDialog.Builder(this, DaysideTheme.alert()).setTitle(request.title)
                .setMessage("Confirm placement in Android.")
                .setNegativeButton("Close", null)
                .setNeutralButton("Place manually", (dialog, which) -> showManualWidgetPlacement(request.title))
                .show();
        Runnable check = new Runnable() {
            @Override public void run() {
                if (!progress.isShowing() || isFinishing() || isDestroyed()) return;
                LauncherPlacement current = placements.get(request.requestId);
                LauncherPlacement.Status status = current == null ? LauncherPlacement.Status.REFUSED
                        : current.status(System.currentTimeMillis());
                switch (status) {
                    case ADDED:
                    case EXTRA_WIDGET:
                        progress.setMessage("Widget added to Android Home.");
                        progress.getButton(AlertDialog.BUTTON_NEUTRAL).setVisibility(View.GONE);
                        break;
                    case CONFIRM:
                        timer.postDelayed(this, 300);
                        break;
                    default:
                        progress.setMessage("Android did not confirm placement. Check Home before trying again, or choose Place manually.");
                }
            }
        };
        progress.setOnDismissListener(dialog -> timer.removeCallbacks(check));
        timer.post(check);
    }

    /** The real steps, for a launcher that cannot be asked to add the widget. */
    private void showManualWidgetPlacement(String title) {
        Sheet sheet = new Sheet(this).heading("Put a playlist on Home",
                "Your launcher adds widgets itself, so it takes three steps there.");
        sheet.step(1, "Touch and hold an empty spot on your home screen.")
                .step(2, "Open Widgets, find " + getApplicationInfo().loadLabel(getPackageManager()) + " and drag Playlist onto the page.")
                .step(3, title == null || title.isEmpty()
                        ? "Choose a playlist. You can search the whole list."
                        : "Choose " + title + ". You can search the whole list.")
                .button("Go to Home", Sheet.Style.PRIMARY, () -> startActivity(
                        new Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_HOME)
                                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)))
                .button("Not now", Sheet.Style.TONAL, () -> { })
                .show();
    }

    private PendingIntent callback(LauncherPlacement placement) {
        Intent callback = new Intent(this, ButtonWidgetProvider.class)
                .setAction(placement.playlist ? ButtonWidgetProvider.PIN_ACTION : ButtonWidgetProvider.SHORTCUT_PIN_ACTION)
                .setData(Uri.parse("dayside-widget://" + (placement.playlist ? "pin/" : "shortcut/") + placement.requestId));
        int flags = PendingIntent.FLAG_ONE_SHOT;
        if (!placement.playlist) flags |= PendingIntent.FLAG_IMMUTABLE;
        else if (Build.VERSION.SDK_INT >= 31) flags |= PendingIntent.FLAG_MUTABLE;
        return PendingIntent.getBroadcast(this, 0, callback, flags);
    }

    private LauncherPlacement beginPlacement(String contentId, String title, boolean playlist) {
        if (placementActive()) return null;
        if (contentId.isEmpty() || title.isEmpty()) {
            toast("This item could not be prepared for placement.");
            return null;
        }
        LauncherPlacement placement = placements.begin(contentId, title, playlist);
        if (placement == null) toast("Could not prepare placement. Try again.");
        return placement;
    }

    private void refused(LauncherPlacement placement) {
        LauncherPlacement current = placements.get(placement.requestId);
        if (current != null && current.status(System.currentTimeMillis()) != LauncherPlacement.Status.ADDED) {
            placements.write(current.refuse(), 0);
        }
    }

    private boolean placementActive() {
        long now = System.currentTimeMillis();
        return placements.requests().stream().anyMatch(request -> request.status(now) == LauncherPlacement.Status.CONFIRM);
    }

    /** A placement finished or was cleared: the item moves between "On your home screen" and "Available". */
    private void onPlacementChanged() {
        String now = placements.addedSignature();
        // A new confirmation, even of an item placed before and since taken off Home (its id
        // is already in the signature, so the signature alone would not change).
        java.util.Set<String> confirmed = placements.addedRequestIds();
        boolean newlyConfirmed = !confirmedSeen.containsAll(confirmed);
        confirmedSeen = confirmed;
        boolean newlyAdded = !now.equals(addedSeen) || newlyConfirmed;
        if (newlyAdded && tabsShown() && pageHost != null) {
            addedSeen = now;
            rebuildPage();
            // A game just placed: the launcher now holds it, so its row shows ✓.
            if (tab == HomeSections.GAMES || gamesBox != null) loadGames();
        }
        // Like any app that pins a shortcut: step aside so the new icon is seen landing on Home.
        if (newlyConfirmed && observingPlacement) {
            // Home itself, not whatever task is behind this one (a game left open in RetroArch).
            timer.postDelayed(() -> {
                if (isFinishing() || isDestroyed()) return;
                try {
                    startActivity(new Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_HOME).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
                } catch (RuntimeException noHome) {
                    moveTaskToBack(true);
                }
            }, 700);
        }
        drawPlacement();
    }

    /** Redraw the current tab in place, with no slide. */
    private void rebuildPage() {
        if (pageHost == null) return;
        for (int i = pageHost.getChildCount() - 1; i >= 0; i--) pageHost.getChildAt(i).animate().cancel();
        pageHost.removeAllViews();
        page = buildPage();
        pageHost.addView(page);
    }

    private void drawPlacement() {
        if (!observingPlacement || placementPanel == null) return;
        timer.removeCallbacks(placementTimeout);
        placementPanel.removeAllViews();
        long now = System.currentTimeMillis();
        boolean active = false;
        List<LauncherPlacement> requests = placements.requests();
        requests.removeIf(request -> request.playlist);
        for (LauncherPlacement request : LauncherPlacement.visible(requests, now)) {
            LauncherPlacement.Status status = request.status(now);
            // A finished placement is shown by where the item sits (On your home screen), not a banner.
            if (status == LauncherPlacement.Status.ADDED) continue;
            if (status == LauncherPlacement.Status.UNCONFIRMED && unconfirmedLogged.add(request.requestId)) {
                placementEvent("placement.unconfirmed", new String[] {"id", request.contentId,
                        "request", request.requestId, "launcher", launcherPackage()});
            }
            if (status == LauncherPlacement.Status.CONFIRM) {
                active = true;
                timer.postDelayed(placementTimeout, Math.max(1, request.startedAt + LauncherPlacement.TIMEOUT_MS - now));
            }
            addPlacementStatus(request, status);
        }
        updateSetupAvailability(active);
    }

    private void addPlacementStatus(LauncherPlacement request, LauncherPlacement.Status status) {
        String message;
        switch (status) {
            case CONFIRM: message = "Confirm in Android"; break;
            // (UNCONFIRMED is logged once per request in drawPlacement.)
            case UNCONFIRMED: message = "Placement unconfirmed. Check Android Home before trying again."; break;
            case REFUSED: message = "Android was not asked to place it. Tap the item to try again."; break;
            case EXTRA_WIDGET:
                message = "Two widgets were added for this placement. If both are still on Android Home, touch and hold the extra widget, then choose Remove.";
                break;
            default: message = "Added to your home screen";
        }
        boolean problem = status == LauncherPlacement.Status.UNCONFIRMED || status == LauncherPlacement.Status.REFUSED
                || status == LauncherPlacement.Status.EXTRA_WIDGET;
        // A banner, not a loose line: a check on good news, an amber card for anything to act on.
        LinearLayout banner = new LinearLayout(this);
        banner.setOrientation(LinearLayout.VERTICAL);
        banner.setPadding(dp(16), dp(12), dp(8), dp(12));
        banner.setBackground(t.round(problem ? t.attentionContainer : t.surfaceVariant, Radius.MEDIUM));
        // Every banner can be put away: ✕ forgets this attempt (the item is not changed).
        LinearLayout top = new LinearLayout(this);
        top.setGravity(Gravity.CENTER_VERTICAL);
        TextView headline = PlaylistPicker.text(this, (problem ? "" : "✓  ") + request.title, Type.BODY, t.ink, true);
        top.addView(headline, new LinearLayout.LayoutParams(0, -2, 1));
        TextView close = PlaylistPicker.glyph(this, "✕", 18, t.inkMuted);
        close.setPadding(dp(12), dp(4), dp(12), dp(4));
        close.setContentDescription("Dismiss");
        close.setBackground(t.pressable(null));
        dev.daysidestation.dayside.shellkit.UiTelemetry.tag(close, "placement.dismiss");
        close.setOnClickListener(v -> { placements.dismiss(request.requestId); drawPlacement(); });
        top.addView(close);
        banner.addView(top);
        TextView detail = PlaylistPicker.text(this, message, Type.LABEL, t.ink, false);
        banner.addView(detail);
        if (status == LauncherPlacement.Status.UNCONFIRMED || status == LauncherPlacement.Status.REFUSED) {
            TextView retry = PlaylistPicker.text(this, "Tap the item below to retry, or check your launcher's shortcuts.", Type.LABEL, t.inkMuted, false);
            banner.addView(retry);
        }
        LinearLayout.LayoutParams params = new LinearLayout.LayoutParams(-1, -2);
        params.bottomMargin = dp(10);
        placementPanel.addView(banner, params);
    }

    private void updateSetupAvailability(boolean busy) {
        for (View row : setupRows) {
            row.setEnabled(!busy);
            row.setAlpha(busy ? 0.5f : 1f);
        }
    }

    private int drawable(String name) {
        int found = getResources().getIdentifier("ic_action_" + name, "drawable", getPackageName());
        return found == 0 ? android.R.drawable.ic_menu_view : found;
    }

    /**
     * The grid the next row goes into: the open one when it holds the same kind, else a new one
     * under what is on the page (shell-kit AdaptiveGrid; the column count follows the width).
     * Boxed choices are at least 180 dp, up to four across; flat list items at least 320 dp, up
     * to three (one on a phone, so a list never stretches across a tablet); game tiles and
     * playlist covers at least 104 dp (three across a phone). Game tiles are in a SystemShelf.
     */
    private AdaptiveGrid gridFor(int kind) {
        if (grid != null && gridKind == kind && grid.getParent() == column) return grid;
        LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(-1, -2);
        switch (kind) {
            case GRID_BOXES:
                grid = new AdaptiveGrid(this, 180, 4).gutter(Space.S).rowGap(Space.S);
                lp.topMargin = dp(Space.XS);
                break;
            case GRID_LIST:
                // Flat items reach into the page margin by their own padding, so their words
                // line up with the headings while their ripple runs to the edge on a phone.
                grid = new AdaptiveGrid(this, 320, 3).rowGap(0);
                lp.setMarginStart(-dp(ListItem.FLAT_INSET_DP));
                lp.setMarginEnd(-dp(ListItem.FLAT_INSET_DP));
                break;
            default:
                // Covers three across on a phone (owner, 2026-12-16): at 104dp a 384dp-wide phone fit only two.
                grid = new AdaptiveGrid(this, 92, 8).gutter(Space.M).rowGap(Space.XS).equalRowHeights(false);
                lp.topMargin = dp(Space.XS);
        }
        gridKind = kind;
        column.addView(grid, lp);
        return grid;
    }

    /** {@code view} in a frame no wider than a readable line, for text and lists that should not stretch. */
    private View readable(View view) {
        MaxWidthFrame frame = new MaxWidthFrame(this, WindowClass.READABLE_MAX_DP);
        frame.addView(view, new android.widget.FrameLayout.LayoutParams(-1, -2));
        return frame;
    }

    /** Whether {@code view} (perhaps in a {@link #readable} frame) is still on a page. */
    private static boolean onPage(View view) {
        android.view.ViewParent p = view.getParent();
        if (p instanceof MaxWidthFrame) p = ((View) p).getParent();
        return p != null;
    }

    private void section(String name) {
        grid = null;
        TextView heading = label(name, Type.TITLE, t.ink);
        heading.setPadding(0, dp(Space.L), 0, dp(Space.XS));
        if (Build.VERSION.SDK_INT >= 28) heading.setAccessibilityHeading(true);
        column.addView(heading);
    }

    /**
     * A boxed choice (a shortcut to add, a capture): icon, name and cue in a filled box, in a
     * grid of them (two across a phone, up to four on a tablet).
     */
    private void row(String name, String action, String glyph, String indicator, Runnable click) {
        ListItem box = new ListItem(this, t).boxed()
                .leadingIcon(drawable(glyph))
                .headline(name)
                .headlineStyle(Type.BODY, false)
                .trailingText(indicator)
                .describe(action.equals(name) ? name : action + ", " + name)
                .onClick(click);
        gridFor(GRID_BOXES).addItem(box);
        if (placementPanel != null) setupRows.add(box);
    }

    /**
     * A flat list item (rule 3, D4; M3 two-line list item): a muted 24 dp glyph, the name, what it
     * does as a muted second line, and a chevron. For places to go (Browse library, the Player
     * rows, the screens to remote-control, devices). Returns its second line (null when it has
     * none), for a caller that updates it.
     */
    private TextView flatRow(String name, String line, String glyph, String indicator, Runnable click) {
        return flatRow(name, line, drawable(glyph), indicator, click);
    }

    private TextView flatRow(String name, String line, int icon, String indicator, Runnable click) {
        ListItem item = new ListItem(this, t)
                .leadingIcon(icon)
                .headline(name)
                .trailingText(indicator)
                .onClick(click);
        if (!line.equals(name)) item.supporting(line, 1);
        gridFor(GRID_LIST).addItem(item);
        if (placementPanel != null) setupRows.add(item);
        return item.supportingView();
    }

    private Button actionButton(String text, String item, Runnable click) {
        Button button = new Button(this);
        button.setText(text);
        button.setAllCaps(false);
        button.setContentDescription(text + ", " + item);
        button.setOnClickListener(v -> click.run());
        return button;
    }

    /** A line of text; never wider than a readable line, however wide the window. */
    private TextView label(String text, Type type, int color) {
        TextView view = t.text(this, text, type, color, false);
        view.setMaxWidth(dp(WindowClass.READABLE_MAX_DP));
        return view;
    }

    /** A line under the top bar (Notice); never Android's toast. */
    private void toast(String message) { dev.daysidestation.dayside.shellkit.Notice.say(this, message); }
    private int dp(int value) { return Math.round(value * getResources().getDisplayMetrics().density); }
}
