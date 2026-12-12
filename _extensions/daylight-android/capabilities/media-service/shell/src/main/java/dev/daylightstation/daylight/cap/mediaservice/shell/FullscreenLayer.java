package dev.daylightstation.daylight.cap.mediaservice.shell;

import android.content.Context;
import android.content.SharedPreferences;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.os.Handler;
import android.os.Looper;
import android.os.SystemClock;
import android.view.Gravity;
import android.view.MotionEvent;
import android.view.ScaleGestureDetector;
import android.view.GestureDetector;
import android.view.View;
import android.view.ViewGroup;
import android.view.WindowInsets;
import android.widget.FrameLayout;
import android.widget.ImageButton;
import android.widget.ImageView;
import android.widget.LinearLayout;
import android.widget.SeekBar;
import android.widget.TextView;

import androidx.media3.common.Player;
import androidx.media3.common.VideoSize;
import androidx.media3.session.MediaController;

import java.util.Locale;

/**
 * Video fullscreen: an edge-to-edge black window, under the cutout too, with the picture placed by
 * {@link VideoFit} (Fit, Fill or Original: the scale button cycles them, a pinch out fills and in fits,
 * kept per collection) and light controls over it: a top and a bottom scrim only, back / title / scale /
 * settings on top, back 10 / play / forward 10 in the middle, the seek bar at the bottom. Double-tap a
 * side to step 10 s, tap to show or hide the controls, swipe down to leave; where the picture is cropped,
 * a drag pans it (past the touch slop: a tap stays a tap).
 * The rules are pure (VideoFit, OverlayTimer, DoubleTapSeek); this class is the views.
 */
final class FullscreenLayer extends FrameLayout {
    /** What the activity does for the layer. */
    interface Host {
        MediaController controller();
        void exit();
        void openSettings();
        void openTargets();
        boolean touchExploration();
        boolean sheetOpen();
        void note(String event, Object... kv);
        /** "Remembered for this show": the speed and quality wording for where a choice is kept. */
        String scopeWords();
        /** The quality badge's words ("" for none): QualityBadge. */
        String qualityBadge();
        /** The badge was tapped: the Quality sheet. */
        void openQuality();
    }

    /** How long the badge's words show before it fades to a dot (it comes back with the controls, or a new value). */
    static final long BADGE_WORDS_MS = 5000;

    private final Host host;
    private final Handler main = new Handler(Looper.getMainLooper());
    private final OverlayTimer timer = new OverlayTimer();
    private final DoubleTapSeek taps = new DoubleTapSeek();
    private final FrameLayout picture;
    private final View touch;
    private final View topScrim, bottomScrim;
    private final LinearLayout top, bottomRow;
    private final FrameLayout centre;
    private final TextView title, subtitle, elapsed, remaining, pill, chip, bubble, tapLabel, badge;
    private String badgeText = "";
    private long badgeSince;
    private final ImageButton back, playPause, settings, target, exit;
    private final SeekBar seek;
    private final SharedPreferences prefs;

    private LinearLayout bottomBox;
    private VideoFit.Mode fit = VideoFit.Mode.FIT;
    /** The cutout's safe insets: the controls keep clear of it; the picture does not need to. */
    private int cutLeft, cutTop, cutRight, cutBottom;
    /** The pan from centre, px (this item only, never kept); reset on a mode change, a new item or a new window. */
    private int panX, panY;
    private int laidW, laidH;
    /** The lit part of the file (ActiveArea), as shares; null: the whole frame, or not known yet. */
    private float[] lit;
    /** Each item's answer, kept while the app runs (ActiveArea.WHOLE for a file with no bars of its own). */
    private static final java.util.Map<String, float[]> LIT = new java.util.LinkedHashMap<String, float[]>(16, 0.75f, true) {
        @Override protected boolean removeEldestEntry(java.util.Map.Entry<String, float[]> e) { return size() > 64; }
    };
    private View surfaceView;
    private float[] firstLook;
    private int looks;
    private final Runnable lookFirst = () -> look(true), lookAgain = () -> look(false);
    private final ImageButton scaleButton;
    private int vw, vh, rotation;
    private float par = 1f;
    private boolean scrubbing;
    private String scope = "";
    private String itemId = "";
    private long tapFrom = -1;
    private long tapDurationAtStart;

