package dev.daysidestation.dayside.shellkit;

import android.app.Activity;
import android.content.SharedPreferences;
import android.content.res.ColorStateList;
import android.os.Handler;
import android.text.TextUtils;
import android.util.Log;
import android.util.TypedValue;
import android.view.Gravity;
import android.view.View;
import android.widget.ImageView;
import android.widget.LinearLayout;
import android.widget.TextView;

import dev.daysidestation.dayside.shellkit.DaysideTheme.Type;

import org.json.JSONObject;

import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.ExecutorService;
import java.util.function.Consumer;

/**
 * The split play button (PlayButton's words, built as a view): one 52 dp pill that says WHAT, HOW and WHERE
 * before it is pressed. The left part: ▶ (⤮ when shuffled) and the headline of what plays next, then in 13 sp
 * at 75 % the time and the indicators of what is not the default ("5 min left · 2× · Audio"). A tap plays
 * exactly that ({@link Starter}, after the HOW choices reached home); a hold, or TalkBack's "Playback options",
 * opens HOW ({@link Host#how}). With a chip, the target chip on the right behind a 1 dp divider (20 % ink) on a
 * darker fill of the accent: the device's icon, its short name, ▾; its tap opens WHERE (the device picker). One
 * line always (PlayButton.fit, measured as drawn). Under it a 13 sp notice when a screen was passed over, or the
 * first-time hint.
 *
 * <p>One component for every page that plays: the library's detail pages (BrowseActivity) and the NFC tag admin
 * screen. The host supplies what differs (its theme, its prefs, the HOW sheet, what a play does) through
 * {@link Host}; where it plays (PlayButton.resolve over the page's pick, the controlled screen, the remembered
 * pick, ScreenMemory's last answer) and the check before a screen is played on live here.
 */
public final class SplitPlayButton {
    /** What the split button plays when its action is tapped: on {@code to}, shuffled or not. */
    public interface Starter { void start(PlayButton.Target to, boolean shuffle); }

    /** What the page that shows the button provides. */
    public interface Host {
        Activity activity();

        DaysideTheme theme();

        Handler main();

        /** One thread for screen questions (a screen's state, the screens list). */
        ExecutorService screenIo();

        /** The page's prefs: the last picked target is kept here ({@code play.target.*}). */
        SharedPreferences prefs();

        /** Home's screens and one screen's state, as the device picker asks them. */
        TargetPicker.Sessions sessions();

        /** A Browse opened for one screen: its target id and name ("" for none: it plays where the chip says). */
        String scopedTarget();

        String scopedTargetName();

        /** HOW as the button shows and applies it (shuffle, speed, quality). */
        PlaySettings settings();

        /** Shuffle as the headline ("Shuffle &lt;title&gt;") for a shuffleable page. */
        PlayWords shuffleWords();

        /** The pick made on this page's chip (null: none yet); it outlives the button, a header is built again. */
        PlayButton.Candidate picked();

        void picked(PlayButton.Candidate pick);

        /** The options sheet (HOW); it calls {@code button.bind()} after a change. */
        void how(SplitPlayButton button);

        /** A telemetry action verb ("play_how", "play_target"). */
        void action(String verb);

        /** The page's telemetry prefix ("browse"): tags {@code <prefix>.primary} and logs {@code <prefix>.play-fit}. */
        String telemetry();

        String logTag();

        /** The pill is built (BrowseActivity names it as a frame part). */
        void placed(View pill);

        /** The button the page shows now: a late answer re-binds only that one. */
        SplitPlayButton current();

        /** True once: the measured widths are logged once on a page. */
        boolean claimFitLog();
    }

    public static final String PREF_TARGET = "play.target.id", PREF_TARGET_NAME = "play.target.name",
            PREF_TARGET_SHORT = "play.target.short", PREF_TARGET_PREP = "play.target.prep";
    /** The screen the phone controlled when the pick was made, and when (PlayButton.pickHolds). */
    private static final String PREF_TARGET_OVER = "play.target.over", PREF_TARGET_AT = "play.target.at";
    /** The pill's height and the gaps around it (dp). */
    public static final int PRIMARY_DP = 52, GAP_ABOVE_DP = 16, GAP_NOTICE_DP = 4;

