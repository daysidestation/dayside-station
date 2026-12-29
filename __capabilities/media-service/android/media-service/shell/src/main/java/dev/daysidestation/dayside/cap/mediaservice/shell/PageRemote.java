package dev.daysidestation.dayside.cap.mediaservice.shell;

import android.animation.ValueAnimator;
import android.content.Context;
import android.content.res.ColorStateList;
import android.graphics.Bitmap;
import android.graphics.Canvas;
import android.graphics.Paint;
import android.graphics.RectF;
import android.os.Bundle;
import android.text.TextUtils;
import android.util.LruCache;
import android.view.GestureDetector;
import android.view.Gravity;
import android.view.HapticFeedbackConstants;
import android.view.MotionEvent;
import android.view.ScaleGestureDetector;
import android.view.VelocityTracker;
import android.view.View;
import android.view.ViewConfiguration;
import android.view.ViewGroup;
import android.view.accessibility.AccessibilityNodeInfo;
import android.widget.BaseAdapter;
import android.widget.FrameLayout;
import android.widget.ImageButton;
import android.widget.ImageView;
import android.widget.LinearLayout;
import android.widget.ListView;
import android.widget.OverScroller;
import android.widget.TextView;

import dev.daysidestation.dayside.shellkit.DaysideTheme;
import dev.daysidestation.dayside.shellkit.DaysideTheme.Type;
import dev.daysidestation.dayside.shellkit.Motion;
import dev.daysidestation.dayside.shellkit.PictureTile;
import dev.daysidestation.dayside.shellkit.PlaylistArtwork;
import dev.daysidestation.dayside.shellkit.Space;
import dev.daysidestation.dayside.shellkit.UiTelemetry;

import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.ExecutorService;

/**
 * The magazine open on a screen, held in the hand: the same pages, which the screen follows (PHONE: phone.md).
 *
 * <p>Whole page showing, one finger turns it. Zoomed in, one finger moves around it and never turns it: the edge is
 * a wall. Two fingers zoom, and a double tap zooms in and out again. A page is only turned by a touch that began on
 * the whole page and stayed one finger, so zooming out never runs into a turn. The rail under the page is for looking
 * ahead: scrolling it changes nothing, a tap goes there. Pulled up, it is the whole list.
 */
final class PageRemote extends FrameLayout {
    interface Host extends PageLink.Wire {
        void close();
        void devices();
        void more();
        void note(String name, Object... kv);
    }

    /** Wide enough for the whole page, and for a page zoomed in as far as it goes. */
    private static final int PAGE_PX = 1200, SHARP_PX = 2160;
    /** What the screen says is ours to follow again this long after a finger last moved the page here. */
    private static final long MINE_MS = 2500;
    private static final long CHROME_MS = 3500;
    /** A picture that did not come is asked for again after this. */
    private static final long RETRY_MS = 4000;

    private final Host host;
    private final ExecutorService io;
    private final PageLink link;
    private final PageLens lens = new PageLens();
    private final Stage stage;
    private final Rail rail;
    private final LinearLayout column, chrome;
    private final TextView where, name, notice;
    private final ImageButton listButton, moreButton, closeButton;
    private final View grip;
    private DaysideTheme theme;
    private Pages list;

    private PageBook book;
    private List<int[]> groups = new ArrayList<>();
    private boolean pairs;
    private int at;
    /** The page asked for and not yet reported by the screen, and since when; 0 for none. */
    private int awaited;
    private long awaitedAt, movedAt;
    private DeviceSurface.Reading told;
    private boolean canClose;

    private final Map<String, Bitmap> pictures = new HashMap<>();
    private final java.util.Set<String> loading = new java.util.HashSet<>();
    private final Map<String, Long> failed = new HashMap<>();
    private final LruCache<String, Bitmap> thumbs = new LruCache<String, Bitmap>(16 * 1024) {
        @Override protected int sizeOf(String key, Bitmap b) { return b.getByteCount() / 1024; }
    };

    PageRemote(Context context, DaysideTheme theme, ExecutorService io, Host host) {
        super(context);
        this.host = host;
        this.io = io;
        this.theme = theme;
        link = new PageLink(host);
        setClickable(true);

        column = new LinearLayout(context);
        column.setOrientation(LinearLayout.VERTICAL);
        stage = new Stage(context);
        column.addView(stage, new LinearLayout.LayoutParams(-1, 0, 1));
        grip = new View(context);
        LinearLayout.LayoutParams gripLp = new LinearLayout.LayoutParams(dp(32), dp(4));
        gripLp.gravity = Gravity.CENTER_HORIZONTAL;
        gripLp.topMargin = dp(Space.S);
        column.addView(grip, gripLp);
        rail = new Rail(context);
        UiTelemetry.tag(rail, "device.pages.rail");
        column.addView(rail, new LinearLayout.LayoutParams(-1, dp(Rail.HEIGHT_DP)));
        addView(column, new LayoutParams(-1, -1));

        chrome = new LinearLayout(context);
        chrome.setGravity(Gravity.CENTER_VERTICAL);
        chrome.setPadding(dp(Space.L), dp(Space.XS), dp(Space.XS), dp(Space.XS));
        LinearLayout words = new LinearLayout(context);
        words.setOrientation(LinearLayout.VERTICAL);
        words.setGravity(Gravity.CENTER_VERTICAL);
        words.setMinimumHeight(dp(48));
        words.setOnClickListener(v -> host.devices());
        UiTelemetry.tag(words, "device.pages.where");
        where = oneLine();
        name = oneLine();
        words.addView(name);
        words.addView(where);
        chrome.addView(words, new LinearLayout.LayoutParams(0, -2, 1));
        listButton = button(R.drawable.dayside_np_pages, "All pages", "device.pages.list", v -> openList());
        moreButton = button(R.drawable.dayside_np_more, "More options", "device.pages.more", v -> host.more());
        closeButton = button(R.drawable.dayside_np_remove, "Close document", "device.pages.close", v -> { tick(); host.close(); });
        for (View v : new View[] { listButton, moreButton, closeButton }) chrome.addView(v, new LinearLayout.LayoutParams(dp(48), dp(48)));
        addView(chrome, new LayoutParams(-1, -2, Gravity.TOP));

        notice = oneLine();
        notice.setGravity(Gravity.CENTER);
        notice.setPadding(dp(Space.L), dp(Space.S), dp(Space.L), dp(Space.S));
        notice.setVisibility(GONE);
        notice.setAccessibilityLiveRegion(ACCESSIBILITY_LIVE_REGION_POLITE);
        LayoutParams noticeLp = new LayoutParams(-2, -2, Gravity.BOTTOM | Gravity.CENTER_HORIZONTAL);
        noticeLp.bottomMargin = dp(Rail.HEIGHT_DP + Space.XXL);
        addView(notice, noticeLp);
        style(theme);
    }

