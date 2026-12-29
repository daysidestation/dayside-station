package dev.daysidestation.dayside.cap.mediaservice.shell;

import android.app.Activity;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.util.Log;

import dev.daysidestation.dayside.shellkit.DaysideTheme;

import org.json.JSONArray;
import org.json.JSONObject;

import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * The page view with a pretend screen behind it, for trying its gestures with no television: what would be sent is
 * logged (tag PageProbe) and answered after 60 ms. {@code files/pages.json}: the payload's document-pages answer;
 * {@code --es fingers in} or {@code out}: two fingers zoom, then one of them lifts and the other swipes across. 
 * {@code --ei page <n>}, {@code --ez fails true} for a screen that answers nothing.
 */
public final class PageProbeActivity extends Activity {
    private static final String TAG = "PageProbe";
    private final Handler main = new Handler(Looper.getMainLooper());
    private final ExecutorService io = Executors.newFixedThreadPool(3);
    private PageRemote view;
    private PageBook book;
    private int page;
    private double zoom = 1, x = .5, y = .5;

    @Override protected void onCreate(Bundle saved) {
        super.onCreate(saved);
        page = getIntent().getIntExtra("page", 1);
        final boolean fails = getIntent().getBooleanExtra("fails", false);
        view = new PageRemote(this, DaysideTheme.of(this), io, new PageRemote.Host() {
            @Override public void page(int to, PageLink.Answer a) {
                Log.i(TAG, "goTo " + to);
                main.postDelayed(() -> { if (!fails) { page = to; report(); } a.came(!fails); }, 60);
            }
            @Override public void view(int on, float z, float cx, float cy, PageLink.Answer a) {
                Log.i(TAG, "view " + on + " " + z + " " + cx + " " + cy);
                main.postDelayed(() -> { if (!fails) { zoom = z; x = cx; y = cy; report(); } a.came(!fails); }, 60);
            }
            @Override public void later(Runnable run, long ms) { main.postDelayed(run, ms); }
            @Override public void refused() { view.refused(); view.say("Screen did not respond"); }
            @Override public void close() { Log.i(TAG, "close"); finish(); }
            @Override public void devices() { Log.i(TAG, "devices"); }
            @Override public void more() { Log.i(TAG, "more"); }
            @Override public void note(String name, Object... kv) { Log.i(TAG, name + " " + java.util.Arrays.toString(kv)); }
        });
        setContentView(view);
        try { book = PageBook.parse("probe:1", new JSONObject(new String(java.nio.file.Files.readAllBytes(new java.io.File(getFilesDir(), "pages.json").toPath()), java.nio.charset.StandardCharsets.UTF_8))); }
        catch (Exception bad) { Log.e(TAG, "manifest", bad); finish(); return; }
        view.open(book);
        report();
    }

    private void report() {
        try {
            int[] g = book.groups(true).get(PageBook.groupOf(book.groups(true), page));
            view.show(DeviceSurface.Reading.decode(new JSONObject().put("page", g[0]).put("to", g[1]).put("pageCount", book.pages.size()).put("zoom", zoom)
                    .put("x", x).put("y", y).put("fit", "page").put("layout", "double").put("contentId", "probe:1")
                    .put("actions", new JSONArray().put("goTo").put("view").put("close")).toString()), "Test screen");
        } catch (org.json.JSONException impossible) { throw new IllegalStateException(impossible); }
    }

    @Override protected void onNewIntent(android.content.Intent i) {
        String way = i.getStringExtra("fingers");
        if (way == null) return;
        final long t0 = android.os.SystemClock.uptimeMillis();
        float cx = view.getWidth() / 2f, cy = view.getHeight() * 0.42f;
        float from = way.equals("in") ? 90 : 420, to = way.equals("in") ? 270 : 60;
        touch(t0, android.view.MotionEvent.ACTION_DOWN, 0, cx - from, cy);
        touch(t0, android.view.MotionEvent.ACTION_POINTER_DOWN | 1 << android.view.MotionEvent.ACTION_POINTER_INDEX_SHIFT, 20, cx - from, cy, cx + from, cy);
        for (int n = 1; n <= 20; n++) { float d = from + (to - from) * n / 20f; touch(t0, android.view.MotionEvent.ACTION_MOVE, 20 + n * 16, cx - d, cy, cx + d, cy); }
        touch(t0, android.view.MotionEvent.ACTION_POINTER_UP | 1 << android.view.MotionEvent.ACTION_POINTER_INDEX_SHIFT, 360, cx - to, cy, cx + to, cy);
        for (int n = 1; n <= 12; n++) touch(t0, android.view.MotionEvent.ACTION_MOVE, 360 + n * 16, cx - to - n * 30, cy);
        touch(t0, android.view.MotionEvent.ACTION_UP, 570, cx - to - 360, cy);
    }

    private void touch(long start, int action, long after, float... at) {
        int n = at.length / 2;
        android.view.MotionEvent.PointerProperties[] who = new android.view.MotionEvent.PointerProperties[n];
        android.view.MotionEvent.PointerCoords[] where = new android.view.MotionEvent.PointerCoords[n];
        for (int k = 0; k < n; k++) {
            who[k] = new android.view.MotionEvent.PointerProperties(); who[k].id = k; who[k].toolType = android.view.MotionEvent.TOOL_TYPE_FINGER;
            where[k] = new android.view.MotionEvent.PointerCoords(); where[k].x = at[k * 2]; where[k].y = at[k * 2 + 1]; where[k].pressure = 1; where[k].size = 1;
        }
        main.postAtTime(() -> {
            android.view.MotionEvent e = android.view.MotionEvent.obtain(start, start + after, action, n, who, where, 0, 0, 1, 1, 0, 0, android.view.InputDevice.SOURCE_TOUCHSCREEN, 0);
            view.dispatchTouchEvent(e);
            e.recycle();
        }, start + after);
    }

    @Override public void onConfigurationChanged(android.content.res.Configuration c) { super.onConfigurationChanged(c); }
    @Override public void onBackPressed() { if (!view.back()) super.onBackPressed(); }
    @Override protected void onDestroy() { super.onDestroy(); io.shutdownNow(); }
}