    private final Runnable tick = new Runnable() {
        @Override public void run() {
            update();
            if (getVisibility() == VISIBLE) main.postDelayed(this, 250);
        }
    };
    private final Runnable clearChip = this::hideChip;
    private final Runnable clearTapLabel = this::hideTapLabel;

    private void hideChip() { chip.setVisibility(GONE); }

    private void hideTapLabel() { tapLabel.setVisibility(GONE); tapFrom = -1; }

    FullscreenLayer(Context c, Host host) {
        super(c);
        this.host = host;
        prefs = c.getSharedPreferences("video-fullscreen", Context.MODE_PRIVATE);
        setBackgroundColor(0xff000000);
        setVisibility(GONE);
        setImportantForAccessibility(IMPORTANT_FOR_ACCESSIBILITY_YES);

        picture = new FrameLayout(c);
        addView(picture, new LayoutParams(0, 0));

        touch = new View(c);
        touch.setImportantForAccessibility(IMPORTANT_FOR_ACCESSIBILITY_NO);
        addView(touch, new LayoutParams(-1, -1));
        installGestures();

        topScrim = new View(c);
        topScrim.setBackground(new GradientDrawable(GradientDrawable.Orientation.TOP_BOTTOM, new int[] { 0x99000000, 0x00000000 }));
        addView(topScrim, new LayoutParams(-1, 0, Gravity.TOP));
        bottomScrim = new View(c);
        bottomScrim.setBackground(new GradientDrawable(GradientDrawable.Orientation.BOTTOM_TOP, new int[] { 0xb3000000, 0x00000000 }));
        addView(bottomScrim, new LayoutParams(-1, 0, Gravity.BOTTOM));

        top = new LinearLayout(c);
        top.setGravity(Gravity.CENTER_VERTICAL);
        back = button(R.drawable.daylight_np_back, "Exit fullscreen", host::exit);
        top.addView(back, new LinearLayout.LayoutParams(dp(48), dp(48)));
        LinearLayout words = new LinearLayout(c);
        words.setOrientation(LinearLayout.VERTICAL);
        title = text(16, Typeface.BOLD);
        subtitle = text(12, Typeface.NORMAL);
        subtitle.setAlpha(0.8f);
        words.addView(title);
        words.addView(subtitle);
        top.addView(words, new LinearLayout.LayoutParams(0, -2, 1));
        target = button(R.drawable.daylight_np_cast, "Play on", host::openTargets);
        settings = button(R.drawable.daylight_np_more, "Settings: quality, speed", host::openSettings);
        scaleButton = button(R.drawable.daylight_np_scale_fit, "", () -> setMode(VideoFit.next(fit), "button"));
        top.addView(scaleButton, new LinearLayout.LayoutParams(dp(48), dp(48)));
        paintScaleButton();
        top.addView(target, new LinearLayout.LayoutParams(dp(48), dp(48)));
        top.addView(settings, new LinearLayout.LayoutParams(dp(48), dp(48)));
        addView(top, new LayoutParams(-1, -2, Gravity.TOP));

        centre = new FrameLayout(c);
        LinearLayout mid = new LinearLayout(c);
        mid.setGravity(Gravity.CENTER);
        mid.addView(tenButton(true), new LinearLayout.LayoutParams(dp(56), dp(56)));
        playPause = button(R.drawable.daylight_np_play, "Play", this::togglePlay);
        playPause.setPadding(dp(14), dp(14), dp(14), dp(14));
        LinearLayout.LayoutParams plp = new LinearLayout.LayoutParams(dp(64), dp(64));
        plp.setMarginStart(dp(48));
        plp.setMarginEnd(dp(48));
        mid.addView(playPause, plp);
        mid.addView(tenButton(false), new LinearLayout.LayoutParams(dp(56), dp(56)));
        centre.addView(mid, new LayoutParams(-2, -2, Gravity.CENTER));
        addView(centre, new LayoutParams(-2, -2, Gravity.CENTER));

        bottomRow = new LinearLayout(c);
        bottomRow.setGravity(Gravity.CENTER_VERTICAL);
        elapsed = text(12, Typeface.NORMAL);
        remaining = text(12, Typeface.NORMAL);
        seek = new SeekBar(c);
        seek.setMax(1000);
        seek.setContentDescription("Seek");
        seek.setThumbTintList(android.content.res.ColorStateList.valueOf(0xffffffff));
        seek.setProgressTintList(android.content.res.ColorStateList.valueOf(0xffffffff));
        seek.setSecondaryProgressTintList(android.content.res.ColorStateList.valueOf(0x88ffffff));
        seek.setProgressBackgroundTintList(android.content.res.ColorStateList.valueOf(0x44ffffff));
        seek.setOnSeekBarChangeListener(new SeekBar.OnSeekBarChangeListener() {
            @Override public void onProgressChanged(SeekBar s, int p, boolean user) {
                if (!user) return;
                long d = duration();
                if (d <= 0) return;
                long ms = d * p / 1000;
                bubble.setText(NowPlayingActivity.clock(ms));
                bubble.setVisibility(VISIBLE);
                float x = s.getLeft() + bottomRow.getLeft() + s.getPaddingLeft() + (s.getWidth() - s.getPaddingLeft() - s.getPaddingRight()) * p / 1000f;
                bubble.setTranslationX(x - bubble.getWidth() / 2f);
                bubble.setTranslationY(bottomBox.getTop() + bottomRow.getTop() - dp(40));
                elapsed.setText(NowPlayingActivity.clock(ms));
            }
            @Override public void onStartTrackingTouch(SeekBar s) { scrubbing = true; timer.touch(SystemClock.elapsedRealtime()); }
            @Override public void onStopTrackingTouch(SeekBar s) {
                scrubbing = false;
                bubble.setVisibility(GONE);
                MediaController c2 = host.controller();
                long d = duration();
                if (c2 != null && d > 0) c2.seekTo(d * s.getProgress() / 1000);
                timer.touch(SystemClock.elapsedRealtime());
            }
        });
        exit = button(R.drawable.daylight_np_fullscreen_exit, "Exit fullscreen", host::exit);
        bottomRow.addView(elapsed, new LinearLayout.LayoutParams(-2, -2));
        LinearLayout.LayoutParams slp = new LinearLayout.LayoutParams(0, dp(40), 1);
        slp.setMarginStart(dp(8));
        slp.setMarginEnd(dp(8));
        bottomRow.addView(seek, slp);
        bottomRow.addView(remaining, new LinearLayout.LayoutParams(-2, -2));
        bottomRow.addView(exit, new LinearLayout.LayoutParams(dp(44), dp(44)));
        LinearLayout bottomBox = new LinearLayout(c);
        bottomBox.setOrientation(LinearLayout.VERTICAL);
        bottomBox.addView(bottomRow, new LinearLayout.LayoutParams(-1, -2));
        addView(bottomBox, new LayoutParams(-1, -2, Gravity.BOTTOM));
        this.bottomBox = bottomBox;

        bubble = pillText();
        bubble.setVisibility(GONE);
        addView(bubble, new LayoutParams(-2, -2, Gravity.TOP | Gravity.START));
        pill = pillText();
        pill.setVisibility(GONE);
        addView(pill, new LayoutParams(-2, -2, Gravity.TOP | Gravity.CENTER_HORIZONTAL));
        // The quality badge, in the corner: its words, then a dot after BADGE_WORDS_MS; a tap opens the sheet.
        badge = pillText();
        badge.setVisibility(GONE);
        badge.setOnClickListener(v -> host.openQuality());
        FrameLayout.LayoutParams blp = new LayoutParams(-2, -2, Gravity.TOP | Gravity.END);
        blp.topMargin = dp(56);
        blp.setMarginEnd(dp(12));
        addView(badge, blp);
        chip = pillText();
        chip.setVisibility(GONE);
        addView(chip, new LayoutParams(-2, -2, Gravity.CENTER));
        tapLabel = pillText();
        tapLabel.setVisibility(GONE);
        addView(tapLabel, new LayoutParams(-2, -2, Gravity.CENTER));

        setOnApplyWindowInsetsListener((v, insets) -> {
            if (android.os.Build.VERSION.SDK_INT >= 28 && insets.getDisplayCutout() != null) {
                android.view.DisplayCutout dc = insets.getDisplayCutout();
                cutLeft = dc.getSafeInsetLeft(); cutTop = dc.getSafeInsetTop(); cutRight = dc.getSafeInsetRight(); cutBottom = dc.getSafeInsetBottom();
            } else { cutLeft = 0; cutTop = 0; cutRight = 0; cutBottom = 0; }
            applyInsets();
            layoutPicture();
            return insets;
        });
        setControlsShown(false);
    }

