package dev.daysidestation.dayside.cap.nfctap.shell;

import android.app.Activity;
import android.app.AlertDialog;
import android.app.KeyguardManager;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.text.Editable;
import android.text.InputType;
import android.text.TextWatcher;
import android.view.Gravity;
import android.view.View;
import android.view.inputmethod.EditorInfo;
import android.widget.EditText;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;

import dev.daysidestation.dayside.api.PayloadPort;
import dev.daysidestation.dayside.shellkit.BottomSheet;
import dev.daysidestation.dayside.shellkit.Buttons;
import dev.daysidestation.dayside.shellkit.DaysideTheme;
import dev.daysidestation.dayside.shellkit.DaysideTheme.Radius;
import dev.daysidestation.dayside.shellkit.DaysideTheme.Type;
import dev.daysidestation.dayside.shellkit.ListItem;
import dev.daysidestation.dayside.shellkit.MaxWidthFrame;
import dev.daysidestation.dayside.shellkit.MediaScreens;
import dev.daysidestation.dayside.shellkit.NowPlayingStart;
import dev.daysidestation.dayside.shellkit.OptionChip;
import dev.daysidestation.dayside.shellkit.PlayButton;
import dev.daysidestation.dayside.shellkit.PlayQuality;
import dev.daysidestation.dayside.shellkit.PlaySettings;
import dev.daysidestation.dayside.shellkit.PlayWords;
import dev.daysidestation.dayside.shellkit.SplitPlayButton;
import dev.daysidestation.dayside.shellkit.TargetPicker;
import dev.daysidestation.dayside.shellkit.PayloadReady;
import dev.daysidestation.dayside.shellkit.ShellStart;
import dev.daysidestation.dayside.shellkit.Space;
import dev.daysidestation.dayside.shellkit.WindowClass;

import org.json.JSONObject;

import java.util.List;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * A sticker tapped on an admin phone: the tag as home knows it, and what can be done to it
 * (home decided this phone administers and the tag is not a sticker; TapActivity opened this).
 *
 *   Not mapped: "Map to content" opens a search sheet; a tapped result is the mapping.
 *   Mapped:     the content it plays, with the library's own split Play button (SplitPlayButton:
 *               "Play", a ⋮ for playback options, and the chip that says where it plays and
 *               opens the device picker), Change (the same search sheet) and Remove (asks first).
 *               A tap on Play has the media service play the content on that target (Now
 *               playing, NowPlayingStart); this screen does not play anything itself.
 *
 * Every change goes to the payload through the port `nfc` (op admin), which posts it home,
 * asks for a fingerprint where home needs one, and answers the tag's new state. Search is the
 * media service's own (port `media`, op search), the one the car uses; this screen only
 * lists its library containers. Not exported and not over the lock screen: the phone is
 * unlocked to use it.
 */
public final class AdminActivity extends Activity {
    static final String EXTRA_UID = "uid";
    static final String EXTRA_ADMIN = "admin";
    private static final String NFC_PORT = "nfc";
    private static final String MEDIA_PORT = "media";
    /** A change waits for a fingerprint and two trips home at most. */
    private static final long CHANGE_WAIT_MS = 150_000L;
    private static final long SEARCH_WAIT_MS = 12_000L;
    private static final long SEARCH_DEBOUNCE_MS = 300L;

    private final Handler main = new Handler(Looper.getMainLooper());
    private final ExecutorService worker = Executors.newSingleThreadExecutor();
    private final ExecutorService searcher = Executors.newSingleThreadExecutor();
    private DaysideTheme t;
    private AdminModel model;
    private LinearLayout page;
    private TextView status;
    private boolean busy;
    private BottomSheet sheet;
    private int searchSeq;
    /** The cover of the search row just picked: shown when home's answer carries none. */
    private String pickedArt = "";
    private Runnable pendingSearch;

    @Override protected void attachBaseContext(Context base) {
        super.attachBaseContext(DaysideTheme.wrap(base));
    }

