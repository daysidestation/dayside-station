package dev.daysidestation.dayside.cap.mediaservice.shell;

import android.graphics.drawable.ColorDrawable;
import android.graphics.drawable.Drawable;
import android.view.View;
import android.view.Window;
import android.view.WindowManager;

/**
 * The window while a video has the whole screen (phone 390: a 103 px strip of the theme's green down the cutout
 * side). It draws under the display cutout on every edge, lays its content out over the system bars' places (the
 * bars are hidden), and its background is black, so no theme colour shows anywhere. Leaving restores all three.
 */
final class FullscreenWindow {
    private FullscreenWindow() { }

    /** The theme's background of each window while fullscreen lasts (main thread only). */
    private static final java.util.WeakHashMap<Window, Drawable> KEPT = new java.util.WeakHashMap<>();

    static void apply(Window w, boolean on) {
        if (w == null) return;
        View decor = w.getDecorView();
        if (android.os.Build.VERSION.SDK_INT >= 28) {
            WindowManager.LayoutParams wl = w.getAttributes();
            int full = android.os.Build.VERSION.SDK_INT >= 30 ? WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_ALWAYS
                    : WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_SHORT_EDGES;
            wl.layoutInDisplayCutoutMode = on ? full : WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_DEFAULT;
            w.setAttributes(wl);
        }
        // The content no longer fits inside the bars' and the cutout's insets: the layer covers the screen.
        if (android.os.Build.VERSION.SDK_INT >= 30) w.setDecorFitsSystemWindows(!on);
        if (on) {
            if (!KEPT.containsKey(w)) KEPT.put(w, decor.getBackground());
            w.setBackgroundDrawable(new ColorDrawable(0xff000000));
        } else if (KEPT.containsKey(w)) {
            w.setBackgroundDrawable(KEPT.remove(w));
        }
    }
}