    private TextView oneLine() {
        TextView v = new TextView(getContext());
        v.setSingleLine(true);
        v.setEllipsize(TextUtils.TruncateAt.END);
        return v;
    }

    private ImageButton button(int icon, String said, String tag, OnClickListener does) {
        ImageButton b = new ImageButton(getContext());
        b.setImageResource(icon);
        b.setScaleType(ImageView.ScaleType.FIT_CENTER);
        b.setPadding(dp(12), dp(12), dp(12), dp(12));
        b.setContentDescription(said);
        b.setTooltipText(said);
        b.setOnClickListener(does);
        UiTelemetry.tag(b, tag);
        return b;
    }

    void style(DaysideTheme t) {
        theme = t;
        setBackgroundColor(t.background);
        t.style(name, Type.LABEL, t.ink, true);
        t.style(where, Type.CAPTION, t.inkMuted, false);
        t.style(notice, Type.LABEL, t.ink, false);
        notice.setBackground(DaysideTheme.round(t.surfaceContainerHigh, dp(20)));
        grip.setBackground(DaysideTheme.round(t.outline, dp(2)));
        chrome.setBackgroundColor(DaysideTheme.withAlpha(t.background, 0xe6));
        for (ImageButton b : new ImageButton[] { listButton, moreButton, closeButton }) {
            b.setImageTintList(ColorStateList.valueOf(t.ink));
            b.setBackground(t.pressable(DaysideTheme.round(0x00000000, dp(24))));
        }
        stage.invalidate();
        rail.invalidate();
    }

    // ── what is open ─────────────────────────────────────────────────────────

    PageBook book() { return book; }

    /** Another magazine, or none: everything of the last one goes. */
    void open(PageBook next) {
        if (next == book) return;
        link.drop();
        book = next;
        told = null;
        awaited = 0;
        groups = new ArrayList<>();
        pictures.clear();
        loading.clear();
        failed.clear();
        thumbs.evictAll();
        closeList(false);
        lens.reset();
        stage.still();
        if (next != null) showChrome(true);
    }

    /** The document as the screen reports it, and the screen's name. */
    void show(DeviceSurface.Reading open, String screen) {
        if (book == null || open == null) return;
        String title = book.title.isEmpty() ? "Magazine" : book.title;
        if (!title.contentEquals(name.getText())) name.setText(title);
        if (!screen.contentEquals(where.getText())) where.setText(screen);
        canClose = open.actions == null || open.actions.contains("close");
        closeButton.setVisibility(canClose ? VISIBLE : GONE);

        long now = now();
        boolean first = told == null, double_ = open.pairs();
        DeviceSurface.Reading was = told;
        if (first || double_ != pairs) {
            int here = first ? open.page : groups.get(at)[0];
            pairs = double_;
            groups = book.groups(pairs);
            at = PageBook.groupOf(groups, here);
            rail.rebuild();
            stage.still();
        }
        told = open;
        if (awaited > 0 && PageBook.groupOf(groups, awaited) == PageBook.groupOf(groups, open.page)) awaited = 0;
        boolean waiting = awaited > 0 && now - awaitedAt < 5000;
        if (!waiting) awaited = 0;
        // A page turned on the screen, or by another remote, or one asked for here that never came.
        if (!waiting && link.idle() && !stage.touched() && PageBook.groupOf(groups, open.page) != at) land(PageBook.groupOf(groups, open.page), false);
        boolean mine = !link.idle() || stage.touched() || now - movedAt < MINE_MS;
        // What the screen says after a move here is that move, held inside its own shape: the page here stays put.
        if (!mine && (first || !was.sameView(open))) {
            if (first || Math.abs(open.zoom - lens.zoom) > 0.02f || !lens.whole()) lens.set(open.zoom, open.x, open.y);
            stage.changed();
        }
        if (first) { rail.centre(false); stage.changed(); }
    }

    /** One line over the page for a moment: a command that did not get through. */
    void say(String line) {
        notice.setText(line);
        notice.setVisibility(line.isEmpty() ? GONE : VISIBLE);
        removeCallbacks(unsay);
        postDelayed(unsay, 4000);
    }
    private final Runnable unsay = () -> hideNotice();
    private void hideNotice() { notice.setVisibility(GONE); }

    /** The screen did not take the page: back to where it is. */
    void refused() {
        awaited = 0;
        if (told != null && !groups.isEmpty()) land(PageBook.groupOf(groups, told.page), false);
    }

    /** Back: closes the list, then goes back to the whole page; false when there is nothing to undo. */
    boolean back() {
        if (list != null) { closeList(true); return true; }
        if (!lens.whole()) { stage.zoomTo(1f, stage.getWidth() / 2f, stage.getHeight() / 2f); return true; }
        return false;
    }

    /** Whether a drag down may put the whole screen away: not while it moves the page or the list. */
    boolean ownsDrag() { return list != null || !lens.whole(); }

