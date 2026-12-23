package dev.daysidestation.dayside.cap.mediaservice.shell;

import android.content.Context;
import android.graphics.Canvas;
import android.graphics.Outline;
import android.graphics.Paint;
import android.graphics.RectF;
import android.graphics.drawable.Drawable;
import android.view.View;
import android.view.ViewOutlineProvider;
import android.widget.FrameLayout;
import android.widget.ImageView;

/**
 * Draws MiniMorph's frames in Now playing's window: the card (the page's background as a rounded rect behind the
 * page) and a copy of the cover above it, moved by translation and scale only (no layout per frame, so it keeps the
 * display's rate). No text travels: the page's own text fades in place inside the card (MiniMorph.Frame.content),
 * clipped by it. The real cover hides while its copy travels. {@link #end()} puts everything back.
 */
final class MorphLayer {
    private final FrameLayout host;
    private final View page;
    private final View art;
    private final Backdrop backdrop;
    private final ImageView cover;
    private final MiniMorph morph;
    private final android.graphics.drawable.Drawable pageBackground;
    private final int artWas;
    private final int[] origin = new int[2];
    private final android.graphics.Rect clip = new android.graphics.Rect();
    private float coverCorner;

    /**
     * @param host the window's content frame (the page's parent)
     * @param page Now playing's root, faded as the morph goes
     * @param art the cover view (its drawable is copied; none: a tile of {@code tile})
     */
    MorphLayer(FrameLayout host, View page, View art, Drawable artDrawable, int pageColor,
               int barFill, int tile, float elevation, MiniMorph morph) {
        Context c = host.getContext();
        this.host = host;
        this.page = page;
        this.art = art;
        this.morph = morph;
        host.getLocationOnScreen(origin);
        backdrop = new Backdrop(c, pageColor, barFill);
        backdrop.setElevation(elevation);
        host.addView(backdrop, 0, new FrameLayout.LayoutParams(-1, -1));
        cover = new ImageView(c);
        cover.setScaleType(ImageView.ScaleType.CENTER_CROP);
        if (artDrawable != null && artDrawable.getConstantState() != null) cover.setImageDrawable(artDrawable.getConstantState().newDrawable().mutate());
        else cover.setBackgroundColor(tile);
        cover.setOutlineProvider(new ViewOutlineProvider() {
            @Override public void getOutline(View v, Outline o) {
                float s = Math.max(0.01f, v.getScaleX());
                o.setRoundRect(0, 0, v.getWidth(), v.getHeight(), coverCorner / s);
            }
        });
        cover.setClipToOutline(true);
        place(cover, morph.coverFrom);
        pageBackground = page.getBackground();
        page.setBackground(null);
        artWas = art.getVisibility();
        art.setVisibility(View.INVISIBLE);
        // The card is raised for its shadow; the page and the cover's copy sit above it (a raised view draws over lower ones).
        pageZ = page.getTranslationZ();
        page.setTranslationZ(elevation + 1);
        cover.setTranslationZ(elevation + 1);
        if (android.os.Build.VERSION.SDK_INT >= android.os.Build.VERSION_CODES.P) {
            cover.setOutlineAmbientShadowColor(0);
            cover.setOutlineSpotShadowColor(0);
        }
    }

    private final float pageZ;

    /** Lays a copy at its start rect, once; frames then only translate and scale it from its top-left. */
    private void place(View v, MiniMorph.Box at) {
        FrameLayout.LayoutParams lp = new FrameLayout.LayoutParams(Math.max(1, Math.round(at.width())), Math.max(1, Math.round(at.height())));
        lp.leftMargin = Math.round(at.l) - origin[0];
        lp.topMargin = Math.round(at.t) - origin[1];
        v.setPivotX(0);
        v.setPivotY(0);
        host.addView(v, lp);
    }

    /** Shows the frame at progress {@code p} (0: the full player, 1: the mini bar) of a run going {@code way}. */
    void show(float p, MiniMorph.Direction way) {
        MiniMorph.Frame f = morph.at(p, way);
        // The page's text and controls fade in place, inside the card (clipped below); none of it travels.
        page.setAlpha(f.content);
        float l = f.page.l - origin[0], t = f.page.t - origin[1], r = f.page.r - origin[0], b = f.page.b - origin[1];
        backdrop.set(l, t, r, b, f.pageCorner, f.fill);
        backdrop.setAlpha(f.reveal);
        // The page shows only inside the card: nothing of it is left behind over home while the card shrinks.
        clip.set(Math.round(l - page.getLeft()), Math.round(t - page.getTop()), Math.round(r - page.getLeft()), Math.round(b - page.getTop()));
        page.setClipBounds(clip);
        move(cover, morph.coverFrom, f.cover, false);
        coverCorner = f.coverCorner;
        cover.invalidateOutline();
        cover.setAlpha(f.reveal);
    }

    private static void move(View v, MiniMorph.Box from, MiniMorph.Box to, boolean uniform) {
        float sx = from.width() <= 0 ? 1f : to.width() / from.width(), sy = from.height() <= 0 ? 1f : to.height() / from.height();
        if (uniform) sx = sy;
        v.setTranslationX(to.l - from.l);
        v.setTranslationY(to.t - from.t);
        v.setScaleX(sx);
        v.setScaleY(sy);
    }

    /** Takes the card and the cover's copy away and gives the page back its background, cover and full opacity. */
    void end() {
        host.removeView(backdrop);
        host.removeView(cover);
        page.setBackground(pageBackground);
        page.setClipBounds(null);
        page.setTranslationZ(pageZ);
        page.setAlpha(1f);
        art.setVisibility(artWas);
    }

    /** The card: the page's background as one rounded rect with a shadow, its colour going to the bar's fill. */
    private static final class Backdrop extends View {
        private final Paint paint = new Paint(Paint.ANTI_ALIAS_FLAG);
        private final RectF rect = new RectF();
        private final int from, to;
        private float corner;

        Backdrop(Context c, int from, int to) {
            super(c);
            this.from = from;
            this.to = to;
            paint.setColor(from);
            setOutlineProvider(new ViewOutlineProvider() {
                @Override public void getOutline(View v, Outline o) {
                    o.setRoundRect(Math.round(rect.left), Math.round(rect.top), Math.round(rect.right), Math.round(rect.bottom), corner);
                }
            });
        }

        void set(float l, float t, float r, float b, float radius, float fill) {
            rect.set(l, t, r, b);
            corner = radius;
            paint.setColor(mix(from, to, fill));
            invalidateOutline();
            invalidate();
        }

        private static int mix(int a, int b, float p) {
            int out = 0;
            for (int shift = 0; shift < 32; shift += 8) {
                int x = (a >>> shift) & 0xff, y = (b >>> shift) & 0xff;
                out |= (Math.round(x + (y - x) * p) & 0xff) << shift;
            }
            return out;
        }

        @Override protected void onDraw(Canvas canvas) { canvas.drawRoundRect(rect, corner, corner, paint); }
    }
}
