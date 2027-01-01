package dev.daysidestation.dayside.cap.webviewhost;

import android.graphics.Bitmap;
import android.graphics.Canvas;
import android.webkit.WebView;

import java.io.ByteArrayOutputStream;

/** The WebView's own drawing. A video surface or another app's window is not in it. Main thread. */
final class PagePicture {
    private PagePicture() { }

    static byte[] png(WebView web) {
        if (web == null || web.getWidth() == 0 || web.getHeight() == 0) throw new IllegalStateException("no page to capture");
        Bitmap bitmap = Bitmap.createBitmap(web.getWidth(), web.getHeight(), Bitmap.Config.ARGB_8888);
        web.draw(new Canvas(bitmap));
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        bitmap.compress(Bitmap.CompressFormat.PNG, 100, out);
        bitmap.recycle();
        return out.toByteArray();
    }
}
