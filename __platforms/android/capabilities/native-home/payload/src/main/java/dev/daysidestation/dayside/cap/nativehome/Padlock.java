package dev.daysidestation.dayside.cap.nativehome;

import android.animation.ValueAnimator;
import android.content.Context;
import android.graphics.Canvas;
import android.graphics.Paint;
import android.graphics.RectF;
import android.view.View;
import android.view.animation.DecelerateInterpolator;
import android.view.animation.OvershootInterpolator;

/**
 * The padlock on the locked home, drawn beside the USB-C port so it reads as the keyhole the
 * USB key goes into. Drawn in code (a payload carries no resources) so the shackle can move:
 *
 *   closed / open      the lock's state; the shackle lifts and swings open, or drops shut
 *   keySeen()          a key was plugged in: the padlock glows while it is checked
 *   refused()          the key did not open it: the padlock shakes and stays shut
 *
 * A tap does nothing; a long press opens the parent code (HomeScreen). Main thread only.
 */
final class Padlock extends View {
    private final Paint body = new Paint(Paint.ANTI_ALIAS_FLAG);
    private final Paint shackle = new Paint(Paint.ANTI_ALIAS_FLAG);
    private final Paint glow = new Paint(Paint.ANTI_ALIAS_FLAG);
    private final Paint hole;
    private final int idle, lit;
    private final RectF r = new RectF();

    /** 0 = shut, 1 = open. */
    private float openness;
    /** 0..1 glow while a key is checked. */
    private float glowing;
    private ValueAnimator opening, pulsing, shaking;

    Padlock(Context c, int idle, int lit, int background) {
        super(c);
        this.idle = idle;
        this.lit = lit;
        body.setStyle(Paint.Style.FILL);
        shackle.setStyle(Paint.Style.STROKE);
        shackle.setStrokeCap(Paint.Cap.ROUND);
        glow.setStyle(Paint.Style.FILL);
        hole = new Paint(Paint.ANTI_ALIAS_FLAG);
        hole.setColor(background);
        setImportantForAccessibility(IMPORTANT_FOR_ACCESSIBILITY_YES);
        setClickable(false);
        setFocusable(false);
        setLongClickable(true);
        describe(false);
    }

    /** Shows the lock shut or open; animated unless {@code now}. */
    void setOpen(boolean open, boolean now) {
        float to = open ? 1f : 0f;
        describe(open);
        if (opening != null) opening.cancel();
        if (now || !isAttachedToWindow()) { openness = to; invalidate(); return; }
        opening = ValueAnimator.ofFloat(openness, to);
        opening.setDuration(open ? 700 : 400);
        opening.setInterpolator(open ? new OvershootInterpolator(1.6f) : new DecelerateInterpolator());
        opening.addUpdateListener(a -> { openness = (float) a.getAnimatedValue(); invalidate(); });
        opening.start();
    }

    /** A key went in: glow while it is checked (until setOpen, refused or keyGone). */
    void keySeen() {
        if (pulsing != null) pulsing.cancel();
        pulsing = ValueAnimator.ofFloat(0f, 1f, 0.35f);
        pulsing.setDuration(900);
        pulsing.setRepeatCount(ValueAnimator.INFINITE);
        pulsing.setRepeatMode(ValueAnimator.REVERSE);
        pulsing.addUpdateListener(a -> { glowing = (float) a.getAnimatedValue(); invalidate(); });
        pulsing.start();
    }

    /** The key was not one that opens this tablet: stop glowing and shake. */
    void refused() {
        stopGlow();
        if (shaking != null) shaking.cancel();
        final float step = getWidth() * 0.12f;
        shaking = ValueAnimator.ofFloat(0, -1, 1, -1, 1, -0.5f, 0.5f, 0);
        shaking.setDuration(600);
        shaking.addUpdateListener(a -> setTranslationX(step * (float) a.getAnimatedValue()));
        shaking.start();
    }

    /** The key came out. */
    void keyGone() { stopGlow(); }

    void close() {
        for (ValueAnimator a : new ValueAnimator[] { opening, pulsing, shaking }) if (a != null) a.cancel();
        stopGlow();
        setTranslationX(0);
    }