    /** The accessibility action id of "Playback options". */
    private static final int OPTIONS_ACTION = R.id.dayside_split_play_options;

    private final Host host;
    private final PlayWords words;
    private final int glyphRes, shuffleGlyphRes;
    private final boolean chip, canShuffle;
    private final Starter run;

    private LinearLayout pill, left, right;
    private TextView head, detail, name, notice;
    private ImageView glyph, icon, more;
    private String tapNotice = "";

    /**
     * @param words        WHAT: the action's headline and time
     * @param glyphRes     the action's glyph (▶)
     * @param shuffleGlyphRes the glyph when shuffle is on (⤮)
     * @param chip         whether the target chip is there (WHERE)
     * @param canShuffle   whether this page's order can be shuffled
     */
    public SplitPlayButton(Host host, PlayWords words, int glyphRes, int shuffleGlyphRes, boolean chip, boolean canShuffle, Starter run) {
        this.host = host;
        this.words = words;
        this.glyphRes = glyphRes;
        this.shuffleGlyphRes = shuffleGlyphRes;
        this.chip = chip;
        this.canShuffle = canShuffle;
        this.run = run;
    }

    public boolean hasChip() { return chip; }

    public boolean canShuffle() { return canShuffle; }

    /** What the headline says now (TalkBack's page announcement). */
    public CharSequence headText() { return head == null ? "" : head.getText(); }

    /** Builds the button: the pill and the notice under it. Call once; {@link #bind} redraws it. */
    public View build() {
        Activity a = host.activity();
        DaysideTheme t = host.theme();
        LinearLayout box = new LinearLayout(a);
        box.setOrientation(LinearLayout.VERTICAL);
        box.setPadding(0, dp(GAP_ABOVE_DP), 0, 0);
        int fill = videoPlayFill(t.primary, t.background);
        int ink = ThemeColors.readableOn(fill);
        pill = new LinearLayout(a);
        pill.setGravity(Gravity.CENTER_VERTICAL);
        pill.setBackground(DaysideTheme.round(fill, dp(PRIMARY_DP / 2)));
        pill.setClipToOutline(true);
        pill.setTag("item.primary");

        left = new LinearLayout(a);
        left.setGravity(Gravity.CENTER_VERTICAL);
        left.setBackground(t.pressable(null));
        left.setPaddingRelative(dp(PlayButton.PAD_DP), 0, dp(PlayButton.END_PAD_DP), 0);
        glyph = new ImageView(a);
        glyph.setImageTintList(ColorStateList.valueOf(ink));
        glyph.setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_NO);
        left.addView(glyph, new LinearLayout.LayoutParams(dp(PlayButton.GLYPH_DP), dp(PlayButton.GLYPH_DP)));
        head = sp(t.text(a, words.head, Type.BODY, ink, true), PlayWords.SECONDARY_SP);
        head.setSingleLine(true);
        head.setEllipsize(TextUtils.TruncateAt.MIDDLE);
        LinearLayout.LayoutParams headLp = new LinearLayout.LayoutParams(0, -2, 1);
        headLp.setMarginStart(dp(PlayButton.GLYPH_GAP_DP));
        left.addView(head, headLp);
        detail = sp(t.text(a, "", Type.LABEL, DaysideTheme.withAlpha(ink, 0xBF), false), PlayWords.META_SP);
        detail.setSingleLine(true);
        LinearLayout.LayoutParams detailLp = new LinearLayout.LayoutParams(-2, -2);
        detailLp.setMarginStart(dp(PlayButton.DETAIL_GAP_DP));
        left.addView(detail, detailLp);
        pill.addView(left, new LinearLayout.LayoutParams(0, -1, 1));
        // The settings glyph: HOW, in the action's own fill, 48 dp, always there (the hold on the action is its shortcut).
        View moreRule = new View(a);
        moreRule.setBackgroundColor(DaysideTheme.withAlpha(ink, 0x33));
        pill.addView(moreRule, new LinearLayout.LayoutParams(dp(PlayButton.DIVIDER_DP), -1));
        more = new ImageView(a);
        more.setImageResource(R.drawable.dayside_ic_tune);
        more.setImageTintList(ColorStateList.valueOf(ink));
        more.setScaleType(ImageView.ScaleType.CENTER);
        more.setBackground(t.pressable(null));
        UiTelemetry.tag(more, host.telemetry() + ".play_how");
        pill.addView(more, new LinearLayout.LayoutParams(dp(PlayButton.MORE_DP), -1));