    /** Goes to a group from here: the page moves at once and the screen follows. The zoom stays, from the page's top. */
    private void go(int group, String how) {
        if (group < 0 || group >= groups.size()) return;
        boolean same = group == at;
        if (!same) {
            performHapticFeedback(HapticFeedbackConstants.CLOCK_TICK);
            land(group, true);
            awaited = groups.get(group)[0];
            awaitedAt = movedAt = now();
            link.page(awaited);
            if (!lens.whole()) tell();
        }
        host.note("device.pages.go", "how", how, "page", groups.get(group)[0], "same", same);
    }

    private void land(int group, boolean top) {
        at = group;
        if (!lens.whole()) lens.set(lens.zoom, top ? (book.rtl ? 1f : 0f) : lens.x, top ? 0f : lens.y);
        stage.still();
        stage.changed();
        rail.centre(true);
    }

    private void tell() {
        movedAt = now();
        link.view(groups.get(at)[0], lens.zoom, lens.x, lens.y);
    }

    private static long now() { return android.os.SystemClock.elapsedRealtime(); }
    private void tick() { performHapticFeedback(HapticFeedbackConstants.VIRTUAL_KEY); }
    private int dp(int v) { return Space.px(getContext(), v); }
    private boolean wide() { return getWidth() > getHeight(); }

    // ── the bar over the page ────────────────────────────────────────────────

    private final Runnable hideChrome = () -> showChrome(false);

    private void showChrome(boolean on) {
        removeCallbacks(hideChrome);
        chrome.animate().cancel();
        if (on) {
            chrome.setVisibility(VISIBLE);
            chrome.animate().alpha(1f).setDuration(Motion.SHORT_MS).start();
            // TalkBack finds its keys by going through them: they stay.
            android.view.accessibility.AccessibilityManager am = getContext().getSystemService(android.view.accessibility.AccessibilityManager.class);
            if (am == null || !am.isTouchExplorationEnabled()) postDelayed(hideChrome, CHROME_MS);
        } else {
            chrome.animate().alpha(0f).setDuration(Motion.SHORT_MS).withEndAction(() -> chrome.setVisibility(INVISIBLE)).start();
        }
        fitRail(on);
    }

    /** On its side the phone is short: the rail comes and goes with the bar, so the page has the height. */
    private void fitRail(boolean chromeUp) {
        int v = wide() && !chromeUp ? GONE : VISIBLE;
        if (rail.getVisibility() != v) { rail.setVisibility(v); grip.setVisibility(v); }
    }

    @Override protected void onSizeChanged(int w, int h, int ow, int oh) {
        super.onSizeChanged(w, h, ow, oh);
        post(() -> { fitRail(chrome.getVisibility() == VISIBLE); if (list != null) list.fit(); });
    }

    // ── pictures ─────────────────────────────────────────────────────────────

    /** A page's picture at {@code width}, or null while it is fetched. */
    private Bitmap picture(int page, int width) {
        String key = page + "@" + width;
        Bitmap b = pictures.get(key);
        if (b == null) fetch(key, book.page(page).at(width), 3 * width, false);
        return b;
    }

    private Bitmap thumb(int page) {
        String key = page + "@t";
        Bitmap b = thumbs.get(key);
        if (b == null) fetch(key, book.page(page).thumbnail, 1000, true);
        return b;
    }

    private void fetch(String key, String url, int maxSide, boolean small) {
        Long no = failed.get(key);
        if (io.isShutdown() || no != null && now() - no < RETRY_MS || !loading.add(key)) return;
        final PageBook of = book;
        io.execute(() -> {
            Bitmap b = PlaylistArtwork.page(url, maxSide);
            post(() -> {
                if (of != book) return;
                loading.remove(key);
                if (b == null) {
                    failed.put(key, now());
                    postDelayed(() -> { ready(); redraw(); }, RETRY_MS + 100);
                    return;
                }
                if (small) thumbs.put(key, b); else pictures.put(key, b);
                redraw();
            });
        });
    }

    private void redraw() {
        stage.invalidate();
        rail.invalidate();
        if (list != null) list.pictures();
    }

    /** The pages before, here and after are kept ready; the sharp copy only of the one zoomed into. */
    private void ready() {
        if (book == null || groups.isEmpty()) return;
        java.util.Set<String> keep = new java.util.HashSet<>();
        for (int g : new int[] { at, at + 1, at - 1 }) {
            if (g < 0 || g >= groups.size()) continue;
            for (int n = groups.get(g)[0]; n <= groups.get(g)[1]; n++) { keep.add(n + "@" + PAGE_PX); picture(n, PAGE_PX); }
        }
        for (int n = groups.get(at)[0]; n <= groups.get(at)[1]; n++) {
            keep.add(n + "@" + SHARP_PX);
            if (sharp(n)) picture(n, SHARP_PX);
        }
        pictures.keySet().retainAll(keep);
    }

    private boolean sharp(int page) { return lens.fitH * lens.zoom * book.page(page).aspect > PAGE_PX * 1.15f; }

    private final Paint photo = new Paint(Paint.FILTER_BITMAP_FLAG | Paint.ANTI_ALIAS_FLAG), fill = new Paint(Paint.ANTI_ALIAS_FLAG);
    private final RectF box = new RectF();

    private void drawGroup(Canvas c, int group, float left, float top, float height, boolean small) {
        int[] g = groups.get(group);
        int count = g[1] - g[0] + 1;
        float x = left;
        for (int i = 0; i < count; i++) {
            int n = book.rtl ? g[1] - i : g[0] + i;
            float w = height * book.page(n).aspect;
            box.set(x, top, x + w, top + height);
            x += w;
            if (!c.quickReject(box, Canvas.EdgeType.AA)) {
                Bitmap b = null;
                if (!small) {
                    b = pictures.get(n + "@" + SHARP_PX);
                    if (b == null) b = pictures.get(n + "@" + PAGE_PX);
                }
                if (b == null) b = thumb(n);
                if (b != null) c.drawBitmap(b, null, box, photo);
                else { fill.setStyle(Paint.Style.FILL); fill.setColor(theme.surfaceVariant); c.drawRect(box, fill); }
            }
        }
    }