    // ── what the activity drives ─────────────────────────────────────────────

    /** The surface of the player moves in here for the time fullscreen lasts. */
    void adopt(View surface, View spinner) {
        // The portrait frame cropped this surface by its clip bounds and may have scaled it (phone 390: the
        // newsreel stayed 360 dp wide, pinned top left): here the picture's box alone sizes it.
        if (android.os.Build.VERSION.SDK_INT >= 18) surface.setClipBounds(null);
        surface.animate().cancel();
        surface.setScaleX(1f); surface.setScaleY(1f);
        surface.setTranslationX(0f); surface.setTranslationY(0f);
        panX = 0; panY = 0;
        surfaceView = surface;
        picture.removeAllViews();
        picture.addView(surface, new FrameLayout.LayoutParams(-1, -1));
        picture.addView(spinner, new FrameLayout.LayoutParams(dp(40), dp(40), Gravity.CENTER));
    }

    void setActive(boolean on) {
        if (on == (getVisibility() == VISIBLE)) return;
        setVisibility(on ? VISIBLE : GONE);
        main.removeCallbacks(tick);
        if (on) {
            timer.show(SystemClock.elapsedRealtime());
            setControlsShown(true);
            main.post(tick);
            requestApplyInsets();
            findLit();
        } else {
            main.removeCallbacks(lookFirst);
            main.removeCallbacks(lookAgain);
        }
    }

