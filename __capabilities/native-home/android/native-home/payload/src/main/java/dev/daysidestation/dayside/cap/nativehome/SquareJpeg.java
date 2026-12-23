package dev.daysidestation.dayside.cap.nativehome;

import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.graphics.Canvas;
import android.graphics.Paint;
import android.graphics.Rect;

import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.OutputStream;

/**
 * A downloaded photo made into a panel's square: decoded with the largest inSampleSize that
 * keeps its short side at least the panel's size, centre-cropped, scaled to exactly
 * {@code px} x {@code px} and written as a JPEG (quality 85). Off the main thread.
 */
final class SquareJpeg {
    static final int QUALITY = 85;

    private SquareJpeg() { }

    /** The largest power of two that keeps the short side at least {@code px}. */
    static int sampleSize(int width, int height, int px) {
        int shortSide = Math.min(width, height), s = 1;
        while (shortSide / (s * 2) >= px) s *= 2;
        return s;
    }

    static boolean make(File in, File out, int px) {
        BitmapFactory.Options o = new BitmapFactory.Options();
        o.inJustDecodeBounds = true;
        BitmapFactory.decodeFile(in.getPath(), o);
        if (o.outWidth <= 0 || o.outHeight <= 0) return false;
        o.inJustDecodeBounds = false;
        o.inSampleSize = sampleSize(o.outWidth, o.outHeight, px);
        Bitmap src = BitmapFactory.decodeFile(in.getPath(), o);
        if (src == null) return false;
        Bitmap square = null;
        try {
            int side = Math.min(src.getWidth(), src.getHeight());
            int left = (src.getWidth() - side) / 2, top = (src.getHeight() - side) / 2;
            square = Bitmap.createBitmap(px, px, Bitmap.Config.ARGB_8888);
            new Canvas(square).drawBitmap(src, new Rect(left, top, left + side, top + side), new Rect(0, 0, px, px),
                    new Paint(Paint.FILTER_BITMAP_FLAG | Paint.ANTI_ALIAS_FLAG));
            try (OutputStream os = new FileOutputStream(out)) {
                return square.compress(Bitmap.CompressFormat.JPEG, QUALITY, os);
            }
        } catch (IOException | RuntimeException e) {
            return false;
        } finally {
            src.recycle();
            if (square != null) square.recycle();
        }
    }
}