    private void stopGlow() {
        if (pulsing != null) pulsing.cancel();
        pulsing = null;
        glowing = 0f;
        invalidate();
    }

    private void describe(boolean open) {
        String what = open ? "Lock" : "Locked. A parent can press and hold for the parent code";
        setContentDescription(what);
    }

    @Override protected void onDraw(Canvas canvas) {
        float w = getWidth(), h = getHeight();
        float s = Math.min(w, h);
        float cx = w / 2f, cy = h / 2f;
        int color = blend(idle, lit, glowing);

        if (glowing > 0f) {
            glow.setColor(lit);
            glow.setAlpha((int) (70 * glowing));
            canvas.drawCircle(cx, cy, s * (0.40f + 0.08f * glowing), glow);
        }

        // Body: a rounded block in the lower part.
        float bw = s * 0.46f, bh = s * 0.36f;
        float bottom = cy + s * 0.32f;   // low enough that the open shackle, swung, stays inside the view
        r.set(cx - bw / 2, bottom - bh, cx + bw / 2, bottom);
        body.setColor(color);
        canvas.drawRoundRect(r, s * 0.07f, s * 0.07f, body);
        // Keyhole.
        canvas.drawCircle(cx, r.top + bh * 0.42f, s * 0.045f, hole);
        canvas.drawRect(cx - s * 0.018f, r.top + bh * 0.42f, cx + s * 0.018f, r.top + bh * 0.72f, hole);

        // Shackle: lifts by a third of its height, then swings about its left leg.
        float sw = s * 0.30f, sh = s * 0.22f;
        float lift = sh * 0.45f * Math.min(1f, openness * 1.6f);
        float swing = Math.max(0f, (openness - 0.4f) / 0.6f) * -35f;
        shackle.setColor(color);
        shackle.setStrokeWidth(s * 0.075f);
        canvas.save();
        float pivotX = cx - sw / 2, pivotY = r.top - lift;
        canvas.rotate(swing, pivotX, pivotY);
        float top = r.top - sh - lift;
        r.set(cx - sw / 2, top, cx + sw / 2, top + sw);
        canvas.drawArc(r, 180, 180, false, shackle);
        float legTop = top + sw / 2;
        canvas.drawLine(cx - sw / 2, legTop, cx - sw / 2, pivotY + s * 0.04f, shackle);
        canvas.drawLine(cx + sw / 2, legTop, cx + sw / 2, pivotY + s * 0.04f, shackle);
        canvas.restore();
    }

    private static int blend(int a, int b, float t) {
        t = Math.max(0f, Math.min(1f, t));
        int ar = (a >> 16) & 0xff, ag = (a >> 8) & 0xff, ab = a & 0xff, aa = (a >>> 24);
        int br = (b >> 16) & 0xff, bg = (b >> 8) & 0xff, bb = b & 0xff, ba = (b >>> 24);
        return ((int) (aa + (ba - aa) * t) << 24) | ((int) (ar + (br - ar) * t) << 16)
                | ((int) (ag + (bg - ag) * t) << 8) | (int) (ab + (bb - ab) * t);
    }

    // ── Where it sits ────────────────────────────────────────────────────────

    /** Edges in clockwise order. */
    static final String[] EDGES = { "top", "right", "bottom", "left" };

    /**
     * The screen edge, as drawn now, that holds the port on {@code naturalEdge} of the device
     * held in its natural orientation. {@code rotation} is Display.getRotation() (0..3): the
     * drawing turns clockwise as the device turns counter-clockwise, so a port at the natural
     * bottom is on the right at ROTATION_90.
     */
    static String screenEdge(String naturalEdge, int rotation) {
        int i = java.util.Arrays.asList(EDGES).indexOf(naturalEdge);
        if (i < 0) throw new IllegalArgumentException("edge must be top, right, bottom or left");
        return EDGES[Math.floorMod(i - rotation, 4)];
    }

    /** A rule for the home.keyEdge setting. */
    static String problem(Object v) {
        return java.util.Arrays.asList(EDGES).contains(String.valueOf(v)) ? null : "must be top, right, bottom or left";
    }
}