    /** The item changed: its words, and the scale kept for its collection ({@code scope}, Autoplay.keyOf). */
    void setItem(String contentId, String name, String sub, String scope) {
        title.setText(name == null ? "" : name);
        subtitle.setText(sub == null ? "" : sub);
        subtitle.setVisibility(sub == null || sub.isEmpty() ? GONE : VISIBLE);
        if (!contentId.equals(itemId)) {
            itemId = contentId;
            this.scope = scope == null ? "" : scope;
            String saved;
            try { saved = prefs.getString(VideoFit.prefKey(this.scope), null); } catch (RuntimeException e) { saved = null; }
            fit = VideoFit.parse(saved);
            panX = 0; panY = 0;
            lit = null;
            paintScaleButton();
            layoutPicture();
            findLit();
        }
    }

    /** The decoded size changed (or the first one arrived). */
    void setVideoSize(VideoSize size) {
        int w = size.width, h = size.height, r = size.unappliedRotationDegrees;
        float p = size.pixelWidthHeightRatio;
        if (w == vw && h == vh && r == rotation && p == par) return;
        vw = w; vh = h; rotation = r; par = p;
        panX = 0; panY = 0;
        lit = null;
        layoutPicture();
        findLit();
    }

    void setStatus(CharSequence line) {
        boolean has = line != null && line.length() > 0;
        pill.setText(has ? line : "");
        pill.setVisibility(has ? VISIBLE : GONE);
        if (has) pill.setTranslationY(top.getVisibility() == VISIBLE ? top.getHeight() : dp(8));
    }

    boolean controlsShown() { return timer.shown(); }

    // ── layout ───────────────────────────────────────────────────────────────

    @Override protected void onLayout(boolean changed, int l, int t, int r, int b) {
        super.onLayout(changed, l, t, r, b);
        if (changed) { sizeScrims(); layoutPicture(); }
    }

    private void sizeScrims() {
        ViewGroup.LayoutParams a = topScrim.getLayoutParams(), z = bottomScrim.getLayoutParams();
        int h = getHeight();
        if (h <= 0) return;
        a.height = Math.round(h * 0.2f);
        z.height = Math.round(h * 0.25f);
        topScrim.setLayoutParams(a);
        bottomScrim.setLayoutParams(z);
    }

    private void applyInsets() {
        int pad = dp(8);
        top.setPadding(cutLeft + pad, Math.max(cutTop, dp(4)), cutRight + pad, 0);
        bottomRow.setPadding(cutLeft + pad, 0, cutRight + pad, Math.max(cutBottom, dp(6)));
    }

