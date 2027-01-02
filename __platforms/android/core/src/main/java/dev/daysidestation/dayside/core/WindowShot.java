package dev.daysidestation.dayside.core;

import android.app.Activity;
import android.graphics.Bitmap;
import android.graphics.Canvas;
import android.graphics.Rect;
import android.os.Build;
import android.os.Handler;
import android.os.HandlerThread;
import android.view.PixelCopy;
import android.view.View;
import android.view.Window;

import java.io.ByteArrayOutputStream;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;

/**
 * One of this app's screens, or one view of it, as PNG: the window's own pixels (PixelCopy, API 26+),
 * as the person at the tablet sees them, or the view drawn again where PixelCopy is missing or
 * fails (a dark screen). A web page drawn again can come out with parts of it squeezed. A video surface in the window can come out black; another app's window is never in it.
 */
public final class WindowShot {
    private static final long WAIT_MS = 5000;

    private WindowShot() { }

    /** The whole window. */
    public static byte[] png(Activity a) throws Exception { return png(a, a.getWindow().getDecorView()); }

    /** What is on the screen where this view is. A null activity (the view has no window) draws it. */
    public static byte[] png(Activity a, View view) throws Exception {
        final Window window = a == null ? null : a.getWindow();
        final Rect at = MainThread.call(() -> {
            int[] corner = new int[2];
            view.getLocationInWindow(corner);
            return new Rect(corner[0], corner[1], corner[0] + view.getWidth(), corner[1] + view.getHeight());
        }, WAIT_MS);
        if (at.isEmpty()) throw new IllegalStateException("the screen has no size yet");
        final Bitmap bitmap = Bitmap.createBitmap(at.width(), at.height(), Bitmap.Config.ARGB_8888);
        try {
            if (Build.VERSION.SDK_INT < 26 || window == null || !copied(window, at, bitmap)) {
                MainThread.call(() -> { view.draw(new Canvas(bitmap)); return null; }, WAIT_MS);
            }
            ByteArrayOutputStream out = new ByteArrayOutputStream();
            if (!bitmap.compress(Bitmap.CompressFormat.PNG, 100, out)) throw new IllegalStateException("the PNG did not encode");
            return out.toByteArray();
        } finally {
            bitmap.recycle();
        }
    }

    /** PixelCopy of the window's surface; false when it failed (the window went away meanwhile). */
    @android.annotation.TargetApi(26)
    private static boolean copied(final Window window, final Rect from, final Bitmap into) throws Exception {
        final HandlerThread thread = new HandlerThread("window-shot");
        thread.start();
        try {
            final CountDownLatch done = new CountDownLatch(1);
            final int[] result = { PixelCopy.ERROR_UNKNOWN };
            final Handler handler = new Handler(thread.getLooper());
            boolean asked = MainThread.call(() -> {
                try {
                    PixelCopy.request(window, from, into, r -> { result[0] = r; done.countDown(); }, handler);
                    return true;
                } catch (IllegalArgumentException noSurface) {
                    return false;
                }
            }, WAIT_MS);
            return asked && done.await(WAIT_MS, TimeUnit.MILLISECONDS) && result[0] == PixelCopy.SUCCESS;
        } finally {
            thread.quitSafely();
        }
    }
}
