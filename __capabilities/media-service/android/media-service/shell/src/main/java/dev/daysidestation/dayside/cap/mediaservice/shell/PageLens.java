package dev.daysidestation.dayside.cap.mediaservice.shell;

/**
 * Which part of the open pages is looked at: the zoom against the whole pages and the point of the picture at the
 * middle, from 0 to 1. The same three numbers go to the screen (reading.mjs, "view").
 *
 * <p>The middle may go as near an edge as half of what the tighter side shows, on both axes, whatever this phone's
 * shape: a screen of another shape then reaches every corner too, though here the page may leave a margin. Pure.
 */
final class PageLens {
    static final float MAX = 4f, DOUBLE_TAP = 2.5f;
    /** Let go this near the whole page, it is the whole page. */
    static final float WHOLE = 1.08f;

    float zoom = 1f, x = 0.5f, y = 0.5f;
    /** The view, and the picture as it fits in it whole, in pixels. */
    float viewW, viewH, fitW, fitH;

    void size(float w, float h, float aspect) {
        viewW = w; viewH = h;
        fitW = Math.min(w, h * aspect);
        fitH = aspect > 0 ? fitW / aspect : 0;
    }

    boolean whole() { return zoom <= 1.001f; }
    void reset() { set(1f, 0.5f, 0.5f); }

    void set(float z, float cx, float cy) {
        zoom = clamp(z, 1f, MAX);
        x = held(cx);
        y = held(cy);
    }

    private float held(float at) {
        float half = 0.5f / zoom;
        return clamp(at, half, 1f - half);
    }

    float left() { return viewW / 2f - x * fitW * zoom; }
    float top() { return viewH / 2f - y * fitH * zoom; }

    /** Zooms by {@code factor} with the point of the picture under ({@code fx}, {@code fy}) staying there. */
    void zoomAt(float factor, float fx, float fy) {
        if (fitW <= 0 || fitH <= 0) return;
        float px = (fx - left()) / (fitW * zoom), py = (fy - top()) / (fitH * zoom);
        float z = clamp(zoom * factor, 1f, MAX);
        set(z, px - (fx - viewW / 2f) / (fitW * z), py - (fy - viewH / 2f) / (fitH * z));
    }

    /** Moves the picture with a finger; answers how far past the edge the finger went, {x, y} in pixels. */
    float[] drag(float dx, float dy) {
        if (fitW <= 0 || fitH <= 0) return new float[] { 0, 0 };
        float wantX = x - dx / (fitW * zoom), wantY = y - dy / (fitH * zoom);
        x = held(wantX);
        y = held(wantY);
        return new float[] { (x - wantX) * fitW * zoom, (y - wantY) * fitH * zoom };
    }

    /** The part of the picture this view shows, {left, top, right, bottom} from 0 to 1. */
    float[] seen() {
        float halfW = viewW / (2f * fitW * zoom), halfH = viewH / (2f * fitH * zoom);
        return new float[] { clamp(x - halfW, 0, 1), clamp(y - halfH, 0, 1), clamp(x + halfW, 0, 1), clamp(y + halfH, 0, 1) };
    }

    static float clamp(float v, float low, float high) { return Math.max(low, Math.min(high, v)); }

    /** Whether a page dragged {@code dx} pixels and let go at {@code velocity} turns: -1 back, 1 on, 0 stays. */
    static int turn(float dx, float velocity, float width, float fling) {
        boolean flung = Math.abs(velocity) > fling;
        // Thrown back the way it came: it stays.
        if (flung && dx != 0 && Math.signum(velocity) != Math.signum(dx)) return 0;
        if (!flung && Math.abs(dx) < width * 0.28f) return 0;
        return dx < 0 ? 1 : dx > 0 ? -1 : 0;
    }
}