    /**
     * Recomputes the picture's box from the whole window (the cutout side too: the picture is centred in the
     * screen, the hole is over black) and the decoded size, then the pan (every size, rotation, fold or PiP-exit
     * change). The one sizing path in fullscreen: the surface fills this box.
     */
    private void layoutPicture() {
        int w = getWidth(), h = getHeight();
        if (w <= 0 || h <= 0) return;
        if (w != laidW || h != laidH) { laidW = w; laidH = h; panX = 0; panY = 0; }
        VideoFit.Box b = VideoFit.surfaceFor(VideoFit.pan(centred(w, h), w, h, panX, panY), lit);
        FrameLayout.LayoutParams lp = (FrameLayout.LayoutParams) picture.getLayoutParams();
        if (lp.width != b.width || lp.height != b.height || lp.leftMargin != b.left || lp.topMargin != b.top) {
            lp.width = b.width; lp.height = b.height; lp.leftMargin = b.left; lp.topMargin = b.top;
            lp.gravity = Gravity.TOP | Gravity.START;
            picture.setLayoutParams(lp);
            if (!panning) host.note("player.fullscreen-fit", "box", b + " " + fit);
        }
    }

    // ── the controls ─────────────────────────────────────────────────────────

    private void setControlsShown(boolean on) {
        int v = on ? VISIBLE : GONE;
        top.setVisibility(v); bottomBox.setVisibility(v); centre.setVisibility(v);
        topScrim.setVisibility(v); bottomScrim.setVisibility(v);
        if (!on) bubble.setVisibility(GONE);
        if (on) timer.show(SystemClock.elapsedRealtime()); else timer.hide();
    }

    private void update() {
        MediaController c = host.controller();
        if (c == null) return;
        long now = SystemClock.elapsedRealtime();
        boolean playing = c.isPlaying() || (c.getPlayWhenReady() && c.getPlaybackState() == Player.STATE_BUFFERING);
        if (timer.shown() && timer.due(now, playing, scrubbing, host.sheetOpen(), host.touchExploration())) setControlsShown(false);
        updateBadge(now);
        if (!timer.shown()) return;
        playPause.setImageResource(playing ? R.drawable.daylight_np_pause : R.drawable.daylight_np_play);
        playPause.setContentDescription(playing ? "Pause" : "Play");
        long d = duration(), p = c.getCurrentPosition();
        if (!scrubbing) {
            elapsed.setText(NowPlayingActivity.clock(p));
            seek.setProgress(d > 0 ? (int) Math.min(1000, p * 1000 / d) : 0);
        }
        remaining.setText(d > 0 ? "-" + NowPlayingActivity.clock(d - p) : "");
        seek.setSecondaryProgress(d > 0 ? (int) Math.min(1000, c.getBufferedPosition() * 1000 / d) : 0);
    }

    /** The badge: gone at the best; its words for a while, with the controls, or when they change; else a dot. */
    private void updateBadge(long now) {
        String text = host.qualityBadge();
        if (text == null) text = "";
        if (!text.equals(badgeText)) { badgeText = text; badgeSince = now; }
        if (text.isEmpty()) { badge.setVisibility(GONE); return; }
        boolean words = timer.shown() || now - badgeSince < BADGE_WORDS_MS;
        String shown = words ? text : "\u2022";
        if (!shown.contentEquals(badge.getText())) badge.setText(shown);
        badge.setContentDescription("Quality " + text + ". Change quality");
        badge.setVisibility(VISIBLE);
    }

    private long duration() {
        MediaController c = host.controller();
        long d = c == null ? -1 : c.getDuration();
        return d == androidx.media3.common.C.TIME_UNSET ? -1 : d;
    }

    private void togglePlay() {
        MediaController c = host.controller();
        if (c == null) return;
        if (c.isPlaying()) c.pause();
        else { if (c.getPlaybackState() == Player.STATE_IDLE) c.prepare(); c.play(); }
        timer.touch(SystemClock.elapsedRealtime());
    }

    private void step(long ms) {
        MediaController c = host.controller();
        if (c == null) return;
        c.seekTo(DoubleTapSeek.target(c.getCurrentPosition(), ms, duration()));
        timer.touch(SystemClock.elapsedRealtime());
    }

    // ── gestures ─────────────────────────────────────────────────────────────

