package dev.daysidestation.dayside.cap.quickinput.shell;

import android.graphics.Matrix;

/**
 * The viewfinder's centre crop. A TextureView draws its frames stretched to its own size; this
 * matrix undoes the stretch and scales the frame evenly until it covers the view, so the picture
 * keeps its shape and the edges that spill over are cropped, centred.
 */
final class ViewfinderCrop {
    private ViewfinderCrop() { }

    /** Per-axis scales {sx, sy} applied about the view's centre (pure; tested). */
    static float[] scales(int viewW, int viewH, int frameW, int frameH) {
        float cover = Math.max(viewW / (float) frameW, viewH / (float) frameH);
        return new float[] { frameW * cover / viewW, frameH * cover / viewH };
    }

    /** {@code frameW x frameH} is the frame as shown: for a portrait viewfinder, the preview turned on its side. */
    static Matrix matrix(int viewW, int viewH, int frameW, int frameH) {
        float[] s = scales(viewW, viewH, frameW, frameH);
        Matrix m = new Matrix();
        m.setScale(s[0], s[1], viewW / 2f, viewH / 2f);
        return m;
    }
}
