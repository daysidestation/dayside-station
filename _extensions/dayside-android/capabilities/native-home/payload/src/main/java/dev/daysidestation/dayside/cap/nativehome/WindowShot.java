package dev.daysidestation.dayside.cap.nativehome;

import android.app.Activity;
import android.graphics.Bitmap;
import android.graphics.Canvas;
import android.os.Build;
import android.os.Handler;
import android.os.HandlerThread;
import android.view.PixelCopy;
import android.view.View;
import android.view.Window;

import dev.daysidestation.dayside.core.MainThread;

import java.io.ByteArrayOutputStream;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;

/**
 * One of this app's screens as PNG: the window's own pixels (PixelCopy, API 26+), as the
 * person at the tablet sees them, or the view drawn again where PixelCopy is missing or
 * fails. A video surface in the window can come out black; another app's window is never in it.
 */
final class WindowShot {
    private static final long WAIT_MS = 5000;

    private WindowShot() { }

    static byte[] png(Activity a) throws Exception {
        final Window window = a.getWindow();
        final View decor = window.getDecorView();
        int[] size = MainThread.call(() -> new int[] { decor.getWidth(), decor.getHeight() }, WAIT_MS);
        if (size[0] <= 0 || size[1] <= 0) throw new IllegalStateException("the screen has no size yet");
        final Bitmap bitmap = Bitmap.createBitmap(size[0], size[1], Bitmap.Config.ARGB_8888);
        try {
            if (Build.VERSION.SDK_INT < 26 || !copied(window, bitmap)) {
                MainThread.call(() -> { decor.draw(new Canvas(bitmap)); return null; }, WAIT_MS);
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
    private static boolean copied(final Window window, final Bitmap into) throws Exception {
        final HandlerThread thread = new HandlerThread("window-shot");
        thread.start();
        try {
            final CountDownLatch done = new CountDownLatch(1);
            final int[] result = { PixelCopy.ERROR_UNKNOWN };
            final Handler handler = new Handler(thread.getLooper());
            boolean asked = MainThread.call(() -> {
                try {
                    PixelCopy.request(window, into, r -> { result[0] = r; done.countDown(); }, handler);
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