    private void installGestures() {
        ScaleGestureDetector scale = new ScaleGestureDetector(getContext(), new ScaleGestureDetector.SimpleOnScaleGestureListener() {
            private float total = 1f;
            @Override public boolean onScaleBegin(ScaleGestureDetector d) { total = 1f; return true; }
            @Override public boolean onScale(ScaleGestureDetector d) { total *= d.getScaleFactor(); return true; }
            @Override public void onScaleEnd(ScaleGestureDetector d) {
                VideoFit.Mode next = VideoFit.afterPinch(fit, total);
                if (next != fit) setMode(next, "pinch");
            }
        });
        GestureDetector gestures = new GestureDetector(getContext(), new GestureDetector.SimpleOnGestureListener() {
            @Override public boolean onDown(MotionEvent e) { return true; }
            @Override public boolean onSingleTapConfirmed(MotionEvent e) {
                setControlsShown(!timer.shown());
                if (timer.shown()) update();
                return true;
            }
            @Override public boolean onDoubleTap(MotionEvent e) { return true; }
            @Override public boolean onDoubleTapEvent(MotionEvent e) {
                if (e.getActionMasked() != MotionEvent.ACTION_UP) return true;
                int side = DoubleTapSeek.side(e.getX(), getWidth());
                MediaController c = host.controller();
                if (side == 0 || c == null) return true;
                long now = SystemClock.elapsedRealtime();
                if (tapFrom < 0) tapFrom = c.getCurrentPosition();
                long total = taps.tap(now, side);
                c.seekTo(DoubleTapSeek.target(tapFrom, total, duration()));
                tapLabel.setText(taps.label());
                FrameLayout.LayoutParams lp = (FrameLayout.LayoutParams) tapLabel.getLayoutParams();
                lp.gravity = Gravity.CENTER_VERTICAL | (side < 0 ? Gravity.START : Gravity.END);
                lp.setMarginStart(getWidth() / 8);
                lp.setMarginEnd(getWidth() / 8);
                tapLabel.setLayoutParams(lp);
                tapLabel.setVisibility(VISIBLE);
                tapLabel.setScaleX(1.2f); tapLabel.setScaleY(1.2f);
                tapLabel.animate().cancel();
                tapLabel.animate().scaleX(1f).scaleY(1f).setDuration(200).start();
                main.removeCallbacks(clearTapLabel);
                main.postDelayed(clearTapLabel, 700);
                return true;
            }
            @Override public boolean onScroll(MotionEvent a, MotionEvent b, float dx, float dy) {
                // Past the touch slop: a drag. It pans a cropped axis 1:1 and never toggles the controls or seeks.
                return panBy(Math.round(-dx), Math.round(-dy));
            }
            @Override public boolean onFling(MotionEvent a, MotionEvent b, float vx, float vy) {
                if (a == null || b == null) return false;
                if (dragPanned) return true;   // a pan's flick is not a swipe down to leave
                float dy = b.getY() - a.getY(), dx = b.getX() - a.getX();
                if (dy > dp(96) && Math.abs(dy) > Math.abs(dx) * 1.5f && vy > 800) { host.exit(); return true; }
                return false;
            }
        });
        touch.setOnTouchListener((v, e) -> {
            if (e.getActionMasked() == MotionEvent.ACTION_DOWN) { dragPanned = false; dragX = 0; dragY = 0; }
            scale.onTouchEvent(e);
            if (!scale.isInProgress()) gestures.onTouchEvent(e);
            int a = e.getActionMasked();
            if ((a == MotionEvent.ACTION_UP || a == MotionEvent.ACTION_CANCEL) && dragPanned) {
                panning = false;
                host.note("player.pan", "dx", dragX, "dy", dragY);
                layoutPicture();
            }
            return true;
        });
        // TalkBack: the controls stay and every gesture has a button.
        touch.setAccessibilityDelegate(new View.AccessibilityDelegate() { });
    }

    /** The lit picture's box for the mode, centred: the file's own bars left out once they are known. */
    private VideoFit.Box centred(int w, int h) {
        int[] size = VideoFit.litSize(vw, vh, rotation == 0 ? lit : null);
        return VideoFit.place(fit, w, h, size[0], size[1], par, rotation);
    }

    // ── the file's own bars (ActiveArea) ─────────────────────────────────────

    /** Looks for the file's own bars: the item's kept answer, else a frame now and one a few seconds later. */
    private void findLit() {
        main.removeCallbacks(lookFirst);
        main.removeCallbacks(lookAgain);
        if (getVisibility() != VISIBLE || vw <= 0 || vh <= 0 || rotation != 0 || itemId.isEmpty()) return;
        float[] kept = LIT.get(itemId);
        if (kept != null) { takeLit(kept, "cache"); return; }
        looks = 0;
        firstLook = null;
        main.postDelayed(lookFirst, 1500);
    }

