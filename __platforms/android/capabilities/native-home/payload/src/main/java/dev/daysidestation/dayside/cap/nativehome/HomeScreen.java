package dev.daysidestation.dayside.cap.nativehome;

import android.app.Activity;
import android.content.res.ColorStateList;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.graphics.Outline;
import android.os.Handler;
import android.os.Looper;
import android.view.Gravity;
import android.view.View;
import android.view.ViewOutlineProvider;
import android.widget.FrameLayout;
import android.widget.ImageButton;
import android.widget.ImageView;
import android.widget.LinearLayout;
import android.widget.TextClock;
import android.widget.TextView;

import dev.daysidestation.dayside.api.HomeController;
import dev.daysidestation.dayside.api.HomeHost;
import dev.daysidestation.dayside.shellkit.DaysideTheme;
import dev.daysidestation.dayside.shellkit.Space;
import dev.daysidestation.dayside.shellkit.UiTelemetry;

/**
 * The locked home: the time, the date and one status line, centred, in the design
 * system's tokens. What can be tapped: Screen off, a small icon under the date; a panel
 * that names its person, which opens that person's page; and a long press on the padlock
 * for the parent code. Screen on is the power button or home's screen-power call.
 *
 * In the screen's four corners, large rounded photo panels (home.panels), one per saved
 * query; the clock, the date and Screen off keep the middle. One panel changes every 15 s, in turn (PanelPlan), with a soft crossfade and
 * no pan or zoom. Photos come from the disk cache (PhotoCache) and are decoded at panel
 * size, off the main thread, as RGB_565. Nothing runs while the home is paused (the
 * screen off, a cast or a session in front).
 */
final class HomeScreen implements HomeController {
    interface Status { String line(); }

    /** The tablet open for an adult (the parent code, then their face). */
    interface Opened {
        /** Their name as shown, or null while the tablet is locked. */
        String forWhom();
        /** Lock again now. */
        void lock();
        /** Back to the phone app's own screens. */
        void openPhone();
        /** The child whose session runs (their name), while not open for an adult; else null. */
        String kid();
        /** That child ends their own time: the tablet locks. */
        void endKid();
        boolean visitingAndroid();
        void returnToDayside();
    }

    /** The photo panels' source: how many, and each panel's next photo (a file path, or null). */
    interface Panels {
        int count();
        String next(int panel);
        /** Whether a tap on this panel opens someone's page. */
        default boolean opens(int panel) { return false; }
        /** A tap on the panel. */
        default void open(int panel) { }
    }

    static final int FADE_MS = 1500;

    private final Status status;
    private final Runnable screenOff;
    private final Panels panels;
    private final Handler ui = new Handler(Looper.getMainLooper());
    private final java.util.concurrent.ExecutorService decoder = java.util.concurrent.Executors.newSingleThreadExecutor(r -> {
        Thread t = new Thread(r, "home-panels-decode");
        t.setDaemon(true);
        return t;
    });
    /** Main thread only. The panels and each panel's two layers (back, front). */
    private FrameLayout stage;
    private final java.util.List<View> panelViews = new java.util.ArrayList<>();
    private int cornerMargin;
    /** Where panel i sits: the four corners, in reading order. */
    private static final int[] CORNERS = { Gravity.TOP | Gravity.START, Gravity.TOP | Gravity.END,
            Gravity.BOTTOM | Gravity.START, Gravity.BOTTOM | Gravity.END };
    private ImageView[][] layers = new ImageView[0][];
    private int panelPx;
    private boolean running;
    private final Runnable turn = new Runnable() {
        @Override public void run() {
            if (!running) return;
            int n = layers.length;
            if (n > 0) show(PanelPlan.turn(System.currentTimeMillis(), n), true);
            fillEmpty();
            drift(true);
            ui.postDelayed(this, PanelPlan.untilNextTurn(System.currentTimeMillis()));
        }
    };
    /** Main thread only. */
    private TextView line;

    /** Main thread only. The padlock at the USB-C port, and where the port is. */
    private Padlock padlock;
    private int padlockPx;
    private int placedRotation = -1;
    private final java.util.function.Supplier<String> keyEdge;
    private boolean unlocked;

    private final ParentMenu.Actions parentActions;
    /** Main thread only. The parent pad and menu, over the home. */
    private ParentMenu parent;

