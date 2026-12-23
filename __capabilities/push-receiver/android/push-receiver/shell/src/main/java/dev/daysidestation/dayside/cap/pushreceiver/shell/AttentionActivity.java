package dev.daysidestation.dayside.cap.pushreceiver.shell;

import android.app.Activity;
import android.app.KeyguardManager;
import android.content.Context;
import android.content.Intent;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.view.Gravity;
import android.view.View;
import android.view.WindowManager;
import android.widget.ImageView;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;

import dev.daysidestation.dayside.shellkit.Buttons;
import dev.daysidestation.dayside.shellkit.DaysideTheme;
import dev.daysidestation.dayside.shellkit.DaysideTheme.Type;
import dev.daysidestation.dayside.shellkit.MaxWidthFrame;
import dev.daysidestation.dayside.shellkit.Space;
import dev.daysidestation.dayside.shellkit.WindowClass;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.lang.ref.WeakReference;
import java.net.HttpURLConnection;
import java.net.URL;
import java.util.ArrayList;
import java.util.List;

/**
 * A full-screen push: the view a push's full-screen intent opens over the lock screen,
 * like an incoming call. It only draws: the payload's AttentionView has already checked
 * the blocks, made every link into this app's link and every image into an absolute
 * address. A button opens its link through the link activity (after the lock screen, if
 * the phone is locked) and closes the view; Close closes it. It closes itself after the
 * push's timeoutSec (0: it stays), and when home cancels or dismisses the push. The
 * notification stays in the tray either way. An approval push's answers (approval blocks)
 * go to ApprovalActivity, which signs and sends them through the payload.
 *
 * Not exported: only this app's own full-screen PendingIntent starts it.
 */
public final class AttentionActivity extends Activity {
    public static final String EXTRA_VIEW = "dev.daysidestation.dayside.push.view";
    private static final int MAX_IMAGE_BYTES = 4 * 1024 * 1024;

    private static WeakReference<AttentionActivity> live = new WeakReference<>(null);

    private final Handler main = new Handler(Looper.getMainLooper());
    private final List<Runnable> ticks = new ArrayList<>();
    private final Runnable tick = this::tick;
    private final Runnable timeout = this::finish;
    private String id = "";
    private String key = "";
    /** An approval push's shared press and terms sheet (AttentionView), or null. */
    private JSONObject approval;

    /** The intent the full-screen PendingIntent carries. */
    public static Intent intent(Context context, String viewJson) {
        return new Intent(context, AttentionActivity.class)
                .putExtra(EXTRA_VIEW, viewJson)
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
    }

    /** Closes the view if it shows this push (by notification id or card key). Any thread. */
    public static void close(String idOrKey) {
        if (idOrKey == null || idOrKey.isEmpty()) return;
        new Handler(Looper.getMainLooper()).post(() -> {
            AttentionActivity a = live.get();
            if (a != null && !a.isFinishing() && (idOrKey.equals(a.id) || idOrKey.equals(a.key))) a.finish();
        });
    }

    @Override protected void attachBaseContext(Context base) {
        super.attachBaseContext(DaysideTheme.wrap(base));
    }

    @Override protected void onCreate(Bundle state) {
        super.onCreate(state);
        if (Build.VERSION.SDK_INT >= 27) {
            setShowWhenLocked(true);
            setTurnScreenOn(true);
        } else {
            getWindow().addFlags(WindowManager.LayoutParams.FLAG_SHOW_WHEN_LOCKED | WindowManager.LayoutParams.FLAG_TURN_SCREEN_ON);
        }
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        show(getIntent());
    }