    @Override protected void onCreate(Bundle saved) {
        super.onCreate(saved);
        if (getActionBar() != null) getActionBar().setDisplayHomeAsUpEnabled(true);
        dev.daysidestation.dayside.shellkit.UiTelemetry.install(this);
        setTitle("NFC tag");
        t = DaysideTheme.of(this);
        String uid = getIntent().getStringExtra(EXTRA_UID);
        model = AdminModel.of(parse(getIntent().getStringExtra(EXTRA_ADMIN)), uid);
        ScrollView scroll = new ScrollView(this);
        scroll.setBackgroundColor(t.background);
        scroll.setFillViewport(true);
        getWindow().setStatusBarColor(t.background);
        getWindow().setNavigationBarColor(t.background);
        getWindow().getDecorView().setSystemUiVisibility(t.dark ? 0 : View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR
                | View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR);
        page = new LinearLayout(this);
        page.setOrientation(LinearLayout.VERTICAL);
        page.setPadding(dp(Space.L), dp(Space.S), dp(Space.L), dp(Space.XL));
        scroll.addView(MaxWidthFrame.centred(this, page, WindowClass.READABLE_MAX_DP));
        setContentView(scroll);
        ShellStart.ensure(this);
        render();
    }

    /**
     * Another tag tapped while this screen is up (a stack of books): the screen shows that tag.
     * A search sheet for the old tag is closed; a change still in flight for it finishes on its
     * own and is not shown (after() checks the tag).
     */
    @Override protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        if (sheet != null) sheet.dismiss();
        model = AdminModel.of(parse(intent.getStringExtra(EXTRA_ADMIN)), intent.getStringExtra(EXTRA_UID));
        render();
    }

    @Override protected void onDestroy() {
        worker.shutdownNow();
        screenIo.shutdownNow();
        playWork.shutdownNow();
        searcher.shutdownNow();
        art.shutdownNow();
        main.removeCallbacksAndMessages(null);
        super.onDestroy();
    }

    @Override public boolean onNavigateUp() {
        finish();
        return true;
    }

    @Override public boolean onOptionsItemSelected(android.view.MenuItem item) {
        if (item.getItemId() == android.R.id.home) {
            finish();
            return true;
        }
        return super.onOptionsItemSelected(item);
    }

    // --- the screen ---

    private void render() {
        page.removeAllViews();
        // The cover is the screen: the book as it sits on the shelf, or an empty tile for a tag with nothing on it.
        int side = Math.min(dp(260), getResources().getDisplayMetrics().widthPixels - dp(Space.L) * 2);
        View cover = coverTile(model.mapped ? model.art : "", side, model.mapped
                ? dev.daysidestation.dayside.shellkit.R.drawable.dayside_ic_book
                : dev.daysidestation.dayside.shellkit.R.drawable.dayside_ic_nfc, Radius.MEDIUM);
        LinearLayout.LayoutParams coverLp = new LinearLayout.LayoutParams(side, side);
        coverLp.gravity = Gravity.CENTER_HORIZONTAL;
        coverLp.topMargin = dp(Space.M);
        page.addView(cover, coverLp);

        TextView headline = t.text(this, model.mapped ? model.title : "Not mapped to anything", Type.HEADLINE, t.ink, true);
        headline.setGravity(Gravity.CENTER_HORIZONTAL);
        headline.setMaxLines(3);
        headline.setEllipsize(android.text.TextUtils.TruncateAt.END);
        headline.setPadding(0, dp(Space.L), 0, 0);
        if (android.os.Build.VERSION.SDK_INT >= 28) headline.setAccessibilityHeading(true);
        page.addView(headline, new LinearLayout.LayoutParams(-1, -2));
        String line = model.mapped
                ? "Tag " + model.tail().replace("\u2026", "") + (model.note.isEmpty() ? "" : " · " + model.note)
                : "Tag " + model.tail().replace("\u2026", "") + (model.title.isEmpty() ? " · tapping it at home does nothing yet" : " · noted as “" + model.title + "”");
        TextView support = t.text(this, line, Type.LABEL, t.inkMuted, false);
        support.setGravity(Gravity.CENTER_HORIZONTAL);
        support.setContentDescription("Tag ending " + model.tail().replace("…", "") + (model.mapped ? "" : ". Tapping it at home does nothing yet"));
        support.setPadding(0, dp(Space.XS), 0, 0);
        page.addView(support, new LinearLayout.LayoutParams(-1, -2));

        // The result line sits above the buttons, away from the finger that just tapped one.
        status = t.text(this, "", Type.LABEL, t.inkMuted, false);
        status.setMinHeight(dp(Space.XXL));
        status.setGravity(Gravity.CENTER);
        status.setAccessibilityLiveRegion(View.ACCESSIBILITY_LIVE_REGION_POLITE);
        LinearLayout.LayoutParams sLp = new LinearLayout.LayoutParams(-1, -2);
        sLp.topMargin = dp(Space.S);
        page.addView(status, sLp);

        if (model.mapped) {
            splitPlay = new SplitPlayButton(splitHost, PlayWords.of("Play"),
                    dev.daysidestation.dayside.shellkit.R.drawable.dayside_ic_play, dev.daysidestation.dayside.shellkit.R.drawable.dayside_ic_shuffle,
                    true, true, (to, shuffle) -> play(to, shuffle));
            playSettings = null;
            playBox = splitPlay.build();
            page.addView(playBox, new LinearLayout.LayoutParams(-1, -2));
            // Change and Remove are for the odd tag, not the usual one: two quiet buttons with an icon each.
            LinearLayout more = new LinearLayout(this);
            more.setOrientation(LinearLayout.HORIZONTAL);
            View change = quietAction("Change content", dev.daysidestation.dayside.shellkit.R.drawable.dayside_ic_search, t.inkMuted);
            
            change.setOnClickListener(v -> openSearch());
            View remove = quietAction("Remove mapping", dev.daysidestation.dayside.shellkit.R.drawable.dayside_ic_delete, t.danger);
            
            remove.setOnClickListener(v -> confirmRemove());
            more.addView(change, new LinearLayout.LayoutParams(0, -2, 1f));
            more.addView(remove, new LinearLayout.LayoutParams(0, -2, 1f));
            page.addView(more, full(Space.S));
        } else {
            TextView map = Buttons.filled(this, "Map to content");
            map.setOnClickListener(v -> openSearch());
            page.addView(map, full(0));
        }
        busyChanged();
    }

    /** A quiet action: a small icon right beside its label, the pair centred (no fill, no outline). */
    private View quietAction(String label, int icon, int color) {
        LinearLayout row = new LinearLayout(this);
        row.setOrientation(LinearLayout.HORIZONTAL);
        row.setGravity(Gravity.CENTER);
        row.setMinimumHeight(dp(Buttons.TEXT_DP));
        row.setClickable(true);
        row.setFocusable(true);
        row.setBackground(t.pressable(null));
        android.widget.ImageView glyph = new android.widget.ImageView(this);
        glyph.setImageResource(icon);
        glyph.setImageTintList(android.content.res.ColorStateList.valueOf(color));
        glyph.setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_NO);
        LinearLayout.LayoutParams glyphLp = new LinearLayout.LayoutParams(dp(18), dp(18));
        glyphLp.setMarginEnd(dp(Space.XS));
        row.addView(glyph, glyphLp);
        TextView text = t.text(this, label, Type.LABEL, color, true);
        text.setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_NO);
        row.addView(text, new LinearLayout.LayoutParams(-2, -2));
        row.setContentDescription(label);
        return row;
    }

    // --- covers ---

    private final ExecutorService art = Executors.newFixedThreadPool(2);

    /**
     * A rounded square showing the cover at {@code url}, or {@code fallback} (a muted icon on a plain tile)
     * until it arrives or when there is none. The cover is read off the main thread.
     */
    private View coverTile(String url, int sidePx, int fallback, Radius radius) {
        android.widget.FrameLayout tile = new android.widget.FrameLayout(this);
        tile.setBackground(t.round(t.surfaceVariant, radius));
        tile.setClipToOutline(true);
        tile.setOutlineProvider(new android.view.ViewOutlineProvider() {
            @Override public void getOutline(View view, android.graphics.Outline outline) {
                outline.setRoundRect(0, 0, view.getWidth(), view.getHeight(), t.radius(radius));
            }
        });
        android.widget.ImageView icon = new android.widget.ImageView(this);
        icon.setImageResource(fallback);
        icon.setImageTintList(android.content.res.ColorStateList.valueOf(t.inkMuted));
        int in = Math.max(dp(20), sidePx / 3);
        tile.addView(icon, new android.widget.FrameLayout.LayoutParams(in, in, Gravity.CENTER));
        final android.widget.ImageView pic = new android.widget.ImageView(this);
        pic.setScaleType(android.widget.ImageView.ScaleType.CENTER_CROP);
        pic.setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_NO);
        pic.setVisibility(View.GONE);
        tile.addView(pic, new android.widget.FrameLayout.LayoutParams(-1, -1));
        tile.setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_NO_HIDE_DESCENDANTS);
        if (url != null && !url.isEmpty()) {
            final int px = Math.max(96, sidePx);
            android.graphics.Bitmap hit = dev.daysidestation.dayside.shellkit.PlaylistArtwork.cached(url, px);
            if (hit != null) { pic.setImageBitmap(hit); pic.setVisibility(View.VISIBLE); }
            else try {
                art.execute(() -> {
                    android.graphics.Bitmap b = dev.daysidestation.dayside.shellkit.PlaylistArtwork.load(url, px);
                    if (b != null) main.post(() -> {
                        if (isFinishing() || isDestroyed()) return;
                        pic.setImageBitmap(b);
                        pic.setVisibility(View.VISIBLE);
                    });
                });
            } catch (java.util.concurrent.RejectedExecutionException closing) { /* the screen is going away */ }
        }
        return tile;
    }

    private LinearLayout.LayoutParams full(int topDp) {
        LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(-1, -2);
        lp.topMargin = dp(topDp);
        return lp;
    }

    private void say(String text) {
        if (status != null) status.setText(text == null ? "" : text);
    }

    private void busyChanged() {
        for (int i = 0; i < page.getChildCount(); i++) {
            View v = page.getChildAt(i);
            if (v == playBox) playBox.setAlpha(busy ? Buttons.DISABLED_ALPHA : 1f);
            else if (v instanceof TextView && v.isClickable()) Buttons.enable(v, !busy);
            else if (v instanceof LinearLayout && v != page) {
                for (int j = 0; j < ((LinearLayout) v).getChildCount(); j++) {
                    View quiet = ((LinearLayout) v).getChildAt(j);
                    quiet.setEnabled(!busy);
                    quiet.setAlpha(busy ? Buttons.DISABLED_ALPHA : 1f);
                }
            }
        }
    }

    // --- Play ---

    /** The library's prefs file: the last picked target (the chip) and a collection's shuffle are shared with its pages. */
    private static final String LIBRARY_PREFS = "dayside.browse";
    private static final String PREF_SHUFFLE = "play.shuffle.";

    private SplitPlayButton splitPlay;
    private View playBox;
    private PlaySettings playSettings;
    private PlayButton.Candidate pickedHere;
    private boolean fitLogged;
    private final ExecutorService screenIo = Executors.newSingleThreadExecutor();
    private final ExecutorService playWork = Executors.newSingleThreadExecutor();
    private final MediaScreens media = new MediaScreens();

    /** What the shared split button needs of this screen (SplitPlayButton.Host). */
    private final SplitPlayButton.Host splitHost = new SplitPlayButton.Host() {
        @Override public Activity activity() { return AdminActivity.this; }
        @Override public DaysideTheme theme() { return t; }
        @Override public Handler main() { return main; }
        @Override public ExecutorService screenIo() { return screenIo; }
        @Override public SharedPreferences prefs() { return getSharedPreferences(LIBRARY_PREFS, MODE_PRIVATE); }
        @Override public TargetPicker.Sessions sessions() { return media; }
        @Override public String scopedTarget() { return ""; }
        @Override public String scopedTargetName() { return ""; }
        @Override public PlaySettings settings() { return playSettings(); }
        @Override public PlayWords shuffleWords() { return PlayWords.shuffle(model.title); }
        @Override public PlayButton.Candidate picked() { return pickedHere; }
        @Override public void picked(PlayButton.Candidate pick) { pickedHere = pick; }
        @Override public void how(SplitPlayButton button) { playOptions(button); }
        @Override public void action(String verb) { adminAction(verb); }
        @Override public String telemetry() { return "nfc_admin"; }
        @Override public String logTag() { return "DaysideNfcAdmin"; }
        @Override public void placed(View pill) { }
        @Override public SplitPlayButton current() { return splitPlay; }
        @Override public boolean claimFitLog() {
            if (fitLogged) return false;
            fitLogged = true;
            return true;
        }
    };

    /**
     * HOW for this tag's content: only Shuffle is the tag screen's to offer (speed and quality are set on the
     * library's page and in Now playing). It is kept for the collection in the library's prefs, as the library does.
     */
    private PlaySettings playSettings() {
        if (playSettings != null) return playSettings;
        final SharedPreferences mine = getSharedPreferences(LIBRARY_PREFS, MODE_PRIVATE);
        final String key = PREF_SHUFFLE + model.contentId;
        PlaySettings ps = new PlaySettings(1f, PlayQuality.AUTO, new PlaySettings.Client() {
            @Override public void speed(String scope, float rate) { }

            @Override public void quality(String scope, String quality) { }

            @Override public void shuffle(boolean on) { mine.edit().putBoolean(key, on).apply(); }
        }, playWork);
        ps.remembered(mine.getBoolean(key, false));
        playSettings = ps;
        return ps;
    }

    private void playOptions(SplitPlayButton button) {
        adminAction("play_how");
        PlaySettings ps = playSettings();
        BottomSheet how = new BottomSheet(this);
        LinearLayout col = how.body();
        TextView heading = t.text(this, "Playback options", Type.TITLE, t.ink, true);
        heading.setAccessibilityHeading(true);
        heading.setPadding(dp(Space.L), dp(Space.S), dp(Space.L), dp(Space.S));
        col.addView(heading, new LinearLayout.LayoutParams(-1, -2));
        LinearLayout chips = new LinearLayout(this);
        chips.setGravity(Gravity.CENTER_VERTICAL);
        chips.setPadding(dp(Space.L), dp(Space.S), dp(Space.L), dp(Space.L));
        OptionChip shuffle = new OptionChip(this, t, "Shuffle", ps.shuffle(), on -> { ps.shuffle(on); button.bind(); });
        dev.daysidestation.dayside.shellkit.UiTelemetry.tag(shuffle, "nfc_admin.play_how.shuffle");
        chips.addView(shuffle, new LinearLayout.LayoutParams(-2, -2));
        col.addView(chips, new LinearLayout.LayoutParams(-1, -2));
        how.show();
    }

    /** The split button's action: the media service plays the tag's content on {@code to} (Now playing opens on it). */
    private void play(PlayButton.Target to, boolean shuffle) {
        if (busy || !model.mapped) return;
        adminAction(shuffle ? "shuffle" : "play");
        if (!NowPlayingStart.installed(this)) { say("This phone cannot play it."); return; }
        try {
            // The tag's content is a library container ("c:plex:620681"): it plays whole, a book resumes. Books are long.
            startActivity(NowPlayingStart.intent(this, AdminModel.playId(model.contentId), model.title, "", model.art,
                    to.phone() ? TargetPicker.LOCAL : to.id, to.phone() ? "" : to.name, shuffle, true));
        } catch (RuntimeException notHandled) {
            say("This phone cannot play it.");
        }
    }

    private void adminAction(String verb) {
        try {
            dev.daysidestation.dayside.shellkit.UiTelemetry.event("NfcAdmin", "nfc_admin.action",
                    new JSONObject().put("verb", verb));
        } catch (org.json.JSONException ignored) { }
    }

    // --- Remove ---

    private void confirmRemove() {
        new AlertDialog.Builder(this, DaysideTheme.alert())
                .setTitle("Remove this mapping?")
                .setMessage("“" + model.title + "” will no longer play when this tag is tapped at home. The tag goes back to unknown.")
                .setNegativeButton("Cancel", null)
                .setPositiveButton("Remove", (d, w) -> change("remove", null))
                .show();
    }

    // --- Map: the search sheet ---

    private void openSearch() {
        if (busy || (sheet != null && sheet.showing())) return;
        sheet = new BottomSheet(this);
        LinearLayout body = sheet.body();
        TextView heading = t.text(this, model.mapped ? "Change content" : "Map to content", Type.TITLE, t.ink, true);
        heading.setPadding(dp(Space.L), dp(Space.S), dp(Space.L), dp(Space.S));
        body.addView(heading);
        EditText field = new EditText(this);
        t.style(field, Type.BODY, t.ink, false);
        field.setHint("Search books");
        field.setHintTextColor(t.inkMuted);
        field.setSingleLine(true);
        field.setInputType(InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_FLAG_CAP_WORDS);
        field.setImeOptions(EditorInfo.IME_ACTION_SEARCH);
        field.setMinHeight(dp(Buttons.TEXT_DP));
        field.setBackground(t.round(t.surfaceVariant, Radius.SMALL));
        field.setPadding(dp(Space.L), 0, dp(Space.L), 0);
        LinearLayout.LayoutParams fieldLp = new LinearLayout.LayoutParams(-1, -2);
        fieldLp.setMargins(dp(Space.L), 0, dp(Space.L), dp(Space.S));
        body.addView(field, fieldLp);
        TextView hint = t.text(this, "Type a title.", Type.LABEL, t.inkMuted, false);
        hint.setMinHeight(dp(Space.XXL));
        hint.setPadding(dp(Space.L), 0, dp(Space.L), 0);
        hint.setGravity(Gravity.CENTER_VERTICAL);
        body.addView(hint);
        LinearLayout results = new LinearLayout(this);
        results.setOrientation(LinearLayout.VERTICAL);
        ScrollView resultsScroll = new ScrollView(this);
        resultsScroll.addView(results);
        body.addView(resultsScroll, new LinearLayout.LayoutParams(-1, dp(320)));
        field.addTextChangedListener(new TextWatcher() {
            @Override public void beforeTextChanged(CharSequence s, int a, int b, int c) { }

            @Override public void onTextChanged(CharSequence s, int a, int b, int c) { }

            @Override public void afterTextChanged(Editable s) { scheduleSearch(s.toString(), hint, results); }
        });
        field.setOnEditorActionListener((v, action, e) -> {
            if (action == EditorInfo.IME_ACTION_SEARCH) { scheduleSearch(field.getText().toString(), hint, results); return true; }
            return false;
        });
        sheet.onDismiss(() -> { searchSeq++; if (pendingSearch != null) main.removeCallbacks(pendingSearch); });
        sheet.show();
        field.requestFocus();
    }

    private void scheduleSearch(String text, TextView hint, LinearLayout results) {
        if (pendingSearch != null) main.removeCallbacks(pendingSearch);
        final String query = text == null ? "" : text.trim();
        final int seq = ++searchSeq;
        if (query.length() < 2) {
            results.removeAllViews();
            hint.setText("Type a title.");
            return;
        }
        pendingSearch = () -> {
            hint.setText("Searching");
            searcher.execute(() -> {
                String error = null;
                List<AdminModel.Row> rows = null;
                try {
                    PayloadReady.Answer ready = PayloadReady.await(MEDIA_PORT);
                    if (!ready.ready()) error = "Search is not ready yet. Try again in a moment.";
                    else rows = AdminModel.rows(new JSONObject(PayloadPort.named(MEDIA_PORT).call(
                            new JSONObject().put("op", "search").put("query", query).toString(), SEARCH_WAIT_MS)));
                } catch (Throwable failed) {
                    error = "Could not search. Check that home is reachable.";
                }
                final String e = error;
                final List<AdminModel.Row> found = rows;
                main.post(() -> {
                    if (seq != searchSeq || isFinishing() || isDestroyed()) return;
                    showRows(hint, results, e, found, query);
                });
            });
        };
        main.postDelayed(pendingSearch, SEARCH_DEBOUNCE_MS);
    }

    private void showRows(TextView hint, LinearLayout results, String error, List<AdminModel.Row> rows, String query) {
        results.removeAllViews();
        if (error != null) {
            hint.setText(error);
            return;
        }
        if (rows == null || rows.isEmpty()) {
            hint.setText("No books found for “" + query + "”.");
            return;
        }
        hint.setText(rows.size() == 1 ? "1 book" : rows.size() + " books");
        for (AdminModel.Row row : rows) {
            ListItem item = new ListItem(this, t).headline(row.title);
            item.leading(coverTile(row.art, dp(56), dev.daysidestation.dayside.shellkit.R.drawable.dayside_ic_book, Radius.SMALL), 56);
            String more = AdminModel.supporting(row, rows);
            if (!more.isEmpty()) item.supporting(more, 1);
            item.describe(row.title + (more.isEmpty() ? "" : ", " + more) + ". Map this tag to it");
            item.onClick(() -> {
                if (sheet != null) sheet.dismiss();
                pickedArt = row.art;
                change("map", row.contentId);
            });
            results.addView(item, new LinearLayout.LayoutParams(-1, -2));
        }
    }

    // --- the change ---

    /** One change to the tag, off the main thread: the payload posts it, and asks for a fingerprint where home does. */
    private void change(String action, String contentId) {
        if (busy) return;
        busy = true;
        busyChanged();
        say("map".equals(action) ? "Saving" : "Removing");
        final String uid = model.uid;
        worker.execute(() -> {
            JSONObject answer = null;
            try {
                PayloadReady.Answer ready = PayloadReady.await(NFC_PORT);
                if (ready.ready()) {
                    JSONObject request = new JSONObject().put("op", "admin").put("action", action).put("uid", uid)
                            .put("lockState", locked() ? "locked" : "unlocked");
                    if (contentId != null) request.put("contentId", contentId);
                    answer = new JSONObject(PayloadPort.named(NFC_PORT).call(request.toString(), CHANGE_WAIT_MS));
                }
            } catch (Throwable failed) {
                answer = null;
            }
            final JSONObject result = answer;
            main.post(() -> after(uid, result));
        });
    }

    private void after(String forUid, JSONObject answer) {
        if (isFinishing() || isDestroyed()) return;
        busy = false;
        if (!forUid.equals(model.uid)) {
            // A different tag was tapped while this change was in flight: its screen is showing now.
            busyChanged();
            return;
        }
        String statusText = answer == null ? null : answer.optString("status", "failed");
        String message = answer == null ? "" : answer.optString("message", "");
        String problem = AdminModel.problem(answer == null || !answer.optBoolean("ok", false) ? null : statusText, message);
        JSONObject admin = answer == null ? null : answer.optJSONObject("admin");
        if (problem == null && admin != null) {
            model = AdminModel.of(admin, model.uid).withArtIfNone("mapped".equals(statusText) ? pickedArt : "");
            render();
            say("mapped".equals(statusText) ? "Mapped. A tap at home now plays it." : "Removed. The tag is unknown again.");
            return;
        }
        busyChanged();
        say(problem == null ? "Could not change the tag." : problem);
    }

    // --- helpers ---

    private boolean locked() {
        KeyguardManager km = (KeyguardManager) getSystemService(Context.KEYGUARD_SERVICE);
        return km != null && km.isKeyguardLocked();
    }

    private int dp(int dp) { return Space.px(this, dp); }

    private static JSONObject parse(String text) {
        try {
            return text == null ? null : new JSONObject(text);
        } catch (org.json.JSONException notJson) {
            return null;
        }
    }
}