    private final Opened opened;
    /**
     * Main thread only. Open for an adult: "Open for <name>" with Open Dayside, Switch user
     * and Lock. A child's session: "<name>'s time" with End and lock. Hidden otherwise.
     */
    private TextView returnButton;
    private LinearLayout openBar;
    private TextView openLine;
    private View openPhone, switchUser, endKid, notYet;
    /** Main thread only. End and lock was tapped once: the bar asks before it ends. */
    private boolean confirming;
    /** Main thread only. "Lock" by the padlock while it is open: the padlock is the Lock control. */
    private TextView lockCaption;
    private final KidSpace.Kid kid;
    /** Main thread only. The child's space over the home while their space session runs. */
    private KidSpace space;

    HomeScreen(Status status, Runnable screenOff, Panels panels, java.util.function.Supplier<String> keyEdge,
               ParentMenu.Actions parentActions, Opened opened, KidSpace.Kid kid) {
        this.opened = opened;
        this.kid = kid;
        this.status = status;
        this.screenOff = screenOff;
        this.panels = panels;
        this.keyEdge = keyEdge;
        this.parentActions = parentActions;
    }

    // ── The padlock (posted to the main thread by the capability) ─────────────

    /** A USB key went in: the padlock glows while it is checked. */
    void keySeen() { if (padlock != null) padlock.keySeen(); }

    /** The key does not open this tablet: the padlock shakes and stays shut. */
    void keyRefused() { if (padlock != null) padlock.refused(); }

    boolean keyAccepted(String label) {
        if (parent == null) return false;
        keyGone();
        parent.openWho(label);
        return true;
    }

    /** The key came out. */
    void keyGone() { if (padlock != null) padlock.keyGone(); }

    /** The lock's state: the shackle opens or drops shut. */
    void setUnlocked(boolean open) {
        boolean changed = open != unlocked;
        unlocked = open;
        if (padlock != null) {
            if (open) padlock.keyGone();
            padlock.setOpen(open, !changed);
        }
    }

    /**
     * Against burn-in: everything on the home but the padlock moves together round a small
     * circle, one step every DRIFT_STEP_MS, so no edge (a panel's, the clock's digits) stays on
     * the same pixels. The padlock keeps to the port; it is small and changes as keys come and go.
     */
    static final long DRIFT_STEP_MS = 60_000;
    static final int DRIFT_STEPS = 8, DRIFT_DP = 14;

    /** The offset, in units of the radius, for the step that holds {@code nowMs}. */
    static float[] driftAt(long nowMs) {
        double angle = 2 * Math.PI * Math.floorMod(Math.floorDiv(nowMs, DRIFT_STEP_MS), DRIFT_STEPS) / DRIFT_STEPS;
        return new float[] { (float) Math.cos(angle), (float) Math.sin(angle) };
    }

    private void drift(boolean animate) {
        if (stage == null) return;
        float[] d = driftAt(System.currentTimeMillis());
        float r = Space.px(stage.getContext(), DRIFT_DP);
        for (int i = 0; i < stage.getChildCount(); i++) {
            View v = stage.getChildAt(i);
            if (v == padlock || v == lockCaption || ParentMenu.OVERLAY_TAG.equals(v.getTag())) continue;
            if (animate) v.animate().translationX(d[0] * r).translationY(d[1] * r).setDuration(2000).start();
            else { v.setTranslationX(d[0] * r); v.setTranslationY(d[1] * r); }
        }
    }

    /**
     * A panel's side in pixels: a third of what the screen's shorter edge leaves after the
     * margins. The whole display is measured, so it is the same in either orientation and the
     * photo cache can make its squares at this size.
     */
    static int panelPx(android.content.Context c) {
        android.util.DisplayMetrics m = new android.util.DisplayMetrics();
        android.view.WindowManager wm = (android.view.WindowManager) c.getSystemService(android.content.Context.WINDOW_SERVICE);
        if (wm != null) wm.getDefaultDisplay().getRealMetrics(m);
        else m = c.getResources().getDisplayMetrics();
        int shorter = Math.min(m.widthPixels, m.heightPixels);
        return Math.max(1, (shorter - 2 * Space.px(c, Space.XL) - Space.px(c, Space.L)) / 3);
    }