    // ── the page ─────────────────────────────────────────────────────────────

    private final class Stage extends View {
        private final int slop, flingMin, flingMax;
        private final ScaleGestureDetector pinch;
        private final GestureDetector taps;
        private final OverScroller glide = new OverScroller(getContext());
        private VelocityTracker speed;
        private ValueAnimator moving;
        /** The page being turned, in pixels from its place; and how far the finger pulls past the wall. */
        private float slide, pullX, pullY;
        private float downX, downY, lastX, lastY;
        private int glideX, glideY;
        private boolean finger, dragging, turning;
        /** This touch began on the whole page and has been one finger all along: only then may it turn the page. */
        private boolean mayTurn;

        Stage(Context c) {
            super(c);
            ViewConfiguration vc = ViewConfiguration.get(c);
            slop = vc.getScaledTouchSlop();
            flingMin = Math.max(vc.getScaledMinimumFlingVelocity(), dp(300));
            flingMax = vc.getScaledMaximumFlingVelocity();
            pinch = new ScaleGestureDetector(c, new ScaleGestureDetector.SimpleOnScaleGestureListener() {
                private float fx, fy;
                @Override public boolean onScaleBegin(ScaleGestureDetector d) { fx = d.getFocusX(); fy = d.getFocusY(); return true; }
                @Override public boolean onScale(ScaleGestureDetector d) {
                    // Two fingers that also move carry the page with them.
                    lens.drag(d.getFocusX() - fx, d.getFocusY() - fy);
                    fx = d.getFocusX(); fy = d.getFocusY();
                    lens.zoomAt(d.getScaleFactor(), fx, fy);
                    tell();
                    changed();
                    return true;
                }
            });
            pinch.setQuickScaleEnabled(false);
            taps = new GestureDetector(c, new GestureDetector.SimpleOnGestureListener() {
                @Override public boolean onSingleTapConfirmed(MotionEvent e) { showChrome(chrome.getVisibility() != VISIBLE); return true; }
                @Override public boolean onDoubleTap(MotionEvent e) {
                    boolean in = lens.whole();
                    zoomTo(in ? PageLens.DOUBLE_TAP : 1f, e.getX(), e.getY());
                    host.note("device.pages.zoom", "how", "double-tap", "in", in);
                    return true;
                }
            });
            setFocusable(true);
        }

        boolean touched() { return finger || moving != null || !glide.isFinished(); }

        /** No turn, glide or pull under way. */
        void still() {
            if (moving != null) { ValueAnimator m = moving; moving = null; m.cancel(); }
            glide.forceFinished(true);
            slide = pullX = pullY = 0;
            invalidate();
        }

        void changed() {
            size();
            ready();
            if (book != null && !groups.isEmpty()) setContentDescription(book.said(groups.get(at)) + (lens.whole() ? "" : ", zoomed in"));
            invalidate();
        }

        private void size() { if (book != null && !groups.isEmpty()) lens.size(getWidth(), getHeight(), book.aspect(groups.get(at))); }

        @Override protected void onSizeChanged(int w, int h, int ow, int oh) { still(); changed(); }

        void zoomTo(float zoom, float fx, float fy) {
            still();
            size();
            float from = lens.zoom, x = lens.x, y = lens.y;
            PageLens end = new PageLens();
            end.size(lens.viewW, lens.viewH, book.aspect(groups.get(at)));
            end.set(from, x, y);
            end.zoomAt(zoom / from, fx, fy);
            // The screen makes the same move in one step of its own.
            movedAt = now();
            link.view(groups.get(at)[0], end.zoom, end.x, end.y);
            run(0f, 1f, Motion.MOVE_MS, v -> lens.set(from + (end.zoom - from) * v, x + (end.x - x) * v, y + (end.y - y) * v), () -> { lens.set(end.zoom, end.x, end.y); changed(); });
        }

        private void run(float from, float to, long ms, java.util.function.Consumer<Float> step, Runnable end) {
            ValueAnimator a = ValueAnimator.ofFloat(from, to);
            a.setDuration(ms);
            a.setInterpolator(Motion.standard());
            a.addUpdateListener(v -> { if (moving == a) { step.accept((Float) v.getAnimatedValue()); invalidate(); } });
            a.addListener(new android.animation.AnimatorListenerAdapter() {
                @Override public void onAnimationEnd(android.animation.Animator done) {
                    if (moving != a) return;
                    moving = null;
                    end.run();
                }
            });
            moving = a;
            a.start();
        }

        @Override public boolean onTouchEvent(MotionEvent e) {
            if (book == null || groups.isEmpty()) return false;
            size();
            int action = e.getActionMasked();
            if (action == MotionEvent.ACTION_DOWN) {
                // A page still sliding in is in its place at once: a fast reader is never held up.
                still();
                finger = true;
                dragging = turning = false;
                mayTurn = lens.whole();
                downX = lastX = e.getX();
                downY = lastY = e.getY();
                if (speed == null) speed = VelocityTracker.obtain(); else speed.clear();
            }
            if (action == MotionEvent.ACTION_POINTER_DOWN) {
                mayTurn = false;
                if (turning) { turning = false; slide = 0; }
            }
            if (speed != null) speed.addMovement(e);
            pinch.onTouchEvent(e);
            taps.onTouchEvent(e);
            switch (action) {
                case MotionEvent.ACTION_POINTER_DOWN:
                case MotionEvent.ACTION_POINTER_UP: {
                    // The finger that stays goes on from where it is.
                    int gone = action == MotionEvent.ACTION_POINTER_UP ? e.getActionIndex() : -1, stays = gone == 0 ? 1 : 0;
                    lastX = e.getX(stays); lastY = e.getY(stays);
                    downX = lastX; downY = lastY;
                    dragging = false;
                    if (speed != null) speed.clear();
                    return true;
                }
                case MotionEvent.ACTION_MOVE:
                    if (e.getPointerCount() == 1) move(e.getX(), e.getY());
                    return true;
                case MotionEvent.ACTION_UP:
                case MotionEvent.ACTION_CANCEL:
                    finger = false;
                    release(action == MotionEvent.ACTION_UP);
                    return true;
                default: return true;
            }
        }