        if (chip) {
            View divider = new View(a);
            divider.setBackgroundColor(DaysideTheme.withAlpha(ink, 0x33));
            pill.addView(divider, new LinearLayout.LayoutParams(dp(PlayButton.DIVIDER_DP), -1));
            // The one device chip (WhereChip): Now playing's view switcher and its WHERE are the same component.
            WhereChip where = WhereChip.build(a, t, ink, new android.graphics.drawable.ColorDrawable(
                    ThemeColors.mix(fill, 0xff000000, 0.14)), host.telemetry() + ".play_target");
            right = where.root;
            icon = where.icon;
            name = where.name;
            pill.addView(right, new LinearLayout.LayoutParams(-2, -1));
        }
        box.addView(pill, new LinearLayout.LayoutParams(-1, dp(PRIMARY_DP)));
        notice = sp(t.text(a, "", Type.LABEL, t.inkMuted, false), PlayWords.META_SP);
        notice.setVisibility(View.GONE);
        notice.setPadding(0, dp(GAP_NOTICE_DP), 0, 0);
        box.addView(notice, new LinearLayout.LayoutParams(-1, -2));

        host.placed(pill);
        more.setOnClickListener(v -> touched(PlayButton.Part.MORE, false));
        pill.addOnLayoutChangeListener((v, l, tp, r, b, ol, ot, or, ob) -> { if (r - l != or - ol) v.post(this::bind); });
        left.setOnClickListener(v -> touched(PlayButton.Part.ACTION, false));
        left.setOnLongClickListener(v -> { touched(PlayButton.Part.ACTION, true); return true; });
        // TalkBack: HOW is an action of its own, never long-press only.
        left.setAccessibilityDelegate(new View.AccessibilityDelegate() {
            @Override public void onInitializeAccessibilityNodeInfo(View hostView, android.view.accessibility.AccessibilityNodeInfo info) {
                super.onInitializeAccessibilityNodeInfo(hostView, info);
                info.addAction(new android.view.accessibility.AccessibilityNodeInfo.AccessibilityAction(OPTIONS_ACTION, "Playback options"));
            }

            @Override public boolean performAccessibilityAction(View hostView, int action, android.os.Bundle args) {
                if (action == OPTIONS_ACTION) { touched(PlayButton.Part.ACTION, true); return true; }
                return super.performAccessibilityAction(hostView, action, args);
            }
        });
        UiTelemetry.tag(left, host.telemetry() + ".primary");
        if (right != null) right.setOnClickListener(v -> touched(PlayButton.Part.CHIP, false));
        bind();
        // What a remembered or controlled screen is doing now: a fresh answer may turn the chip back to this phone.
        if (chip) recheck();
        return box;
    }

    /** A touch on the split button, as PlayButton.touch routes it: the action plays, its hold is HOW, the chip WHERE. */
    private void touched(PlayButton.Part part, boolean hold) {
        switch (PlayButton.touch(part, hold)) {
            case HOW: host.how(this); return;
            case WHERE: pickTarget(); return;
            default:
                PlayButton.Target to = chip ? targetNow() : phoneTarget();
                PlaySettings ps = host.settings();
                Consumer<PlayButton.Target> go = target -> ps.play((r, q, sh) -> host.main().post(() -> {
                    if (!host.activity().isDestroyed()) run.start(target, sh && canShuffle);
                }));
                if (chip) checkThenPlay(to, go);
                else go.accept(to);
        }
    }

    /** WHAT, HOW and WHERE as they stand, what fits, and what TalkBack reads. */
    public void bind() {
        Activity a = host.activity();
        if (a.isDestroyed() || pill == null) return;
        PlaySettings ps = host.settings();
        boolean shuffled = canShuffle && ps.shuffle();
        PlayWords shown = shuffled ? host.shuffleWords() : words;
        glyph.setImageResource(shuffled ? shuffleGlyphRes : glyphRes);
        String indicators = PlayButton.indicators(ps.rate(), ps.quality());
        PlayButton.Target to = chip ? targetNow() : null;
        float d = a.getResources().getDisplayMetrics().density;
        String[] names = to == null ? null : PlayButton.chipNames(to);
        int width = pill.getWidth();
        PlayButton.Fit fit = width <= 0
                ? new PlayButton.Fit(shown.headLong, PlayButton.detail(shown.time, indicators), names == null ? null : names[0])
                : PlayButton.fit(shown, indicators, names, width, d, new PlayButton.Measure() {
                    @Override public float head(String s) { return head.getPaint().measureText(s); }
                    @Override public float detail(String s) { return detail.getPaint().measureText(s); }
                    @Override public float chip(String s) { return name == null ? 0 : name.getPaint().measureText(s); }
                });
        if (width > 0 && host.claimFitLog()) {
            Log.i(host.logTag(), host.telemetry() + ".play-fit pill=" + Math.round(width / d) + "dp head=" + Math.round(head.getPaint().measureText(shown.headLong) / d)
                    + "dp detail=" + Math.round(detail.getPaint().measureText(PlayButton.detail(shown.time, indicators)) / d)
                    + "dp chip=" + (name == null || names == null ? 0 : Math.round(name.getPaint().measureText(names[0]) / d))
                    + "dp density=" + d + " -> head=\"" + fit.head + "\" detail=\"" + fit.detail + "\" chip=\"" + fit.chip + "\"");
        }
        head.setText(fit.head);
        detail.setText(fit.detail);
        detail.setVisibility(fit.detail.isEmpty() ? View.GONE : View.VISIBLE);
        left.setContentDescription(PlayButton.actionSpoken(shown, to, ps.rate(), ps.quality()));
        if (more != null) more.setContentDescription(PlayButton.howSpoken(ps.rate(), ps.quality(), canShuffle && ps.shuffle()));
        if (to != null) {
            name.setText(fit.chip == null ? "" : fit.chip);
            name.setVisibility(fit.chip == null || fit.chip.isEmpty() ? View.GONE : View.VISIBLE);
            icon.setImageResource(DeviceTile.icon(to.phone() ? "phone" : "tv", ""));
            right.setContentDescription(PlayButton.chipSpoken(to));
        }
        String say = !tapNotice.isEmpty() ? tapNotice : to != null ? to.notice : "";
        notice.setText(say);
        notice.setVisibility(say.isEmpty() ? View.GONE : View.VISIBLE);
    }

    // ── WHERE ──

    public static PlayButton.Target phoneTarget() { return PlayButton.resolve(null, null, null, null); }

    /** The phone home's last screens list, as picker targets (with each screen's short name). */
    public static List<TargetPicker.Target> cachedTargets(android.content.Context c) {
        return TargetPicker.cachedScreens(c.getSharedPreferences("dayside.home", android.content.Context.MODE_PRIVATE).getString("screens", ""));
    }

    /**
     * Where the button plays now (PlayButton.resolve): a scoped Browse's screen; the chip's pick on this
     * page; the screen the phone controls (the mini player's remote session, NowPlayingNote); the last
     * pick on a chip (the page's prefs), before the controlled screen when it was picked over it
     * (PlayButton.pickHolds); else this phone. Off is what the screen last answered (ScreenMemory).
     */
    public PlayButton.Target targetNow() {
        Activity a = host.activity();
        SharedPreferences prefs = host.prefs();
        // Each screen's short name (devices.yml short_name) as the phone home's last screens list gave it.
        List<TargetPicker.Target> known = cachedTargets(a);
        String onTarget = nz(host.scopedTarget());
        PlayButton.Candidate scoped = new PlayButton.Candidate(onTarget, host.scopedTargetName(), TargetPicker.shortNameOf(known, onTarget),
                TargetPicker.prepositionOf(known, onTarget), PlayButton.Reach.UNKNOWN);
        NowPlayingNote.Entry e = NowPlayingNote.current();
        PlayButton.Candidate controlling = e == null || TargetPicker.LOCAL.equals(e.target) ? null
                : new PlayButton.Candidate(e.target, e.targetName, TargetPicker.shortNameOf(known, e.target),
                        TargetPicker.prepositionOf(known, e.target), reachOf(e.target));
        String id = prefs.getString(PREF_TARGET, "");
        // The list's short name when it lists the screen (the config may have changed since), else the one kept with the pick.
        PlayButton.Candidate remembered = id.isEmpty() ? null
                : new PlayButton.Candidate(id, prefs.getString(PREF_TARGET_NAME, id),
                        TargetPicker.lists(known, id) ? TargetPicker.shortNameOf(known, id) : prefs.getString(PREF_TARGET_SHORT, ""),
                        TargetPicker.lists(known, id) ? TargetPicker.prepositionOf(known, id) : prefs.getString(PREF_TARGET_PREP, ""),
                        PlayButton.PHONE.equals(id) ? PlayButton.Reach.ON : reachOf(id));
        PlayButton.Candidate pickedHere = host.picked();
        PlayButton.Candidate picked = pickedHere == null ? null
                : new PlayButton.Candidate(pickedHere.id, pickedHere.name, pickedHere.shortName, pickedHere.preposition,
                        PlayButton.PHONE.equals(pickedHere.id) ? PlayButton.Reach.ON : reachOf(pickedHere.id));
        boolean holds = controlling != null && PlayButton.pickHolds(prefs.getString(PREF_TARGET_OVER, ""), prefs.getLong(PREF_TARGET_AT, 0),
                controlling.id, System.currentTimeMillis());
        return holds ? PlayButton.resolve(scoped, picked, remembered, controlling) : PlayButton.resolve(scoped, picked, controlling, remembered);
    }

    /** What a screen last answered (ScreenMemory, fresh within 30 min): on, off, or not known. */
    private PlayButton.Reach reachOf(String device) {
        ScreenMemory.Record r = ScreenMemory.recall(host.activity(), device);
        return r == null ? PlayButton.Reach.UNKNOWN : reach(r.snapshot().reach);
    }

    private static PlayButton.Reach reach(ScreenSnapshot.Reach r) {
        switch (r) {
            case OFF: case NOT_ON: return PlayButton.Reach.OFF;
            case PLAYING_OR_PAUSED: case IDLE: return PlayButton.Reach.ON;
            default: return PlayButton.Reach.UNKNOWN;
        }
    }

    /** Asks the target screen what it is doing (off the main thread), remembers the answer, and re-binds the button. */
    private void recheck() {
        PlayButton.Target to = targetNow();
        if (to.phone() || !nz(host.scopedTarget()).isEmpty()) return;
        host.screenIo().execute(() -> {
            try { ScreenMemory.remember(host.activity(), to.id, new JSONObject(host.sessions().screenSession(to.id, 4000))); }
            catch (Exception unreachable) { return; }
            host.main().post(() -> { if (host.current() == this) bind(); });
        });
    }

    /**
     * The action's tap: a screen is asked first whether it is on. Off or not answering, this phone plays
     * and the notice says so ("Office Screen is off · playing here"); it never plays on the wrong device
     * without saying. A scoped Browse plays on its screen as before.
     */
    private void checkThenPlay(PlayButton.Target to, Consumer<PlayButton.Target> go) {
        if (to.phone() || !nz(host.scopedTarget()).isEmpty()) { tapNotice = ""; bind(); go.accept(to); return; }
        host.screenIo().execute(() -> {
            ScreenSnapshot.Reach r;
            try {
                JSONObject reply = new JSONObject(host.sessions().screenSession(to.id, 3000));
                ScreenMemory.remember(host.activity(), to.id, reply);
                r = ScreenSnapshot.parse(reply).reach;
            } catch (Exception unreachable) { r = ScreenSnapshot.Reach.UNREACHABLE; }
            ScreenSnapshot.Reach reach = r;
            host.main().post(() -> {
                if (host.activity().isDestroyed()) return;
                PlayButton.Reach known = reach(reach);
                if (known == PlayButton.Reach.ON) {
                    tapNotice = "";
                    bind();
                    go.accept(to);
                    return;
                }
                boolean unreachable = known == PlayButton.Reach.UNKNOWN;
                Log.i(host.logTag(), host.telemetry() + ".play-target " + to.id + " " + reach + ": playing here");
                tapNotice = PlayButton.offAtTap(to.name, unreachable);
                bind();
                go.accept(phoneTarget());
            });
        });
    }

    /** The chip: the picker with the target ticked; a pick changes the chip and the remembered target, and plays nothing. */
    private void pickTarget() {
        host.action("play_target");
        Activity a = host.activity();
        PlayButton.Target now = targetNow();
        SharedPreferences home = a.getSharedPreferences("dayside.home", android.content.Context.MODE_PRIVATE);
        String cachedJson = home.getString("screens", "");
        List<TargetPicker.Target> targets = new ArrayList<>();
        targets.add(new TargetPicker.Target(TargetPicker.LOCAL, PlayButton.PHONE_NAME, ""));
        targets.addAll(TargetPicker.cachedScreens(cachedJson));
        TargetPicker.Shown shown = TargetPicker.show(a, host.theme(), targets, now.id, targets.size() == 1 ? "Looking for screens…" : "",
                host.sessions(), host.main(), (id, label, snapshot) -> {
                    ScreenMemory.Record r = ScreenMemory.decode(snapshot);
                    if (r != null && !TargetPicker.LOCAL.equals(id)) ScreenMemory.remember(a, id, r.reply);
                    // The short name from the freshest list (refreshScreens saves it before adding its rows).
                    String shortName = TargetPicker.shortNameOf(cachedTargets(a), id);
                    String preposition = TargetPicker.prepositionOf(cachedTargets(a), id);
                    host.picked(new PlayButton.Candidate(id, label, shortName, preposition, PlayButton.Reach.UNKNOWN));
                    NowPlayingNote.Entry over = NowPlayingNote.current();
                    host.prefs().edit().putString(PREF_TARGET_OVER, over == null || TargetPicker.LOCAL.equals(over.target) ? "" : over.target)
                            .putLong(PREF_TARGET_AT, System.currentTimeMillis()).putString(PREF_TARGET, id).putString(PREF_TARGET_NAME, label)
                            .putString(PREF_TARGET_SHORT, shortName).putString(PREF_TARGET_PREP, preposition).apply();
                    tapNotice = "";
                    bind();
                });
        TargetPicker.refreshScreens(a, host.sessions(), host.screenIo(), host.main(), home, cachedJson, targets, 1, shown);
    }

    // ── small parts ──

    /**
     * A film's or episode's page: the app's accent as the Play disc, lifted toward white or black until it
     * stands 3:1 apart from the page.
     */
    public static int videoPlayFill(int primary, int background) {
        final int black = 0xff000000;
        int fill = primary;
        boolean darkPage = ThemeColors.contrast(background, black) < ThemeColors.contrast(background, 0xffffffff);
        for (int i = 1; i <= 10 && ThemeColors.contrast(fill, background) < 3.0; i++) fill = ThemeColors.mix(fill, darkPage ? 0xffffffff : black, 0.15);
        return fill;
    }

    private static TextView sp(TextView v, int sp) {
        v.setTextSize(TypedValue.COMPLEX_UNIT_SP, sp);
        return v;
    }

    private int dp(int v) { return Math.round(v * host.activity().getResources().getDisplayMetrics().density); }

    private static String nz(String s) { return s == null ? "" : s; }
}