    private void look(boolean first) {
        final String item = itemId;
        copyFrame(frame -> {
            if (!item.equals(itemId) || getVisibility() != VISIBLE) return;
            float[] s = frame == null ? null : ActiveArea.find(frame[0], frame[1][0], frame[1][1]);
            looks++;
            if (s == null) {
                // Too dark to say (or no frame yet): looked at again, a few times at most.
                if (looks < 6) main.postDelayed(lookFirst, 3000);
                return;
            }
            if (first || firstLook == null) { firstLook = s; main.postDelayed(lookAgain, 3000); return; }
            if (!ActiveArea.agree(firstLook, s)) {
                firstLook = s;
                if (looks < 6) main.postDelayed(lookAgain, 3000);
                return;
            }
            float[] found = ActiveArea.cropped(ActiveArea.union(firstLook, s)) ? ActiveArea.union(firstLook, s) : ActiveArea.WHOLE;
            LIT.put(item, found);
            takeLit(found, "detect");
        });
    }

    private void takeLit(float[] s, String from) {
        float[] now = ActiveArea.cropped(s) ? s : null;
        int[] px = ActiveArea.pixels(now == null ? ActiveArea.WHOLE : now, vw, vh);
        host.note("player.active-area", "w", px[0], "h", px[1], "x", px[2], "y", px[3], "from", from);
        if (java.util.Arrays.equals(now, lit)) return;
        lit = now;
        panX = 0; panY = 0;
        layoutPicture();
    }

    /** A small copy of the frame on the surface ({pixels}, {w, h}), or null; on the main thread. */
    private void copyFrame(java.util.function.Consumer<int[][]> got) {
        if (android.os.Build.VERSION.SDK_INT < 24 || !(surfaceView instanceof android.view.SurfaceView)) { got.accept(null); return; }
        android.view.SurfaceView sv = (android.view.SurfaceView) surfaceView;
        if (sv.getHolder().getSurface() == null || !sv.getHolder().getSurface().isValid() || sv.getWidth() <= 0) { got.accept(null); return; }
        final int w = 160, h = Math.max(8, Math.round(160f * vh / (vw * (par > 0 ? par : 1f))));
        final android.graphics.Bitmap b = android.graphics.Bitmap.createBitmap(w, h, android.graphics.Bitmap.Config.ARGB_8888);
        try {
            android.view.PixelCopy.request(sv, b, result -> {
                if (result != android.view.PixelCopy.SUCCESS) { b.recycle(); got.accept(null); return; }
                int[] px = new int[w * h];
                b.getPixels(px, 0, w, 0, 0, w, h);
                b.recycle();
                got.accept(new int[][] { px, { w, h } });
            }, main);
        } catch (IllegalArgumentException noSurface) {
            b.recycle();
            got.accept(null);
        }
    }

    /** This drag moved the picture; how far it moved it (the clamp's say), px; a layout mid-drag is not logged. */
    private boolean dragPanned, panning;
    private int dragX, dragY;

    /** A drag step: pans the axes that are cropped, clamped at the picture's edges. False when nothing is cropped. */
    private boolean panBy(int dx, int dy) {
        int w = getWidth(), h = getHeight();
        if (w <= 0 || h <= 0) return false;
        VideoFit.Box centred = centred(w, h);
        boolean[] cut = VideoFit.cropped(centred, w, h);
        if (!cut[0] && !cut[1]) return false;
        VideoFit.Box before = VideoFit.pan(centred, w, h, panX, panY);
        int[] off = VideoFit.offset(centred, VideoFit.pan(centred, w, h, panX + (cut[0] ? dx : 0), panY + (cut[1] ? dy : 0)));
        dragX += off[0] - (before.left - centred.left);
        dragY += off[1] - (before.top - centred.top);
        panX = off[0]; panY = off[1];
        dragPanned = true;
        panning = true;
        layoutPicture();
        return true;
    }