        private void move(float x, float y) {
            if (!dragging) {
                if (Math.hypot(x - downX, y - downY) < slop) return;
                dragging = true;
                turning = mayTurn && Math.abs(x - downX) > Math.abs(y - downY);
                lastX = x; lastY = y;
                getParent().requestDisallowInterceptTouchEvent(true);
                return;
            }
            float dx = x - lastX, dy = y - lastY;
            lastX = x; lastY = y;
            if (turning) {
                slide += dx;
                // Before the first page and after the last there is nothing: it gives a little and no more.
                if (neighbour(slide) < 0) slide = Math.signum(slide) * Math.min(Math.abs(slide), dp(48));
                invalidate();
            } else if (!lens.whole()) {
                float[] past = lens.drag(dx, dy);
                pullX = pull(pullX, past[0], dx);
                pullY = pull(pullY, past[1], dy);
                tell();
                invalidate();
            }
        }

        /** The wall gives by a quarter of the finger's way, at most 24 dp, and takes it back first. */
        private float pull(float now, float past, float moved) {
            float next = past != 0 ? now + past * 0.25f : now != 0 && Math.signum(moved) != Math.signum(now) ? now + moved * 0.25f : now;
            if (now != 0 && Math.signum(next) != Math.signum(now)) next = 0;
            return PageLens.clamp(next, -dp(24), dp(24));
        }

        private int neighbour(float dx) {
            int step = dx == 0 ? 0 : (dx < 0) != book.rtl ? 1 : -1, to = at + step;
            return step != 0 && to >= 0 && to < groups.size() ? to : -1;
        }

        private void release(boolean lifted) {
            float vx = 0, vy = 0;
            if (speed != null) {
                speed.computeCurrentVelocity(1000, flingMax);
                vx = speed.getXVelocity(); vy = speed.getYVelocity();
                speed.recycle();
                speed = null;
            }
            if (turning) {
                turning = false;
                int to = lifted && PageLens.turn(slide, vx, getWidth(), flingMin) != 0 ? neighbour(slide) : -1;
                float from = slide;
                if (to < 0) { run(from, 0, Motion.SHORT_MS, v -> slide = v, () -> slide = 0); return; }
                // The page here is the new one from now on; what slides is only its picture coming in.
                float width = getWidth() + dp(Space.L);
                go(to, "swipe");
                float start = from < 0 ? from + width : from - width;
                slide = start;
                run(start, 0, Motion.MOVE_MS, v -> slide = v, () -> slide = 0);
                return;
            }
            if (!lens.whole() && lens.zoom < PageLens.WHOLE) { zoomTo(1f, getWidth() / 2f, getHeight() / 2f); return; }
            if (pullX != 0 || pullY != 0) {
                float px = pullX, py = pullY;
                run(1f, 0f, Motion.SHORT_MS, v -> { pullX = px * v; pullY = py * v; }, () -> { pullX = 0; pullY = 0; });
            } else if (dragging && lifted && !lens.whole() && Math.hypot(vx, vy) > flingMin) {
                glideX = glideY = 0;
                glide.fling(0, 0, (int) vx, (int) vy, -100_000, 100_000, -100_000, 100_000);
                postInvalidateOnAnimation();
            }
            if (!lens.whole() || lens.fitW > 0 && now() - movedAt < 300) tell();
            changed();
        }

        @Override public void computeScroll() {
            if (glide.isFinished() || !glide.computeScrollOffset()) return;
            float[] past = lens.drag(glide.getCurrX() - glideX, glide.getCurrY() - glideY);
            glideX = glide.getCurrX(); glideY = glide.getCurrY();
            if (past[0] != 0 && past[1] != 0) glide.forceFinished(true);
            tell();
            if (glide.isFinished()) changed(); else postInvalidateOnAnimation();
        }

        @Override protected void onDraw(Canvas c) {
            if (book == null || groups.isEmpty() || getWidth() == 0) return;
            size();
            float width = getWidth() + dp(Space.L);
            drawGroup(c, at, lens.left() + slide + pullX, lens.top() + pullY, lens.fitH * lens.zoom, false);
            // The page beside it: the one a finger is pulling in, or the one a turn has just left.
            int side = slide == 0 ? -1 : neighbour(slide);
            if (side >= 0) {
                PageLens l = new PageLens();
                l.size(getWidth(), getHeight(), book.aspect(groups.get(side)));
                drawGroup(c, side, l.left() + slide + (slide < 0 ? width : -width), l.top(), l.fitH, false);
            }
            if (!lens.whole()) map(c);
        }

        /** The page's outline in the corner, and the part of it showing. */
        private void map(Canvas c) {
            float aspect = book.aspect(groups.get(at)), h = dp(56), w = h * aspect, m = dp(Space.M);
            if (w > dp(96)) { w = dp(96); h = w / aspect; }
            float x = getWidth() - m - w, y = getHeight() - m - h;
            float[] s = lens.seen();
            fill.setStyle(Paint.Style.FILL);
            fill.setColor(DaysideTheme.withAlpha(theme.background, 0xb0));
            c.drawRoundRect(x, y, x + w, y + h, dp(3), dp(3), fill);
            fill.setColor(DaysideTheme.withAlpha(theme.primary, 0x66));
            c.drawRect(x + s[0] * w, y + s[1] * h, x + s[2] * w, y + s[3] * h, fill);
            fill.setStyle(Paint.Style.STROKE);
            fill.setStrokeWidth(dp(1));
            fill.setColor(theme.ink);
            c.drawRoundRect(x, y, x + w, y + h, dp(3), dp(3), fill);
        }