    /** home.keyEdge changed. */
    void keyEdgeChanged() { placedRotation = -1; place(); }

    /**
     * Puts the padlock on the screen edge that holds the USB-C port now (it follows the device
     * round in portrait and landscape), centred on it, and keeps the panels clear of it.
     */
    private void place() {
        if (stage == null || padlock == null) return;
        Activity a = (Activity) stage.getContext();
        int rotation = a.getWindowManager().getDefaultDisplay().getRotation();
        if (rotation == placedRotation) return;
        placedRotation = rotation;
        String edge;
        try { edge = Padlock.screenEdge(keyEdge.get(), rotation); } catch (RuntimeException bad) { edge = "bottom"; }
        int gravity;
        switch (edge) {
            case "top": gravity = Gravity.TOP | Gravity.CENTER_HORIZONTAL; break;
            case "left": gravity = Gravity.LEFT | Gravity.CENTER_VERTICAL; break;
            case "right": gravity = Gravity.RIGHT | Gravity.CENTER_VERTICAL; break;
            default: gravity = Gravity.BOTTOM | Gravity.CENTER_HORIZONTAL;
        }
        FrameLayout.LayoutParams lp = new FrameLayout.LayoutParams(padlockPx, padlockPx, gravity);
        int m = Space.px(a, Space.S);
        lp.setMargins(m, m, m, m);
        padlock.setLayoutParams(lp);
        if (lockCaption != null) {
            FrameLayout.LayoutParams cp = new FrameLayout.LayoutParams(FrameLayout.LayoutParams.WRAP_CONTENT, FrameLayout.LayoutParams.WRAP_CONTENT, gravity);
            int off = padlockPx + m;
            cp.setMargins(edge.equals("left") ? off : m, edge.equals("top") ? off : m, edge.equals("right") ? off : m, edge.equals("bottom") ? off : m);
            lockCaption.setLayoutParams(cp);
        }
        // The panels keep a band free along that edge.
        int band = padlockPx + 2 * m;
        for (View v : panelViews) {
            FrameLayout.LayoutParams p = (FrameLayout.LayoutParams) v.getLayoutParams();
            p.setMargins(cornerMargin + (edge.equals("left") ? band : 0), cornerMargin + (edge.equals("top") ? band : 0),
                    cornerMargin + (edge.equals("right") ? band : 0), cornerMargin + (edge.equals("bottom") ? band : 0));
            v.setLayoutParams(p);
        }
    }

    @Override public Object createView(HomeHost host) {
        Activity a = (Activity) host.activity();
        DaysideTheme theme = DaysideTheme.of(a);
        LinearLayout column = new LinearLayout(a);
        column.setOrientation(LinearLayout.VERTICAL);
        column.setGravity(Gravity.CENTER);
        column.setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_YES);

        TextClock time = new TextClock(a);
        time.setFormat12Hour("h:mm");
        time.setFormat24Hour("H:mm");
        theme.style(time, DaysideTheme.Type.NUMERAL, theme.ink, true);
        time.setGravity(Gravity.CENTER);
        column.addView(time);

        TextClock date = new TextClock(a);
        date.setFormat12Hour("EEEE, MMMM d");
        date.setFormat24Hour("EEEE, d MMMM");
        theme.style(date, DaysideTheme.Type.TITLE, theme.ink, false);
        date.setGravity(Gravity.CENTER);
        date.setPadding(0, Space.px(a, Space.S), 0, 0);
        column.addView(date);

        line = theme.text(a, "", DaysideTheme.Type.BODY, theme.inkMuted, false);
        line.setGravity(Gravity.CENTER);
        line.setPadding(0, Space.px(a, Space.XL), 0, 0);
        column.addView(line);

        ImageButton off = new ImageButton(a);
        off.setImageResource(dev.daysidestation.dayside.shellkit.R.drawable.dayside_ic_power);
        off.setImageTintList(ColorStateList.valueOf(theme.inkMuted));
        off.setBackground(theme.pressable(DaysideTheme.round(0x00000000, Space.px(a, Space.XL))));
        off.setScaleType(ImageView.ScaleType.CENTER);
        off.setContentDescription("Screen off");
        off.setTooltipText("Screen off");
        UiTelemetry.tag(off, "home.screen_off");
        off.setOnClickListener(v -> screenOff.run());
        int size = Space.px(a, 48);
        LinearLayout.LayoutParams under = new LinearLayout.LayoutParams(size, size);
        under.topMargin = Space.px(a, Space.L);
        column.addView(off, under);