    @Override protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        show(intent);
    }

    @Override protected void onDestroy() {
        main.removeCallbacksAndMessages(null);
        if (live.get() == this) live = new WeakReference<>(null);
        super.onDestroy();
    }

    private void show(Intent intent) {
        main.removeCallbacksAndMessages(null);
        ticks.clear();
        JSONObject view;
        try {
            view = new JSONObject(intent == null ? "" : String.valueOf(intent.getStringExtra(EXTRA_VIEW)));
        } catch (JSONException unreadable) {
            finish();
            return;
        }
        live = new WeakReference<>(this);
        id = view.optString("id", "");
        key = view.optString("key", "");
        approval = view.optJSONObject("approval");
        DaysideTheme t = DaysideTheme.of(this);
        getWindow().setStatusBarColor(t.background);
        getWindow().setNavigationBarColor(t.background);

        LinearLayout column = new LinearLayout(this);
        column.setOrientation(LinearLayout.VERTICAL);
        column.setGravity(Gravity.CENTER_HORIZONTAL);
        int pad = Space.px(this, Space.XL);
        column.setPadding(pad, Space.px(this, Space.XXL * 2), pad, pad);
        JSONArray blocks = view.optJSONArray("blocks");
        for (int i = 0; blocks != null && i < blocks.length(); i++) {
            View v = block(t, blocks.optJSONObject(i));
            if (v == null) continue;
            LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(-1, -2);
            lp.topMargin = Space.px(this, Space.L);
            column.addView(v, lp);
        }
        TextView close = Buttons.quiet(this, "Close");
        close.setOnClickListener(v -> finish());
        LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(-1, -2);
        lp.topMargin = Space.px(this, Space.XL);
        column.addView(close, lp);

        ScrollView scroll = new ScrollView(this);
        scroll.setBackgroundColor(t.background);
        scroll.setFillViewport(true);
        scroll.addView(MaxWidthFrame.centred(this, column, WindowClass.READABLE_MAX_DP));
        setContentView(scroll);

        if (!ticks.isEmpty()) main.post(tick);
        int timeoutSec = view.optInt("timeoutSec", 0);
        if (timeoutSec > 0) main.postDelayed(timeout, timeoutSec * 1000L);
    }

    private View block(DaysideTheme t, JSONObject b) {
        if (b == null) return null;
        switch (b.optString("type")) {
            case "title": {
                TextView v = t.text(this, b.optString("text"), Type.DISPLAY, t.ink, true);
                v.setGravity(Gravity.CENTER);
                if (Build.VERSION.SDK_INT >= 28) v.setAccessibilityHeading(true);
                return v;
            }
            case "body": {
                TextView v = t.text(this, b.optString("text"), Type.BODY, t.inkMuted, false);
                v.setGravity(Gravity.CENTER);
                return v;
            }
            case "image": return image(b.optString("url"));
            case "countdown": return countdown(t, b.optLong("untilMs"), b.isNull("label") ? "" : b.optString("label"));
            case "button": {
                TextView v = b.optBoolean("primary") ? Buttons.filled(this, b.optString("label")) : Buttons.text(this, b.optString("label"));
                String href = b.optString("href");
                v.setOnClickListener(x -> open(href));
                return v;
            }
            case "approval": {
                if (approval == null) return null;
                String label = b.optString("label");
                TextView v = b.optBoolean("primary") ? Buttons.filled(this, label) : Buttons.text(this, label);
                String actionId = b.optString("actionId");
                v.setOnClickListener(x -> answer(actionId));
                return v;
            }
            case "link": {
                TextView v = Buttons.text(this, b.optString("label"));
                String href = b.optString("href");
                v.setOnClickListener(x -> open(href));
                return v;
            }
            default: return null;
        }
    }

    /** A label over the time left, counted down each second; "Now" once it has passed. */
    private View countdown(DaysideTheme t, long untilMs, String label) {
        LinearLayout box = new LinearLayout(this);
        box.setOrientation(LinearLayout.VERTICAL);
        box.setGravity(Gravity.CENTER_HORIZONTAL);
        if (!label.isEmpty()) box.addView(t.text(this, label, Type.LABEL, t.inkMuted, false));
        TextView left = t.text(this, "", Type.NUMERAL, t.ink, true);
        left.setGravity(Gravity.CENTER);
        box.addView(left);
        ticks.add(() -> left.setText(timeLeft(untilMs - System.currentTimeMillis())));
        return box;
    }

    static String timeLeft(long ms) {
        if (ms <= 0) return "Now";
        long s = (ms + 999) / 1000;
        long h = s / 3600, m = (s % 3600) / 60, sec = s % 60;
        return h > 0 ? String.format(java.util.Locale.ROOT, "%d:%02d:%02d", h, m, sec)
                : String.format(java.util.Locale.ROOT, "%d:%02d", m, sec);
    }

    private void tick() {
        for (Runnable r : ticks) r.run();
        main.postDelayed(tick, 1000);
    }

    /** Loaded off the main thread; a picture that does not load leaves no gap. */
    private View image(String url) {
        ImageView v = new ImageView(this);
        v.setAdjustViewBounds(true);
        v.setScaleType(ImageView.ScaleType.FIT_CENTER);
        v.setVisibility(View.GONE);
        v.setContentDescription(null);
        Thread loader = new Thread(() -> {
            Bitmap bitmap = fetch(url);
            if (bitmap != null) main.post(() -> { v.setImageBitmap(bitmap); v.setVisibility(View.VISIBLE); });
        }, "Dayside-push-image");
        loader.setDaemon(true);
        loader.start();
        return v;
    }

    private static Bitmap fetch(String url) {
        if (url == null || !(url.startsWith("https://") || url.startsWith("http://"))) return null;
        HttpURLConnection c = null;
        try {
            c = (HttpURLConnection) new URL(url).openConnection();
            c.setConnectTimeout(5000);
            c.setReadTimeout(10000);
            if (c.getResponseCode() != 200) return null;
            try (InputStream in = c.getInputStream(); ByteArrayOutputStream out = new ByteArrayOutputStream()) {
                byte[] buf = new byte[16 * 1024];
                int n;
                while ((n = in.read(buf)) > 0) {
                    out.write(buf, 0, n);
                    if (out.size() > MAX_IMAGE_BYTES) return null;
                }
                byte[] bytes = out.toByteArray();
                return BitmapFactory.decodeByteArray(bytes, 0, bytes.length);
            }
        } catch (Exception | OutOfMemoryError unloadable) {
            return null;
        } finally {
            if (c != null) c.disconnect();
        }
    }

    /** Hands one answer of an approval push to ApprovalActivity and closes the view; the card stays until home takes it. */
    private void answer(String actionId) {
        JSONObject press = approval.optJSONObject("press");
        JSONObject sheet = approval.optJSONObject("sheet");
        if (press != null && sheet != null) {
            try {
                String withAction = new JSONObject(press.toString()).put("actionId", actionId).toString();
                startActivity(ApprovalActivity.intent(this, withAction, sheet.toString()));
            } catch (JSONException | RuntimeException notStarted) {
                // The card's own buttons still answer.
            }
        }
        finish();
    }

    /** Opens this app's link, after the lock screen when the phone is locked, and closes the view. */
    private void open(String href) {
        if (href == null || !href.startsWith("dayside://")) { finish(); return; }
        Intent link = new Intent(Intent.ACTION_VIEW, Uri.parse(href)).setPackage(getPackageName())
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        KeyguardManager keyguard = (KeyguardManager) getSystemService(Context.KEYGUARD_SERVICE);
        if (keyguard != null && keyguard.isKeyguardLocked()) {
            keyguard.requestDismissKeyguard(this, new KeyguardManager.KeyguardDismissCallback() {
                @Override public void onDismissSucceeded() { start(link); }
            });
            return;
        }
        start(link);
    }

    private void start(Intent link) {
        try {
            startActivity(link);
        } catch (RuntimeException noHandler) {
            // The link activity is this app's own; nothing else to try.
        }
        finish();
    }
}