        // Without sight of the page: the same moves as actions.
        @Override public void onInitializeAccessibilityNodeInfo(AccessibilityNodeInfo info) {
            super.onInitializeAccessibilityNodeInfo(info);
            if (at + 1 < groups.size()) info.addAction(new AccessibilityNodeInfo.AccessibilityAction(AccessibilityNodeInfo.ACTION_SCROLL_FORWARD, "Next page"));
            if (at > 0) info.addAction(new AccessibilityNodeInfo.AccessibilityAction(AccessibilityNodeInfo.ACTION_SCROLL_BACKWARD, "Previous page"));
            info.addAction(new AccessibilityNodeInfo.AccessibilityAction(AccessibilityNodeInfo.ACTION_CLICK, lens.whole() ? "Zoom in" : "Show the whole page"));
        }

        @Override public boolean performAccessibilityAction(int action, Bundle args) {
            if (groups.isEmpty()) return super.performAccessibilityAction(action, args);
            if (action == AccessibilityNodeInfo.ACTION_SCROLL_FORWARD) { go(at + 1, "talkback"); return true; }
            if (action == AccessibilityNodeInfo.ACTION_SCROLL_BACKWARD) { go(at - 1, "talkback"); return true; }
            if (action == AccessibilityNodeInfo.ACTION_CLICK) { zoomTo(lens.whole() ? PageLens.DOUBLE_TAP : 1f, getWidth() / 2f, 0); return true; }
            return super.performAccessibilityAction(action, args);
        }
    }

    // ── the rail ─────────────────────────────────────────────────────────────

    /** Small pictures of the pages in a row. Scrolling only looks; a tap goes; a pull up opens the whole list. */
    private final class Rail extends View {
        static final int HEIGHT_DP = 108;
        private final OverScroller scroll = new OverScroller(getContext());
        private final GestureDetector touch;
        private final Paint words = new Paint(Paint.ANTI_ALIAS_FLAG);
        private float[] starts = new float[0];
        private float offset;
        private boolean pulled;

        Rail(Context c) {
            super(c);
            setImportantForAccessibility(IMPORTANT_FOR_ACCESSIBILITY_NO);
            words.setTextAlign(Paint.Align.CENTER);
            touch = new GestureDetector(c, new GestureDetector.SimpleOnGestureListener() {
                @Override public boolean onDown(MotionEvent e) { scroll.forceFinished(true); pulled = false; return true; }
                @Override public boolean onSingleTapUp(MotionEvent e) {
                    int g = under(e.getX());
                    if (g >= 0) { playSoundEffect(android.view.SoundEffectConstants.CLICK); go(g, "rail"); centre(true); }
                    return true;
                }
                @Override public boolean onScroll(MotionEvent a, MotionEvent b, float dx, float dy) {
                    if (pulled || a == null) return true;
                    float up = a.getY() - b.getY(), across = Math.abs(a.getX() - b.getX());
                    if (up > dp(28) && up > across * 1.5f) { pulled = true; tick(); openList(); return true; }
                    if (across > up) to(offset + dx);
                    return true;
                }
                @Override public boolean onFling(MotionEvent a, MotionEvent b, float vx, float vy) {
                    if (pulled || Math.abs(vy) > Math.abs(vx)) return true;
                    scroll.fling((int) offset, 0, (int) -vx, 0, (int) lowest(), (int) highest(), 0, 0);
                    postInvalidateOnAnimation();
                    return true;
                }
            });
            touch.setIsLongpressEnabled(false);
        }

        private float tall() { return dp(72); }
        private float gap() { return dp(Space.S); }
        private float width(int g) { return tall() * book.aspect(groups.get(g)); }
        /** {@code offset} is the point of the row in the middle: from the first picture's middle to the last's. */
        private float middle(int g) { return starts[g] + width(g) / 2f; }
        private float lowest() { return starts.length == 0 ? 0 : middle(0); }
        private float highest() { return starts.length == 0 ? 0 : middle(starts.length - 1); }
        private void to(float next) { offset = PageLens.clamp(next, lowest(), highest()); invalidate(); }

        void rebuild() {
            starts = new float[groups.size()];
            float x = 0;
            for (int g = 0; g < starts.length; g++) { starts[g] = x; x += width(g) + gap(); }
            centre(false);
        }

        /** The open pages in the middle. */
        void centre(boolean glide) {
            if (at >= starts.length) return;
            scroll.forceFinished(true);
            float want = middle(at);
            if (!glide || !isShown()) { to(want); return; }
            scroll.startScroll((int) offset, 0, Math.round(want - offset), 0, Motion.MOVE_MS);
            postInvalidateOnAnimation();
        }

        /** In a magazine read right to left the row runs that way too. */
        private float onScreen(float row) { float d = row - offset; return getWidth() / 2f + (book.rtl ? -d : d); }

        private int under(float x) {
            for (int g = 0; g < starts.length; g++) {
                float a = onScreen(starts[g]), b = onScreen(starts[g] + width(g));
                if (x >= Math.min(a, b) - gap() / 2 && x <= Math.max(a, b) + gap() / 2) return g;
            }
            return -1;
        }

        @Override public boolean onTouchEvent(MotionEvent e) {
            if (book == null || starts.length == 0) return false;
            if (book.rtl) {
                // Mirrored, so that a finger moves the row the way it moves.
                MotionEvent m = MotionEvent.obtain(e);
                boolean tap = e.getActionMasked() == MotionEvent.ACTION_DOWN || e.getActionMasked() == MotionEvent.ACTION_UP;
                m.setLocation(getWidth() - e.getX(), e.getY());
                boolean took = touch.onTouchEvent(m);
                m.recycle();
                return took || tap;
            }
            return touch.onTouchEvent(e);
        }

        @Override public void computeScroll() {
            if (!scroll.computeScrollOffset()) return;
            to(scroll.getCurrX());
            postInvalidateOnAnimation();
        }