    /** A new scale: kept for the collection, the pan back to centre, its name shown for a second. */
    private void setMode(VideoFit.Mode next, String from) {
        if (next == fit) return;
        fit = next;
        panX = 0; panY = 0;
        try { prefs.edit().putString(VideoFit.prefKey(scope), fit.name()).apply(); } catch (RuntimeException ignored) { }
        host.note("player.scale", "mode", fit.name().toLowerCase(Locale.ROOT), "scope", scope, "from", from);
        paintScaleButton();
        layoutPicture();
        String words = VideoFit.remembered(scope, host.scopeWords());
        placeChip();
        chip.setText(VideoFit.name(fit) + (words == null || words.isEmpty() ? "" : "\n" + words));
        chip.setCompoundDrawablesRelativeWithIntrinsicBounds(icon(fit), 0, 0, 0);
        chip.setCompoundDrawableTintList(android.content.res.ColorStateList.valueOf(0xffffffff));
        chip.setCompoundDrawablePadding(dp(8));
        chip.setSingleLine(false);
        chip.setVisibility(VISIBLE);
        main.removeCallbacks(clearChip);
        chip.bringToFront();
        main.postDelayed(clearChip, CHIP_MS);
        timer.touch(SystemClock.elapsedRealtime());
    }

    private static int icon(VideoFit.Mode m) {
        switch (m) {
            case FILL: return R.drawable.daylight_np_scale_fill;
            case ORIGINAL: return R.drawable.daylight_np_scale_original;
            default: return R.drawable.daylight_np_scale_fit;
        }
    }

    /** The scale chip's time on screen: at least a second on every change. */
    static final long CHIP_MS = 1500;

    /**
     * Where the chip goes, over no control (phone 391: it sat on the seek bar and its labels): with the controls
     * up, top centre under the top row; with them hidden, the middle of the picture.
     */
    private void placeChip() {
        LayoutParams lp = (LayoutParams) chip.getLayoutParams();
        boolean up = top.getVisibility() == VISIBLE;
        lp.gravity = up ? Gravity.TOP | Gravity.CENTER_HORIZONTAL : Gravity.CENTER;
        lp.topMargin = up ? top.getBottom() + dp(8) : 0;
        chip.setLayoutParams(lp);
    }

    private void paintScaleButton() {
        if (scaleButton == null) return;
        scaleButton.setImageResource(icon(fit));
        scaleButton.setContentDescription("Scale: " + VideoFit.name(fit) + ". Change scale");
    }

    // ── small builders ───────────────────────────────────────────────────────

    private int dp(int v) { return Math.round(v * getResources().getDisplayMetrics().density); }

    private TextView text(int sp, int style) {
        TextView t = new TextView(getContext());
        t.setTextColor(0xffffffff);
        t.setTextSize(sp);
        t.setTypeface(Typeface.DEFAULT, style);
        t.setSingleLine(true);
        t.setEllipsize(android.text.TextUtils.TruncateAt.END);
        t.setShadowLayer(dp(3), 0, dp(1), 0xcc000000);
        return t;
    }

    private TextView pillText() {
        TextView t = text(13, Typeface.BOLD);
        t.setShadowLayer(0, 0, 0, 0);
        t.setPadding(dp(12), dp(6), dp(12), dp(6));
        GradientDrawable g = new GradientDrawable();
        g.setColor(0xb0000000);
        g.setCornerRadius(dp(16));
        t.setBackground(g);
        t.setImportantForAccessibility(IMPORTANT_FOR_ACCESSIBILITY_NO);
        return t;
    }

    private ImageButton button(int drawable, String description, Runnable action) {
        ImageButton b = new ImageButton(getContext());
        b.setImageResource(drawable);
        b.setImageTintList(android.content.res.ColorStateList.valueOf(0xffffffff));
        b.setScaleType(ImageView.ScaleType.FIT_CENTER);
        b.setPadding(dp(10), dp(10), dp(10), dp(10));
        b.setBackground(null);
        b.setContentDescription(description);
        b.setOnClickListener(v -> { timer.touch(SystemClock.elapsedRealtime()); action.run(); });
        return b;
    }

    private FrameLayout tenButton(boolean backwards) {
        FrameLayout box = new FrameLayout(getContext());
        ImageButton b = button(backwards ? R.drawable.daylight_np_replay : R.drawable.daylight_np_forward,
                backwards ? "Back 10 seconds" : "Forward 10 seconds", () -> step(backwards ? -DoubleTapSeek.STEP_MS : DoubleTapSeek.STEP_MS));
        box.addView(b, new FrameLayout.LayoutParams(-1, -1));
        TextView n = text(11, Typeface.BOLD);
        n.setText("10");
        n.setShadowLayer(0, 0, 0, 0);
        n.setImportantForAccessibility(IMPORTANT_FOR_ACCESSIBILITY_NO);
        box.addView(n, new FrameLayout.LayoutParams(-2, -2, Gravity.CENTER));
        return box;
    }
}