        openBar = new LinearLayout(a);
        openBar.setOrientation(LinearLayout.VERTICAL);
        openBar.setGravity(Gravity.CENTER_HORIZONTAL);
        openBar.setPadding(0, Space.px(a, Space.XL), 0, 0);
        openLine = theme.text(a, "", DaysideTheme.Type.TITLE, theme.ink, true);
        openLine.setGravity(Gravity.CENTER);
        openBar.addView(openLine);
        LinearLayout buttons = new LinearLayout(a);
        buttons.setOrientation(LinearLayout.HORIZONTAL);
        buttons.setPadding(0, Space.px(a, Space.M), 0, 0);
        openPhone = pill(a, theme, "Open Dayside", true, "home.parent.open_phone", v -> opened.openPhone());
        // No code again: only while open for an adult (refresh hides it otherwise).
        switchUser = pill(a, theme, "Switch user", false, "home.parent.switch", v -> {
            if (opened.forWhom() != null && parent != null) parent.openWho();
        });
        endKid = pill(a, theme, "End and lock", false, "home.kid.end", v -> {
            if (confirming) { confirming = false; opened.endKid(); refresh(); }
            else { confirming = true; refresh(); }
        });
        notYet = pill(a, theme, "Not yet", false, "home.kid.end_cancelled", v -> { confirming = false; refresh(); });
        for (View b : new View[] { openPhone, switchUser, notYet, endKid }) {
            LinearLayout.LayoutParams bp = new LinearLayout.LayoutParams(LinearLayout.LayoutParams.WRAP_CONTENT, LinearLayout.LayoutParams.WRAP_CONTENT);
            bp.setMarginStart(Space.px(a, Space.S));
            bp.setMarginEnd(Space.px(a, Space.S));
            buttons.addView(b, bp);
        }
        openBar.addView(buttons, new LinearLayout.LayoutParams(LinearLayout.LayoutParams.WRAP_CONTENT, LinearLayout.LayoutParams.WRAP_CONTENT));
        openBar.setVisibility(View.GONE);
        column.addView(openBar);

        // The panels sit in the screen's four corners, each a third of the shorter edge, so the
        // clock keeps the middle in either orientation.
        int margin = Space.px(a, Space.XL);
        panelPx = panelPx(a);
        FrameLayout frame = new FrameLayout(a);
        frame.setBackgroundColor(theme.background);
        frame.addView(column, new FrameLayout.LayoutParams(FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.MATCH_PARENT));
        stage = frame;
        cornerMargin = margin;
        buildPanels(a, theme);