        @Override protected void onDraw(Canvas c) {
            if (book == null || starts.length == 0) return;
            words.setTypeface(theme.face(false));
            words.setTextSize(theme.size(Type.CAPTION) * getResources().getDisplayMetrics().scaledDensity);
            float top = dp(Space.S), h = tall();
            for (int g = 0; g < starts.length; g++) {
                float a = onScreen(starts[g]), b = onScreen(starts[g] + width(g)), left = Math.min(a, b);
                if (left > getWidth() || Math.max(a, b) < 0) continue;
                drawGroup(c, g, left, top, h, true);
                boolean here = g == at;
                if (here) {
                    fill.setStyle(Paint.Style.STROKE);
                    fill.setStrokeWidth(dp(2));
                    fill.setColor(theme.primary);
                    float o = dp(2);
                    c.drawRoundRect(left - o, top - o, left + width(g) + o, top + h + o, dp(2), dp(2), fill);
                }
                words.setColor(here ? theme.ink : theme.inkMuted);
                c.drawText(PageBook.numbers(groups.get(g)), left + width(g) / 2f, top + h + dp(18), words);
            }
        }
    }

    // ── the whole list ───────────────────────────────────────────────────────

    private void openList() {
        if (list != null || book == null || groups.isEmpty()) return;
        list = new Pages(getContext());
        addView(list, new LayoutParams(-1, -1));
        column.setImportantForAccessibility(IMPORTANT_FOR_ACCESSIBILITY_NO_HIDE_DESCENDANTS);
        list.enter();
        host.note("device.pages.list", "open", true);
    }

    private void closeList(boolean animate) {
        Pages gone = list;
        if (gone == null) return;
        list = null;
        column.setImportantForAccessibility(IMPORTANT_FOR_ACCESSIBILITY_AUTO);
        if (animate) gone.leave(() -> removeView(gone)); else removeView(gone);
    }

    /** Every page: the articles by name, then the pages by picture and number. Only a tap moves the screen. */
    private final class Pages extends FrameLayout {
        private final LinearLayout sheet;
        private final ListView rows;
        private final TextView toContents, toPages;
        private final Rows adapter = new Rows();
        private float downX, downY;
        private boolean closing;

        Pages(Context c) {
            super(c);
            setBackgroundColor(theme.scrim);
            setOnClickListener(v -> closeList(true));
            sheet = new LinearLayout(c);
            sheet.setOrientation(LinearLayout.VERTICAL);
            float r = theme.radius(DaysideTheme.Radius.LARGE);
            android.graphics.drawable.GradientDrawable shape = DaysideTheme.round(theme.surfaceContainer, 0f);
            shape.setCornerRadii(new float[] { r, r, r, r, 0, 0, 0, 0 });
            sheet.setBackground(shape);
            sheet.setClipToOutline(true);
            sheet.setClickable(true);
            View handle = new View(c);
            handle.setBackground(DaysideTheme.round(theme.outline, dp(2)));
            LinearLayout.LayoutParams handleLp = new LinearLayout.LayoutParams(dp(32), dp(4));
            handleLp.gravity = Gravity.CENTER_HORIZONTAL;
            handleLp.topMargin = handleLp.bottomMargin = dp(Space.S);
            sheet.addView(handle, handleLp);
            LinearLayout tabs = new LinearLayout(c);
            tabs.setPadding(dp(Space.S), 0, dp(Space.S), 0);
            toContents = tab("Contents", v -> jump(0));
            toPages = tab("Pages", v -> jump(adapter.firstPageRow()));
            if (!book.contents.isEmpty()) { tabs.addView(toContents); tabs.addView(toPages); sheet.addView(tabs); }
            rows = new ListView(c);
            rows.setDivider(null);
            rows.setSelector(android.R.color.transparent);
            rows.setClipToPadding(false);
            rows.setPadding(dp(Space.M), 0, dp(Space.M), dp(Space.L));
            rows.setAdapter(adapter);
            rows.setOnScrollListener(new android.widget.AbsListView.OnScrollListener() {
                @Override public void onScrollStateChanged(android.widget.AbsListView v, int state) { }
                @Override public void onScroll(android.widget.AbsListView v, int first, int shown, int total) { mark(first); }
            });
            sheet.addView(rows, new LinearLayout.LayoutParams(-1, 0, 1));
            LayoutParams lp = new LayoutParams(-1, -1);
            lp.topMargin = dp(40);
            addView(sheet, lp);
            rows.setSelection(Math.max(0, adapter.rowOf(groups.get(at)[0]) - 1));
        }

        private TextView tab(String word, OnClickListener does) {
            TextView v = theme.text(getContext(), word, Type.LABEL, theme.inkMuted, true);
            v.setGravity(Gravity.CENTER);
            v.setMinHeight(dp(48));
            v.setPadding(dp(Space.M), 0, dp(Space.M), 0);
            v.setBackground(theme.pressable(DaysideTheme.round(0x00000000, dp(24))));
            v.setOnClickListener(does);
            UiTelemetry.tag(v, "device.pages." + word.toLowerCase(java.util.Locale.ROOT));
            return v;
        }

        private void jump(int row) { rows.setSelection(row); mark(row); }

        private void mark(int first) {
            boolean pages = first >= adapter.firstPageRow();
            toPages.setTextColor(pages ? theme.primary : theme.inkMuted);
            toContents.setTextColor(pages ? theme.inkMuted : theme.primary);
            toPages.setSelected(pages);
            toContents.setSelected(!pages);
        }

        void fit() { adapter.shape(); rows.setSelection(Math.max(0, adapter.rowOf(groups.get(at)[0]) - 1)); }
        void pictures() { adapter.pictures(); }

        void enter() {
            sheet.setTranslationY(PageRemote.this.getHeight());
            setAlpha(0f);
            animate().alpha(1f).setDuration(Motion.SHORT_MS).start();
            sheet.animate().translationY(0).setDuration(Motion.MOVE_MS).setInterpolator(Motion.enter()).start();
        }

