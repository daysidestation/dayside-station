package dev.daysidestation.dayside.cap.nfctap.shell;

import android.app.Activity;
import android.app.AlertDialog;
import android.app.KeyguardManager;
import android.content.Context;
import android.content.Intent;
import android.content.DialogInterface;
import java.util.function.BooleanSupplier;
import java.util.function.Consumer;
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
import android.view.inputmethod.InputMethodManager;
import android.widget.EditText;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;

import dev.daysidestation.dayside.api.PayloadPort;
import dev.daysidestation.dayside.shellkit.BottomSheet;
import dev.daysidestation.dayside.shellkit.Buttons;
import dev.daysidestation.dayside.shellkit.DaysideTheme;
import dev.daysidestation.dayside.shellkit.EmptyState;
import dev.daysidestation.dayside.shellkit.PictureTile;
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
import dev.daysidestation.dayside.shellkit.TileGrid;
import dev.daysidestation.dayside.shellkit.PayloadReady;
import dev.daysidestation.dayside.shellkit.ShellStart;
import dev.daysidestation.dayside.shellkit.Space;
import dev.daysidestation.dayside.shellkit.WindowClass;

import org.json.JSONObject;

import java.util.List;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/** Read-only tag inspection until the user explicitly confirms an edit or action. */
public final class AdminActivity extends Activity {
    static final String EXTRA_UID = "uid";
    static final String EXTRA_ADMIN = "admin";
    static final String EXTRA_TAG_INTENT = "tagIntent";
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
    private Intent tagIntent;
    private LinearLayout page, historyRows;
    private TextView status;
    private boolean busy;
    private BottomSheet sheet;
    private int searchSeq;
    /** The cover of the search row just picked: shown when home's answer carries none. */
    private String pickedArt = "";
    private String reloadMessage = "";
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
        select(getIntent());
    }

    private final ManagerReader reader = new ManagerReader();
    private final TagManagerModel selection = new TagManagerModel();
    private AlertDialog dialog;
    private JSONObject detail;
    private int token;

    @Override protected void onResume() {
        super.onResume();
        reader.start(this, uid -> select(new Intent(this, AdminActivity.class)
                .putExtra(EXTRA_UID, uid).putExtra(EXTRA_TAG_INTENT, reader.original)));
    }

    @Override protected void onPause() { reader.stop(); super.onPause(); }
    @Override protected void onStop() { reader.leave(); super.onStop(); }

    @Override protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        select(intent);
    }

    private void select(Intent intent) {
        reloadMessage = "";
        setIntent(intent);
        String uid = intent.getStringExtra(EXTRA_UID);
        if (uid == null || uid.isEmpty()) { finish(); return; }
        int generation = token = selection.select(uid);
        BottomSheet.dismissAll(this);
        if (dialog != null) dialog.dismiss();
        ++searchSeq;
        if (pendingSearch != null) main.removeCallbacks(pendingSearch);
        model = AdminModel.of(null, uid);
        detail = null;
        sheet = null;
        pickedHere = null;
        pickedArt = "";
        splitPlay = null;
        playBox = null;
        busy = false;
        tagIntent = intent.getParcelableExtra(EXTRA_TAG_INTENT);
        JSONObject preview = parse(intent.getStringExtra(EXTRA_ADMIN));
        intent.removeExtra(EXTRA_ADMIN);
        if (preview != null && preview.has("revision") && preview.has("kind") && preview.has("history") && uid.equals(preview.optString("uid"))) {
            showDetail(uid, preview);
            // The server records preview use after constructing its reply. Refresh only
            // history, without replacing a revision or choices under an open editor.
            AdminModel shown = model;
            worker.execute(() -> {
                JSONObject answer = TagManagerActivity.read(uid);
                JSONObject latest = answer == null || !answer.optBoolean("ok") ? null : answer.optJSONObject("admin");
                main.post(() -> {
                    if (isDestroyed() || isFinishing() || shown != model || !selection.current(generation, uid)) return;
                    if (latest != null && uid.equals(latest.optString("uid"))) showHistory(AdminModel.fromDetail(latest));
                });
            });
            return;
        }
        busy = true;
        page.removeAllViews();
        page.addView(new EmptyState(this, t, dev.daysidestation.dayside.shellkit.R.drawable.dayside_ic_nfc, "Reading tag…", null, null));
        status = null;
        ShellStart.ensure(this);
        worker.execute(() -> {
            JSONObject answer = TagManagerActivity.read(uid);
            main.post(() -> {
                if (isDestroyed() || isFinishing() || !selection.current(generation, uid)) return;
                JSONObject admin = answer == null || !answer.optBoolean("ok") ? null : answer.optJSONObject("admin");
                if (admin != null && "admin".equals(answer.optString("status")) && uid.equals(admin.optString("uid"))) {
                    showDetail(uid, admin);
                } else {
                    busy = false;
                    page.removeAllViews();
                    page.addView(new EmptyState(this, t, dev.daysidestation.dayside.shellkit.R.drawable.dayside_ic_nfc, (reloadMessage.isEmpty() ? "" : reloadMessage + "\n") + TagManagerModel.readError(answer),
                            "Try again", () -> { if (selection.current(generation, uid)) select(intent); }));
                    addHandoff();
                }
            });
        });
    }

    private void showDetail(String uid, JSONObject admin) {
        busy = false;
        detail = admin;
        model = AdminModel.fromDetail(admin);
        if (!model.contentId.isEmpty()) model = model.withArtIfNone(pickedArt);
        pickedArt = "";
        render();
        say(reloadMessage);
        reloadMessage = "";
    }

    @Override protected void onDestroy() {
        BottomSheet.dismissAll(this);
        if (dialog != null) dialog.dismiss();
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
        boolean person = "person".equals(model.kind);
        boolean media = !model.contentId.isEmpty();
        String name = model.mapped ? model.title : model.note.isEmpty() && !"Unassigned".equals(model.title) && !model.title.isEmpty() ? model.title : "New tag";
        // The card's own name says which one it is; the last characters only stand in for a missing name.
        String line = media && !model.credit.isEmpty() ? model.credit : model.note.isEmpty() ? "Tag " + model.tail() : model.note;
        TextView headline = t.text(this, name, Type.HEADLINE, t.ink, true);
        headline.setMaxLines(3);
        headline.setEllipsize(android.text.TextUtils.TruncateAt.END);
        if (android.os.Build.VERSION.SDK_INT >= 28) headline.setAccessibilityHeading(true);
        TextView support = t.text(this, line, Type.BODY, t.inkMuted, false);
        if (media) {
            int side = Math.min(dp(260), getResources().getDisplayMetrics().widthPixels - dp(Space.L) * 2);
            LinearLayout.LayoutParams coverLp = new LinearLayout.LayoutParams(side, side);
            coverLp.gravity = Gravity.CENTER_HORIZONTAL;
            coverLp.topMargin = dp(Space.M);
            page.addView(coverTile(model.art, side, dev.daysidestation.dayside.shellkit.R.drawable.dayside_ic_play, Radius.MEDIUM), coverLp);
            headline.setGravity(Gravity.CENTER_HORIZONTAL);
            support.setGravity(Gravity.CENTER_HORIZONTAL);
            page.addView(headline, full(Space.L));
            page.addView(support, full(Space.XS));
        } else {
            LinearLayout top = new LinearLayout(this);
            top.setGravity(Gravity.CENTER_VERTICAL);
            View picture = person ? face(model.art, dp(88), false)
                    : coverTile("", dp(72), model.mapped ? dev.daysidestation.dayside.shellkit.R.drawable.dayside_ic_open : dev.daysidestation.dayside.shellkit.R.drawable.dayside_ic_nfc, Radius.MEDIUM);
            int side = dp(person ? 88 : 72);
            LinearLayout.LayoutParams pictureLp = new LinearLayout.LayoutParams(side, side);
            pictureLp.setMarginEnd(dp(Space.L));
            top.addView(picture, pictureLp);
            LinearLayout words = new LinearLayout(this);
            words.setOrientation(LinearLayout.VERTICAL);
            words.addView(headline);
            words.addView(support);
            top.addView(words, new LinearLayout.LayoutParams(0, -2, 1));
            page.addView(top, full(Space.L));
        }

        // The result line sits above the buttons, away from the finger that just tapped one.
        status = t.text(this, "", Type.BODY, t.inkMuted, false);
        if (media) status.setGravity(Gravity.CENTER);
        status.setVisibility(View.GONE);
        status.setAccessibilityLiveRegion(View.ACCESSIBILITY_LIVE_REGION_POLITE);
        page.addView(status, full(Space.M));

        if (!model.contentId.isEmpty()) {
            AdminModel shown = model;
            splitPlay = new SplitPlayButton(splitHost, PlayWords.of("Play"),
                    dev.daysidestation.dayside.shellkit.R.drawable.dayside_ic_play, dev.daysidestation.dayside.shellkit.R.drawable.dayside_ic_shuffle,
                    true, true, (to, shuffle) -> { if (shown == model) play(to, shuffle); });
            playSettings = null;
            playBox = splitPlay.build();
            page.addView(playBox, full(Space.L));
        } else if (person) {
            List<String[]> effects = model.readerActions();
            if (!effects.isEmpty()) {
                section("When it\u2019s tapped");
                LinearLayout card = card();
                for (String[] effect : effects) card.addView(fact(effect[0], effect[1], ""));
                page.addView(card, full(Space.S));
            }
        } else if (model.mapped) {
            section("When it\u2019s tapped");
            LinearLayout card = card();
            card.addView(new ListItem(this, t).passive().headline(model.effects()).headlineStyle(Type.BODY, false));
            page.addView(card, full(Space.S));
            if (model.canRun) {
                TextView run = Buttons.filled(this, "Run it now");
                AdminModel shown = model;
                run.setOnClickListener(v -> { if (!busy && shown == model) confirm("run", null, "Run it now?", model.effects(), "Run", ""); });
                page.addView(run, full(Space.L));
            }
        }
        if (model.canMap && !model.mapped) {
            section("What should it do?");
            LinearLayout card = card();
            for (int i = 0; i < KINDS.length; i++) {
                int choice = i;
                AdminModel shown = model;
                ListItem row = new ListItem(this, t).leadingIcon(KIND_ICONS[i]).headline(KINDS[i]).supporting(KIND_WORDS[i], 1);
                dev.daysidestation.dayside.shellkit.UiTelemetry.tag(row, "nfc_admin.kind");
                row.onClick(() -> { if (!busy && shown == model) choose(choice); });
                card.addView(row);
            }
            page.addView(card, full(Space.S));
        } else if (model.canMap || model.canRemove) {
            TextView change = Buttons.text(this, "Change");
            change.setBackground(t.pressable(t.round(t.surfaceVariant, Radius.SMALL)));
            AdminModel shown = model;
            change.setOnClickListener(v -> { if (!busy && shown == model) chooseKind(); });
            page.addView(change, full(media || model.canRun ? Space.S : Space.L));
        } else describe("This tag can\u2019t be changed from here.");
        historyRows = new LinearLayout(this);
        historyRows.setOrientation(LinearLayout.VERTICAL);
        page.addView(historyRows, full(0));
        showHistory(model);
        addHandoff();
        busyChanged();
    }

    private static final int HISTORY_FIRST = 6;

    private void showHistory(AdminModel source) { showHistory(source.history(), HISTORY_FIRST); }

    /** Where and when, by day. A tap that worked needs no comment. */
    private void showHistory(List<AdminModel.Tap> taps, int most) {
        historyRows.removeAllViews();
        if (taps.isEmpty()) return;
        long now = System.currentTimeMillis();
        java.text.DateFormat clock = android.text.format.DateFormat.getTimeFormat(this);
        String day = "";
        LinearLayout card = null;
        for (int i = 0; i < Math.min(most, taps.size()); i++) {
            AdminModel.Tap tap = taps.get(i);
            String on = NfcWords.day(tap.atMs, now, java.time.ZoneId.systemDefault(), java.util.Locale.getDefault());
            if (!on.equals(day)) {
                historyRows.addView(sectionTitle(on), full(Space.XL));
                historyRows.addView(card = card(), full(Space.S));
                day = on;
            }
            card.addView(fact(tap.place, clock.format(new java.util.Date(tap.atMs)), tap.trouble));
        }
        if (taps.size() > most) {
            TextView all = Buttons.text(this, "Show all " + taps.size());
            all.setOnClickListener(v -> showHistory(taps, Integer.MAX_VALUE));
            historyRows.addView(all, full(Space.S));
        }
    }

    private TextView sectionTitle(String words) {
        TextView title = t.text(this, words, Type.LABEL, t.inkMuted, true);
        if (android.os.Build.VERSION.SDK_INT >= 28) title.setAccessibilityHeading(true);
        return title;
    }

    private void section(String words) { page.addView(sectionTitle(words), full(Space.XL)); }

    /** A filled card that holds rows. */
    private LinearLayout card() {
        LinearLayout card = new LinearLayout(this);
        card.setOrientation(LinearLayout.VERTICAL);
        card.setBackground(t.round(t.surface, Radius.MEDIUM));
        card.setClipToOutline(true);
        return card;
    }

    /** One line to read: a name at the start, its value at the end, and what went wrong under it. */
    private ListItem fact(String name, String value, String trouble) {
        TextView end = t.text(this, value, Type.BODY, t.inkMuted, false);
        end.setMaxLines(1);
        ListItem row = new ListItem(this, t).passive().headline(name).headlineStyle(Type.BODY, false).trailing(end);
        if (!trouble.isEmpty()) {
            row.supporting(trouble, 1);
            row.supportingView().setTextColor(t.danger);
        }
        return row.describe(name + ", " + value + (trouble.isEmpty() ? "" : ", " + trouble));
    }

    private void describe(String message) {
        page.addView(t.text(this, message, Type.BODY, t.inkMuted, false), full(Space.L));
    }

    private static final String[] KINDS = {"Media", "Person", "Action"};
    private static final String[] KIND_WORDS = {"Plays a book, album or show", "Says who is tapping", "Runs a scene, opens a page and more"};
    private static final int[] KIND_ICONS = { dev.daysidestation.dayside.shellkit.R.drawable.dayside_ic_play, dev.daysidestation.dayside.shellkit.R.drawable.dayside_ic_person, dev.daysidestation.dayside.shellkit.R.drawable.dayside_ic_open };

    /** Everything that changes the tag, in one sheet. */
    private void chooseKind() {
        AdminModel shown = model;
        dev.daysidestation.dayside.shellkit.ItemSheet change = dev.daysidestation.dayside.shellkit.ItemSheet.of(this, "nfc_admin")
                .heading("Change this tag", null);
        if (model.canMap) for (int i = 0; i < KINDS.length; i++) {
            int choice = i;
            change.row(KIND_ICONS[i], KINDS[i], KIND_WORDS[i], () -> { if (model == shown && !busy) choose(choice); });
        }
        if (model.canRemove) change.destructive(dev.daysidestation.dayside.shellkit.R.drawable.dayside_ic_remove_circle, "Clear this tag", () -> {
            if (model == shown && !busy) confirm("remove", null, "Clear this tag?", "Now: " + model.effects() + "\n\nIt will do nothing until you set it up again.", "Clear", "");
        });
        change.show();
    }

    private void choose(int which) {
        if (which == 0) openSearch(null);
        else if (which == 1) choosePerson();
        else openTriggerEditor();
    }

    /** Whose tag is this: the household's faces, with a check on the person it already belongs to. */
    private void choosePerson() {
        List<AdminModel.Person> people = model.people();
        if (people.isEmpty()) { say("No household members available."); return; }
        if (busy || (sheet != null && sheet.showing())) return;
        BottomSheet picker = sheet = new BottomSheet(this);
        AdminModel shown = model;
        TextView heading = t.text(this, "Whose tag is this?", Type.TITLE, t.ink, true);
        heading.setPadding(dp(Space.L), dp(Space.S), dp(Space.L), dp(Space.S));
        if (android.os.Build.VERSION.SDK_INT >= 28) heading.setAccessibilityHeading(true);
        picker.body().addView(heading);
        TileGrid list = new TileGrid(this);
        list.setPadding(dp(Space.M), 0, dp(Space.M), dp(Space.M));
        for (AdminModel.Person person : people) {
            boolean current = person.id.equals(model.personId);
            ListItem item = new ListItem(this, t).headline(person.name).headlineStyle(Type.BODY, true)
                    .leading(face(person.art, dp(48), current), 48);
            if (!person.note.isEmpty()) item.supporting(person.note, 1);
            item.setPaddingRelative(dp(Space.M), dp(Space.M), dp(Space.S), dp(Space.M));
            item.setBackground(t.pressable(t.round(t.surfaceVariant, Radius.MEDIUM)));
            item.describe(person.name + (current ? ", has this tag now" : ""));
            dev.daysidestation.dayside.shellkit.UiTelemetry.tag(item, "nfc_admin.person");
            item.onClick(() -> {
                if (busy || model != shown || !picker.showing()) return;
                picker.dismiss();
                if (current) return;
                try {
                    review("person", new JSONObject().put("personId", person.id), person.name, "");
                } catch (org.json.JSONException | IllegalArgumentException invalid) { say("Choose a current household member."); }
            });
            android.widget.FrameLayout cell = new android.widget.FrameLayout(this);
            cell.setPadding(dp(Space.XS), dp(Space.XS), dp(Space.XS), dp(Space.XS));
            cell.addView(item, new android.widget.FrameLayout.LayoutParams(-1, -1));
            list.addView(cell);
        }
        ScrollView scroll = new ScrollView(this);
        scroll.addView(list);
        // As tall as the household needs; a big one scrolls.
        int most = getResources().getDisplayMetrics().heightPixels * 3 / 5;
        list.measure(View.MeasureSpec.makeMeasureSpec(getResources().getDisplayMetrics().widthPixels, View.MeasureSpec.EXACTLY),
                View.MeasureSpec.makeMeasureSpec(0, View.MeasureSpec.UNSPECIFIED));
        picker.body().addView(scroll, new LinearLayout.LayoutParams(-1, Math.min(most, list.getMeasuredHeight())));
        picker.show();
    }

    /** A round photo of a person, with a check on its edge for the one chosen now (the name keeps its room). */
    private View face(String url, int sidePx, boolean chosen) {
        View face = coverTile(url, sidePx, dev.daysidestation.dayside.shellkit.R.drawable.dayside_ic_person, Radius.LARGE);
        face.setOutlineProvider(new android.view.ViewOutlineProvider() {
            @Override public void getOutline(View view, android.graphics.Outline outline) {
                outline.setOval(0, 0, view.getWidth(), view.getHeight());
            }
        });
        if (!chosen) return face;
        android.widget.FrameLayout both = new android.widget.FrameLayout(this);
        both.addView(face, new android.widget.FrameLayout.LayoutParams(-1, -1));
        android.widget.ImageView check = new android.widget.ImageView(this);
        check.setImageResource(dev.daysidestation.dayside.shellkit.R.drawable.dayside_ic_check);
        check.setImageTintList(android.content.res.ColorStateList.valueOf(t.onPrimary));
        check.setBackground(DaysideTheme.round(t.primary, dp(10)));
        check.setPadding(dp(3), dp(3), dp(3), dp(3));
        both.addView(check, new android.widget.FrameLayout.LayoutParams(dp(20), dp(20), Gravity.BOTTOM | Gravity.END));
        return both;
    }

    private void addHandoff() {
        if (tagIntent == null) return;
        View external = quietAction("Open with another app", dev.daysidestation.dayside.shellkit.R.drawable.dayside_ic_open, t.inkMuted);
        external.setOnClickListener(v -> openWithAnotherApp());
        page.addView(external, full(Space.S));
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
        dev.daysidestation.dayside.shellkit.UiTelemetry.tag(row, "nfc_admin.option");
        return row;
    }

    private void openWithAnotherApp() {
        if (busy) return;
        if (TagHandoff.open(this, tagIntent)) finish();
        else say("No other app can open this tag");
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
        if (status == null) return;
        status.setText(text == null ? "" : text);
        status.setVisibility(text == null || text.isEmpty() ? View.GONE : View.VISIBLE);
    }

    private void busyChanged() {
        for (int i = 0; i < page.getChildCount(); i++) {
            View v = page.getChildAt(i);
            if (v == playBox) playBox.setAlpha(busy ? Buttons.DISABLED_ALPHA : 1f);
            else if (v instanceof TextView && v.isClickable()) Buttons.enable(v, !busy);
            else if (v instanceof LinearLayout && v != historyRows) {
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
        if (android.os.Build.VERSION.SDK_INT >= 28) heading.setAccessibilityHeading(true);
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
        if (busy || model == null || model.contentId.isEmpty()) return;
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

    private void review(String kind, JSONObject fields, String label, String art) throws org.json.JSONException {
        JSONObject assignment = TagAssignmentEditor.build(kind, fields);
        String next;
        if ("person".equals(kind)) next = label;
        else if ("content".equals(kind)) next = "Play " + label;
        else if ("ambience".equals(fields.optString("action"))) next = new AmbienceDraft(model.ambienceRooms, fields).summary();
        else next = TagAssignmentEditor.summary(assignment.getJSONObject("trigger")) + (label.isEmpty() ? "" : "\n" + label);
        String title = "person".equals(kind) ? "Give this tag to " + label + "?" : model.mapped ? "Change this tag?" : "Set up this tag?";
        confirm("save", assignment, title, model.mapped ? "Now: " + model.effects() + "\nNew: " + next : next, "Save", art);
    }

    private void confirm(String action, JSONObject assignment, String title, String message, String label, String art) {
        if (busy || model == null) return;
        AdminModel shown = model;
        DialogInterface.OnClickListener buttons = confirmationButtons(shown, action, assignment,
                () -> !busy && model == shown && !isDestroyed() && !isFinishing(),
                request -> change(request, art), () -> say("Could not prepare the request."));
        dialog = new AlertDialog.Builder(this, DaysideTheme.alert()).setTitle(title)
                .setMessage(message).setNegativeButton("Cancel", buttons)
                .setPositiveButton(label, buttons).show();
    }

    static DialogInterface.OnClickListener confirmationButtons(AdminModel shown, String action, JSONObject assignment,
            BooleanSupplier current, Consumer<JSONObject> send, Runnable invalid) {
        return (dialog, button) -> {
            if (button != DialogInterface.BUTTON_POSITIVE || !current.getAsBoolean()) return;
            try {
                JSONObject request = shown.command(action, assignment, true);
                if (request != null) send.accept(request);
            } catch (org.json.JSONException e) { invalid.run(); }
        };
    }

    private void openTriggerEditor() {
        if (busy || !model.canMap || (sheet != null && sheet.showing())) return;
        BottomSheet editor = sheet = new BottomSheet(this);
        LinearLayout body = editor.body();
        TextView heading = t.text(this, model.triggerAction.isEmpty() ? "Map to a trigger" : "Change trigger", Type.TITLE, t.ink, true);
        heading.setPadding(dp(Space.L), dp(Space.S), dp(Space.L), dp(Space.S));
        body.addView(heading);
        final String[] action = {model.triggerAction.isEmpty() ? "play" : model.triggerAction};
        final String[] target = {model.target};
        final String[] targetName = {model.targetName};
        LinearLayout form = new LinearLayout(this);
        form.setOrientation(LinearLayout.VERTICAL);
        body.addView(form);
        TextView editorStatus = t.text(this, "", Type.LABEL, t.inkMuted, false);
        editorStatus.setPadding(dp(Space.L), dp(Space.S), dp(Space.L), dp(Space.S));
        body.addView(editorStatus);
        AmbienceDraft ambience = new AmbienceDraft(model.ambienceRooms, model.trigger);
        EditText[] pathDraft = new EditText[1];
        Runnable[] render = new Runnable[1];
        render[0] = () -> {
            if (sheet != editor) return;
            editorStatus.setText("");
            form.removeAllViews();
            View type = quietAction("Type: " + TagAssignmentEditor.label(action[0]), dev.daysidestation.dayside.shellkit.R.drawable.dayside_ic_open, t.inkMuted);
            type.setOnClickListener(v -> chooseTriggerType(action, render[0]));
            form.addView(type, full(0));
            if ("ambience".equals(action[0])) {
                ambienceChoice(form, "Room", ambience.roomOptions(), ambience.room, ambience::selectRoom, render[0]);
                ambienceChoice(form, "Level", ambience.levelOptions(), ambience.level, ambience::selectLevel, render[0]);
                java.util.Map<String,String> themes = ambience.themeOptions();
                if ((!themes.isEmpty() && !themes.containsKey("")) || themes.size() > 1 || !ambience.theme.isEmpty())
                    ambienceChoice(form, "Theme", themes, ambience.theme, ambience::selectTheme, render[0]);
                TextView save = Buttons.filled(this, "Save trigger");
                try { ambience.fields(); }
                catch (Exception invalid) { save.setEnabled(false); editorStatus.setText(invalid.getMessage()); }
                save.setOnClickListener(v -> {
                    if (sheet != editor || !editor.showing()) return;
                    try {
                        review("action", ambience.fields(), "", "");
                        editor.dismiss();
                    } catch (org.json.JSONException | IllegalArgumentException invalid) {
                        editorStatus.setText(invalid.getMessage());
                    }
                });
                form.addView(save, full(Space.S));
                return;
            }
            if (usesTarget(action[0])) {
                View room = quietAction(targetName[0].isEmpty() ? "Choose a room" : "Room: " + targetName[0],
                        dev.daysidestation.dayside.shellkit.R.drawable.dayside_ic_play, t.inkMuted);
                room.setOnClickListener(v -> chooseTarget(target, targetName, render[0]));
                form.addView(room, full(0));
            }
            if (isPlayback(action[0])) {
                TextView choose = Buttons.filled(this, "Choose content");
                choose.setOnClickListener(v -> {
                    if (target[0].isEmpty()) { editorStatus.setText("Choose a room first"); return; }
                    if (sheet != editor || !editor.showing()) return;
                    JSONObject trigger = triggerWith(action[0], target[0]);
                    editor.dismiss();
                    openSearch(trigger);
                });
                form.addView(choose, full(Space.S));
                return;
            }
            java.util.Map<String, EditText> fields = new java.util.HashMap<>();
            if ("scene".equals(action[0])) fields.put("scene", editorInput(form, "Scene (scene.movie_night)", "scene"));
            if ("ha-service".equals(action[0])) {
                fields.put("service", editorInput(form, "Service (light.turn_on)", "service"));
                fields.put("entity", editorInput(form, "Entity (optional)", "entity"));
                fields.put("data", editorInput(form, "Data JSON (optional)", "data"));
            }
            if ("open".equals(action[0])) {
                EditText path = editorInput(form, "Path (/weather)", "path");
                if (pathDraft[0] != null) path.setText(pathDraft[0].getText());
                pathDraft[0] = path;
                fields.put("path", path);
            }
            if ("script".equals(action[0])) {
                fields.put("endpoint", editorInput(form, "Endpoint id", "endpoint"));
                fields.put("params", editorInput(form, "Parameters JSON (optional)", "params"));
            }
            TextView save = Buttons.filled(this, "Save trigger");
            save.setOnClickListener(v -> {
                if (sheet != editor || !editor.showing()) return;
                JSONObject trigger = triggerWith(action[0], target[0]);
                try {
                    for (java.util.Map.Entry<String, EditText> entry : fields.entrySet()) {
                        String value = entry.getValue().getText().toString().trim();
                        if (value.isEmpty()) continue;
                        if ("data".equals(entry.getKey()) || "params".equals(entry.getKey())) {
                            org.json.JSONTokener json = new org.json.JSONTokener(value);
                            Object parsed = json.nextValue();
                            if (!(parsed instanceof JSONObject) || json.nextClean() != 0)
                                throw new IllegalArgumentException("Enter one JSON object.");
                            trigger.put(entry.getKey(), parsed);
                        } else {
                            trigger.put(entry.getKey(), value);
                        }
                    }
                    review("action", trigger, "", "");
                    editor.dismiss();
                } catch (IllegalArgumentException invalid) {
                    editorStatus.setText(invalid.getMessage());
                } catch (org.json.JSONException invalid) {
                    editorStatus.setText("JSON data must be an object");
                }
            });
            form.addView(save, full(Space.S));
        };
        TextView cancel = Buttons.text(this, "Cancel");
        cancel.setOnClickListener(v -> editor.dismiss());
        LinearLayout.LayoutParams cancelLp = new LinearLayout.LayoutParams(-1, -2);
        cancelLp.setMargins(dp(Space.L), 0, dp(Space.L), dp(Space.S));
        body.addView(cancel, cancelLp);
        render[0].run();
        sheet.show();
    }

    private void ambienceChoice(LinearLayout form, String title, java.util.Map<String,String> options,
                                String selected, java.util.function.Consumer<String> choose, Runnable render) {
        String value = options.getOrDefault(selected, selected.isEmpty() ? "Choose" : "Unavailable");
        View control = quietAction(title + ": " + value,
                dev.daysidestation.dayside.shellkit.R.drawable.dayside_ic_open, t.inkMuted);
        control.setEnabled(!options.isEmpty());
        String[] ids = options.keySet().toArray(new String[0]);
        String[] labels = options.values().toArray(new String[0]);
        control.setOnClickListener(v -> dialog = new AlertDialog.Builder(this, DaysideTheme.alert())
                .setTitle(title).setItems(labels, (d, i) -> { choose.accept(ids[i]); render.run(); }).show());
        form.addView(control, full(0));
    }

    private void chooseTriggerType(String[] action, Runnable render) {
        String[] ids = model.ambienceRooms.length() == 0
                ? new String[]{"play", "play-next", "queue", "scene", "ha-service", "open", "clear", "script"}
                : new String[]{"ambience", "play", "play-next", "queue", "scene", "ha-service", "open", "clear", "script"};
        String[] labels = new String[ids.length];
        for (int i = 0; i < ids.length; i++) labels[i] = TagAssignmentEditor.label(ids[i]);
        dialog = new AlertDialog.Builder(this, DaysideTheme.alert()).setTitle("Trigger type")
                .setItems(labels, (dialog, which) -> { action[0] = ids[which]; render.run(); }).show();
    }

    private void chooseTarget(String[] target, String[] targetName, Runnable render) {
        java.util.List<TargetPicker.Target> targets = new java.util.ArrayList<>(TargetPicker.cachedScreens(
                getSharedPreferences("dayside.home", MODE_PRIVATE).getString("screens", "")));
        TargetPicker.show(this, t, "Choose a room", targets, target[0], "", media, main,
                (id, name, snapshot) -> { target[0] = id; targetName[0] = name; render.run(); });
    }

    private EditText editorInput(LinearLayout form, String hint, String key) {
        EditText input = new EditText(this);
        t.style(input, Type.BODY, t.ink, false);
        input.setHint(hint);
        input.setHintTextColor(t.inkMuted);
        input.setSingleLine(true);
        input.setText(model.trigger == null ? "" : model.trigger.optString(key, ""));
        input.setBackground(t.round(t.surfaceVariant, Radius.SMALL));
        input.setPadding(dp(Space.L), 0, dp(Space.L), 0);
        input.setMinHeight(dp(Buttons.TEXT_DP));
        LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(-1, -2);
        lp.setMargins(dp(Space.L), dp(Space.S), dp(Space.L), 0);
        form.addView(input, lp);
        return input;
    }

    private static boolean isPlayback(String action) {
        return "play".equals(action) || "queue".equals(action) || "play-next".equals(action);
    }

    private static boolean usesTarget(String action) {
        return isPlayback(action) || "open".equals(action) || "clear".equals(action);
    }

    private static JSONObject triggerWith(String action, String target) {
        try {
            JSONObject trigger = new JSONObject().put("action", action);
            if (usesTarget(action)) trigger.put("target", target);
            return trigger;
        } catch (org.json.JSONException impossible) { throw new IllegalStateException(impossible); }
    }

    // --- Map: the search sheet ---

    private void openSearch(JSONObject pendingTrigger) {
        if (busy || !model.canMap || (sheet != null && sheet.showing())) return;
        BottomSheet editor = sheet = new BottomSheet(this);
        LinearLayout body = editor.body();
        TextView heading = t.text(this, pendingTrigger != null ? "Choose content for the trigger" : (model.mapped ? "Change content" : "Map to content"), Type.TITLE, t.ink, true);
        heading.setPadding(dp(Space.L), dp(Space.S), dp(Space.L), dp(Space.S));
        body.addView(heading);
        EditText field = new EditText(this);
        t.style(field, Type.BODY, t.ink, false);
        field.setHint("Search your library");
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
        TextView hint = t.text(this, "", Type.LABEL, t.inkMuted, false);
        hint.setPadding(dp(Space.L), dp(Space.S), dp(Space.L), dp(Space.S));
        hint.setGravity(Gravity.CENTER_VERTICAL);
        hint.setVisibility(View.GONE);
        body.addView(hint);
        LinearLayout results = new LinearLayout(this);
        results.setOrientation(LinearLayout.VERTICAL);
        ScrollView resultsScroll = new ScrollView(this);
        resultsScroll.addView(results);
        resultsScroll.setVisibility(View.GONE);
        body.addView(resultsScroll, new LinearLayout.LayoutParams(-1, -2));
        TextView cancel = Buttons.text(this, "Cancel");
        cancel.setOnClickListener(v -> editor.dismiss());
        LinearLayout.LayoutParams cancelLp = new LinearLayout.LayoutParams(-1, -2);
        cancelLp.setMargins(dp(Space.L), 0, dp(Space.L), dp(Space.S));
        body.addView(cancel, cancelLp);
        field.addTextChangedListener(new TextWatcher() {
            @Override public void beforeTextChanged(CharSequence s, int a, int b, int c) { }

            @Override public void onTextChanged(CharSequence s, int a, int b, int c) { }

            @Override public void afterTextChanged(Editable s) { if (sheet == editor) scheduleSearch(pendingTrigger, s.toString(), hint, resultsScroll, results); }
        });
        field.setOnEditorActionListener((v, action, e) -> {
            if (sheet == editor && action == EditorInfo.IME_ACTION_SEARCH) { scheduleSearch(pendingTrigger, field.getText().toString(), hint, resultsScroll, results); return true; }
            return false;
        });
        editor.onDismiss(() -> {
            if (sheet != editor) return;
            searchSeq++;
            if (pendingSearch != null) main.removeCallbacks(pendingSearch);
        });
        sheet.show();
        field.requestFocus();
        field.post(() -> {
            InputMethodManager keyboard = (InputMethodManager) getSystemService(INPUT_METHOD_SERVICE);
            if (sheet == editor && editor.showing() && keyboard != null) keyboard.showSoftInput(field, InputMethodManager.SHOW_IMPLICIT);
        });
    }

    private void scheduleSearch(JSONObject pendingTrigger, String text, TextView hint, ScrollView resultsScroll, LinearLayout results) {
        if (pendingSearch != null) main.removeCallbacks(pendingSearch);
        final String query = text == null ? "" : text.trim();
        final int seq = ++searchSeq;
        resultsScroll.setVisibility(View.GONE);
        if (query.length() < 2) {
            results.removeAllViews();
            hint.setVisibility(View.GONE);
            resultsScroll.setVisibility(View.GONE);
            return;
        }
        pendingSearch = () -> {
            hint.setText("Searching your library");
            hint.setVisibility(View.VISIBLE);
            resultsScroll.setVisibility(View.GONE);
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
                    showRows(pendingTrigger, seq, hint, resultsScroll, results, e, found, query);
                });
            });
        };
        main.postDelayed(pendingSearch, SEARCH_DEBOUNCE_MS);
    }

    private void showRows(JSONObject pendingTrigger, int seq, TextView hint, ScrollView resultsScroll, LinearLayout results, String error, List<AdminModel.Row> rows, String query) {
        results.removeAllViews();
        hint.setVisibility(View.VISIBLE);
        if (error != null) {
            hint.setText(error);
            resultsScroll.setVisibility(View.GONE);
            return;
        }
        if (rows == null || rows.isEmpty()) {
            hint.setText("No content found for “" + query + "”.");
            resultsScroll.setVisibility(View.GONE);
            return;
        }
        hint.setText(rows.size() == 1 ? "1 result" : rows.size() + " results");
        resultsScroll.setVisibility(View.VISIBLE);
        resultsScroll.setLayoutParams(new LinearLayout.LayoutParams(-1, dp(Math.min(340, (rows.size() + 1) / 2 * 84))));
        int generation = token;
        String uid = model.uid;
        TileGrid grid = new TileGrid(this);
        for (AdminModel.Row row : rows) {
            String more = AdminModel.supporting(row, rows);
            PictureTile item = new PictureTile(this, t, dev.daysidestation.dayside.shellkit.R.drawable.dayside_ic_play, false, row.title, more);
            dev.daysidestation.dayside.shellkit.UiTelemetry.tag(item, "nfc_admin.media_result");
            item.setContentDescription(row.title + (more.isEmpty() ? "" : ", " + more) + ". Map this tag to it");
            if (!row.art.isEmpty()) try {
                art.execute(() -> {
                    android.graphics.Bitmap image = dev.daysidestation.dayside.shellkit.PlaylistArtwork.load(row.art, 192);
                    if (image != null) main.post(() -> { if (!isFinishing() && !isDestroyed()) item.picture(image); });
                });
            } catch (java.util.concurrent.RejectedExecutionException closing) { /* the screen is going away */ }
            item.setOnClickListener(v -> {
                if (busy || seq != searchSeq || !selection.current(generation, uid) || sheet == null || !sheet.showing()) return;
                try {
                    JSONObject fields = pendingTrigger == null ? new JSONObject() : pendingTrigger;
                    fields.put("contentId", row.contentId);
                    review(pendingTrigger == null ? "content" : "action", fields, row.title, pendingTrigger == null ? row.art : "");
                    sheet.dismiss();
                } catch (org.json.JSONException | IllegalArgumentException invalid) { hint.setText("Check the room and content selection."); }
            });
            grid.addView(item);
        }
        results.addView(grid, new LinearLayout.LayoutParams(-1, -2));
    }

    // --- the change ---

    private void change(JSONObject request, String art) {
        busy = true;
        busyChanged();
        String action = request.optString("action");
        pickedArt = art;
        say("run".equals(action) ? "Running…" : "save".equals(action) ? "Saving…" : "Removing…");
        final String uid = model.uid;
        final int generation = token;
        worker.execute(() -> {
            JSONObject answer = null;
            try {
                PayloadReady.Answer ready = PayloadReady.await(NFC_PORT);
                if (ready.ready()) {
                    request.put("lockState", locked() ? "locked" : "unlocked");
                    answer = new JSONObject(PayloadPort.named(NFC_PORT).call(request.toString(), CHANGE_WAIT_MS));
                }
            } catch (Throwable failed) {
                answer = null;
            }
            final JSONObject result = answer;
            main.post(() -> {
                if (selection.current(generation, uid)) after(uid, action, result);
            });
        });
    }

    private void after(String forUid, String action, JSONObject answer) {
        if (isFinishing() || isDestroyed()) return;
        busy = false;
        if (model == null || !forUid.equals(model.uid)) {
            // A different tag was tapped while this change was in flight: its screen is showing now.
            busyChanged();
            return;
        }
        String statusText = answer == null ? null : answer.optString("status", "failed");
        String message = answer == null ? "" : answer.optString("message", "");
        JSONObject admin = answer == null || !answer.optBoolean("ok") ? null : answer.optJSONObject("admin");
        if ("conflict".equals(statusText) || (answer != null && answer.optBoolean("refreshRequired"))) {
            reload("The assignment changed. Review the latest details and confirm again.");
            return;
        }
        if ("run".equals(action)) {
            if ("not_confirmed".equals(statusText)) message = "Action not confirmed.";
            if ("UNLOCK_REQUIRED".equals(statusText)) message = "Unlock the phone to run this action.";
            JSONObject response = answer == null ? null : answer.optJSONObject("response");
            if (response != null) message = (TagManagerModel.text(response, "title") + "\n" + TagManagerModel.text(response, "body")).trim();
            if (message.isEmpty()) message = "triggered".equals(statusText) ? "Action sent." :
                    "debounced".equals(statusText) ? "Already sent." : "Could not verify the action.";
            reload(message);
            return;
        }
        if ("admin".equals(statusText) && answer.optBoolean("ok") && admin != null && forUid.equals(admin.optString("uid"))) {
            getIntent().removeExtra(EXTRA_ADMIN);
            showDetail(forUid, admin);
            say("Saved.");
            return;
        }
        busyChanged();
        say(AdminModel.problem(statusText, message));
    }

    private void reload(String message) {
        select(getIntent());
        reloadMessage = message;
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