        padlockPx = Space.px(a, 56);
        padlock = new Padlock(a, theme.inkMuted, theme.primary, theme.background);
        frame.addView(padlock, new FrameLayout.LayoutParams(padlockPx, padlockPx, Gravity.BOTTOM | Gravity.CENTER_HORIZONTAL));
        padlock.setOpen(unlocked, true);
        lockCaption = theme.text(a, "Lock", DaysideTheme.Type.LABEL, theme.primary, true);
        lockCaption.setGravity(Gravity.CENTER);
        lockCaption.setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_NO);
        lockCaption.setOnClickListener(v -> padlock.performClick());
        frame.addView(lockCaption, new FrameLayout.LayoutParams(FrameLayout.LayoutParams.WRAP_CONTENT, FrameLayout.LayoutParams.WRAP_CONTENT));
        // Open for an adult, a tap on the padlock locks (it reads "Lock" then). Locked, or a
        // child's session, a long press asks for the parent code.
        padlock.setOnClickListener(v -> { if (opened.forWhom() != null) opened.lock(); });
        parent = new ParentMenu(a, frame, parentActions);
        space = new KidSpace(a, kid, parent);
        frame.addView(space.root, new FrameLayout.LayoutParams(FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.MATCH_PARENT));
        padlock.setOnLongClickListener(v -> {
            if (opened.forWhom() == null && parent != null && !parent.isOpen()) parent.openPad();
            return true;
        });
        UiTelemetry.tag(padlock, "home.parent.padlock");
        returnButton = pill(a, theme, "Return to Dayside", true, "home.android.return", v -> opened.returnToDayside());
        frame.addView(returnButton, new FrameLayout.LayoutParams(FrameLayout.LayoutParams.WRAP_CONTENT,
                FrameLayout.LayoutParams.WRAP_CONTENT, Gravity.CENTER));
        placedRotation = -1;
        place();
        drift(false);
        // The activity keeps itself across a turn of the device: place again when it turns.
        frame.addOnLayoutChangeListener((v, l, t, r, b, ol, ot, or, ob) -> {
            if (r - l != or - ol || b - t != ob - ot) v.post(this::place);
        });
        refresh();
        return frame;
    }

    private static TextView pill(Activity a, DaysideTheme theme, String text, boolean primary, String tag, View.OnClickListener click) {
        TextView b = theme.text(a, text, DaysideTheme.Type.LABEL, primary ? theme.onPrimary : theme.ink, true);
        b.setGravity(Gravity.CENTER);
        int ph = Space.px(a, Space.XL);
        b.setPadding(ph, 0, ph, 0);
        b.setMinHeight(Space.px(a, 48));
        b.setBackground(theme.pressable(DaysideTheme.round(primary ? theme.primary : theme.surfaceVariant, theme.radius(DaysideTheme.Radius.LARGE))));
        UiTelemetry.tag(b, tag);
        b.setOnClickListener(click);
        return b;
    }

    /** Main thread. */
    void refresh() {
        if (returnButton != null) returnButton.setVisibility(opened.visitingAndroid() ? View.VISIBLE : View.GONE);
        if (openBar != null) {
            String who = opened.forWhom();
            String kid = who == null ? opened.kid() : null;
            if (kid == null) confirming = false;
            openLine.setText(who != null ? "Open for " + who
                    : kid != null ? (confirming ? "End " + kid + "'s time and lock the tablet?" : kid + "'s time") : "");
            openBar.setVisibility(who == null && kid == null ? View.GONE : View.VISIBLE);
            openPhone.setVisibility(who != null ? View.VISIBLE : View.GONE);
            switchUser.setVisibility(who != null ? View.VISIBLE : View.GONE);
            lockCaption.setVisibility(who != null ? View.VISIBLE : View.GONE);
            endKid.setVisibility(kid != null ? View.VISIBLE : View.GONE);
            notYet.setVisibility(kid != null && confirming ? View.VISIBLE : View.GONE);
            ((TextView) endKid).setTextColor(confirming ? DaysideTheme.of(endKid.getContext()).onPrimary : DaysideTheme.of(endKid.getContext()).ink);
            endKid.setBackground(DaysideTheme.of(endKid.getContext()).pressable(DaysideTheme.round(confirming ? DaysideTheme.of(endKid.getContext()).primary
                    : DaysideTheme.of(endKid.getContext()).surfaceVariant, DaysideTheme.of(endKid.getContext()).radius(DaysideTheme.Radius.LARGE))));
        }
        if (space != null) space.refresh();
        TextView v = line;
        if (v == null) return;
        String s = status.line();
        v.setText(s == null ? "" : s);
        v.setVisibility(s == null || s.isEmpty() ? View.GONE : View.VISIBLE);
    }

    /** The panel list changed (home.panels): rebuild the panels. Main thread. */
    void panelsChanged() {
        if (stage == null) return;
        Activity a = (Activity) stage.getContext();
        buildPanels(a, DaysideTheme.of(a));
        if (running) fillAll();
    }

    private void buildPanels(Activity a, DaysideTheme theme) {
        for (View v : panelViews) stage.removeView(v);
        panelViews.clear();
        int n = Math.min(CORNERS.length, Math.max(0, panels.count()));
        layers = new ImageView[n][];
        final float radius = theme.radius(DaysideTheme.Radius.LARGE);
        for (int i = 0; i < n; i++) {
            FrameLayout panel = new FrameLayout(a);
            panel.setBackground(DaysideTheme.round(theme.surfaceVariant, radius));
            panel.setOutlineProvider(new ViewOutlineProvider() {
                @Override public void getOutline(View v, Outline o) { o.setRoundRect(0, 0, v.getWidth(), v.getHeight(), radius); }
            });
            panel.setClipToOutline(true);
            panel.setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_NO_HIDE_DESCENDANTS);
            ImageView back = layer(a), front = layer(a);
            front.setAlpha(0f);
            panel.addView(back);
            panel.addView(front);
            layers[i] = new ImageView[] { back, front };
            if (panels.opens(i)) {
                final int which = i;
                panel.setOnClickListener(v -> panels.open(which));
                UiTelemetry.tag(panel, "home.panel.open");
            }
            FrameLayout.LayoutParams lp = new FrameLayout.LayoutParams(panelPx, panelPx, CORNERS[i]);
            lp.setMargins(cornerMargin, cornerMargin, cornerMargin, cornerMargin);
            stage.addView(panel, 0, lp);
            panelViews.add(panel);
        }
        placedRotation = -1;
        place();
    }

    private static ImageView layer(Activity a) {
        ImageView v = new ImageView(a);
        v.setScaleType(ImageView.ScaleType.CENTER_CROP);
        v.setLayoutParams(new FrameLayout.LayoutParams(FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.MATCH_PARENT));
        return v;
    }

    private void fillAll() { for (int i = 0; i < layers.length; i++) show(i, false); }

    /** Show a photo at once in every panel that has none (its first batch just arrived). Main thread. */
    void fillEmpty() {
        if (!running) return;
        for (int i = 0; i < layers.length; i++) if (layers[i][0].getDrawable() == null) show(i, false);
    }

    /** Decode panel i's next photo off the main thread, then show it (crossfaded when fade). */
    private void show(final int i, final boolean fade) {
        final ImageView[][] at = layers;
        final int size = panelPx;
        decoder.execute(() -> {
            String path;
            try { path = panels.next(i); } catch (RuntimeException e) { return; }
            final Bitmap b = path == null ? null : decode(path, size);
            if (b == null) return;
            ui.post(() -> {
                if (at != layers || i >= at.length) return;
                ImageView back = at[i][0], front = at[i][1];
                if (!fade || back.getDrawable() == null) {
                    back.setImageBitmap(b);
                    return;
                }
                front.animate().cancel();
                front.setImageBitmap(b);
                front.setAlpha(0f);
                front.animate().alpha(1f).setDuration(FADE_MS).withEndAction(() -> {
                    back.setImageBitmap(b);
                    front.setAlpha(0f);
                    front.setImageDrawable(null);
                }).start();
            });
        });
    }

    /** A photo decoded at about panel size (the smallest power-of-two step not under it), RGB_565. */
    static Bitmap decode(String path, int size) {
        try {
            BitmapFactory.Options bounds = new BitmapFactory.Options();
            bounds.inJustDecodeBounds = true;
            BitmapFactory.decodeFile(path, bounds);
            if (bounds.outWidth <= 0 || bounds.outHeight <= 0) return null;
            BitmapFactory.Options o = new BitmapFactory.Options();
            o.inSampleSize = sampleSize(bounds.outWidth, bounds.outHeight, size);
            o.inPreferredConfig = Bitmap.Config.RGB_565;
            return BitmapFactory.decodeFile(path, o);
        } catch (RuntimeException | OutOfMemoryError e) {
            return null;
        }
    }

    static int sampleSize(int w, int h, int size) {
        int s = 1;
        while (size > 0 && w / (s * 2) >= size && h / (s * 2) >= size) s *= 2;
        return s;
    }

    /** The capability stopped: no more decoding. */
    void close() { decoder.shutdownNow(); }

    @Override public void onDetached() {
        running = false;
        ui.removeCallbacks(turn);
        line = null;
        stage = null;
        panelViews.clear();
        if (padlock != null) padlock.close();
        padlock = null;
        if (parent != null) parent.shutdown();
        parent = null;
        if (space != null) space.shutdown();
        space = null;
        lockCaption = null;
        layers = new ImageView[0][];
    }

    @Override public void onResumed() {
        refresh();
        if (running) return;
        running = true;
        fillAll();
        ui.postDelayed(turn, PanelPlan.untilNextTurn(System.currentTimeMillis()));
    }

    void cancelEscape() {
        if (parent != null) parent.cancelEscape();
    }

    @Override public void onBack() {
        if (parent != null && parent.isOpen()) parent.close();
    }

    @Override public void onPaused() {
        cancelEscape();
        running = false;
        ui.removeCallbacks(turn);
    }
}