        void leave(Runnable gone) {
            animate().alpha(0f).setDuration(Motion.EXIT_MS).start();
            sheet.animate().translationY(PageRemote.this.getHeight()).setDuration(Motion.EXIT_MS).setInterpolator(Motion.exit()).withEndAction(gone).start();
        }

        // Pulled down from its top, the list goes with the finger and closes.
        @Override public boolean onInterceptTouchEvent(MotionEvent e) {
            if (e.getActionMasked() == MotionEvent.ACTION_DOWN) { downX = e.getX(); downY = e.getY(); closing = false; return false; }
            if (e.getActionMasked() != MotionEvent.ACTION_MOVE) return false;
            float dy = e.getY() - downY;
            boolean onRows = downY > sheet.getTop() + rows.getTop();
            closing = dy > dp(Space.L) && dy > Math.abs(e.getX() - downX) * 1.5f && !(onRows && rows.canScrollVertically(-1));
            return closing;
        }

        @Override public boolean onTouchEvent(MotionEvent e) {
            if (!closing) return super.onTouchEvent(e);
            float dy = Math.max(0, e.getY() - downY);
            if (e.getActionMasked() == MotionEvent.ACTION_MOVE) sheet.setTranslationY(dy);
            else if (e.getActionMasked() == MotionEvent.ACTION_UP || e.getActionMasked() == MotionEvent.ACTION_CANCEL) {
                closing = false;
                if (e.getActionMasked() == MotionEvent.ACTION_UP && dy > dp(96)) closeList(true);
                else sheet.animate().translationY(0).setDuration(Motion.SHORT_MS).start();
            }
            return true;
        }

        private final class Rows extends BaseAdapter {
            private int across = 3;
            /** Views waiting for a picture, by page. */
            private final Map<ImageView, Integer> cells = new java.util.WeakHashMap<>();
            private final Map<PictureTile, Integer> tiles = new java.util.WeakHashMap<>();

            Rows() { shape(); }

            void shape() {
                int w = PageRemote.this.getWidth();
                across = Math.max(3, w / dp(120));
                notifyDataSetChanged();
            }

            int firstPageRow() { return (book.contents.size() + 1) / 2; }
            int rowOf(int page) { return firstPageRow() + (page - 1) / across; }

            void pictures() {
                for (Map.Entry<ImageView, Integer> e : cells.entrySet()) if (e.getKey().isShown()) e.getKey().setImageBitmap(thumb(e.getValue()));
                for (Map.Entry<PictureTile, Integer> e : tiles.entrySet()) { Bitmap b = thumb(e.getValue()); if (b != null) e.getKey().picture(b); }
            }

            @Override public int getCount() { return firstPageRow() + (book.pages.size() + across - 1) / across; }
            @Override public Object getItem(int row) { return row; }
            @Override public long getItemId(int row) { return row; }
            @Override public boolean isEnabled(int row) { return false; }
            @Override public boolean areAllItemsEnabled() { return false; }

            @Override public View getView(int row, View old, ViewGroup parent) {
                LinearLayout line = new LinearLayout(getContext());
                line.setBaselineAligned(false);
                boolean articles = row < firstPageRow();
                int each = articles ? 2 : across, first = articles ? row * 2 : (row - firstPageRow()) * across, all = articles ? book.contents.size() : book.pages.size();
                for (int i = first; i < first + each; i++) {
                    View cell = i >= all ? new View(getContext()) : articles ? article(book.contents.get(i)) : page(i + 1);
                    line.addView(cell, new LinearLayout.LayoutParams(0, articles ? -1 : -2, 1));
                }
                return line;
            }

            private View article(PageBook.Article a) {
                PictureTile tile = new PictureTile(getContext(), theme, R.drawable.dayside_np_text, false, a.title, "Page " + a.page);
                tile.nameLines(3);
                Bitmap b = thumb(a.page);
                if (b != null) tile.picture(b);
                tiles.put(tile, a.page);
                tile.setOnClickListener(v -> pick(a.page, "contents"));
                return tile;
            }

            private View page(int n) {
                boolean here = n >= groups.get(at)[0] && n <= groups.get(at)[1];
                LinearLayout cell = new LinearLayout(getContext());
                cell.setOrientation(LinearLayout.VERTICAL);
                cell.setPadding(dp(Space.XS), dp(Space.XS), dp(Space.XS), dp(Space.S));
                int w = (rows.getWidth() > 0 ? rows.getWidth() : PageRemote.this.getWidth()) - rows.getPaddingLeft() - rows.getPaddingRight();
                ImageView image = new ImageView(getContext());
                image.setScaleType(ImageView.ScaleType.FIT_CENTER);
                image.setBackgroundColor(theme.surfaceVariant);
                image.setImageBitmap(thumb(n));
                cells.put(image, n);
                if (here) {
                    android.graphics.drawable.GradientDrawable ring = DaysideTheme.round(0x00000000, dp(2));
                    ring.setStroke(dp(3), theme.primary);
                    image.setForeground(ring);
                }
                cell.addView(image, new LinearLayout.LayoutParams(-1, Math.round((w / (float) across - dp(Space.S)) / Math.min(1.5f, book.page(n).aspect))));
                TextView number = theme.text(getContext(), String.valueOf(n), Type.CAPTION, here ? theme.ink : theme.inkMuted, here);
                number.setGravity(Gravity.CENTER);
                cell.addView(number, new LinearLayout.LayoutParams(-1, -2));
                cell.setBackground(theme.pressable(null));
                cell.setContentDescription("Page " + n + (here ? ", open now" : ""));
                cell.setOnClickListener(v -> pick(n, "list"));
                return cell;
            }

            private void pick(int page, String how) {
                int g = PageBook.groupOf(groups, page);
                closeList(true);
                go(g, how);
            }
        }
    }
}
