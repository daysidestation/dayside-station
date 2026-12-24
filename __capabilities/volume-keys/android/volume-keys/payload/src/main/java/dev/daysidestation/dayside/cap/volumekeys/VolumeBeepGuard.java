package dev.daysidestation.dayside.cap.volumekeys;

import android.accessibilityservice.AccessibilityServiceInfo;
import android.content.Context;
import android.database.ContentObserver;
import android.net.Uri;
import android.os.Handler;
import android.os.Looper;
import android.provider.Settings;
import android.view.accessibility.AccessibilityManager;
import dev.daysidestation.dayside.api.ShellServices;
import java.util.ArrayList;
import java.util.List;
import java.util.function.Consumer;
import org.json.JSONArray;
import org.json.JSONObject;

/**
 * Keeps the vendor's volume-key beep off.
 *
 * The Portal's own KeyEventAccessibilityService gets its own copy of every
 * volume key (accessibility services are not a chain) and answers with a loud
 * tone on the voice-assistant path. Removing it from
 * enabled_accessibility_services is the fix, and a reboot or vendor update puts
 * it back — the 2026-09-10 school session hit it eleven hours after a reboot.
 *
 * So the payload does the removal itself: once at start (which is every boot,
 * since the shell is START_STICKY and restarts on BOOT_COMPLETED) and again
 * whenever the setting changes under us. Our own write re-fires the observer;
 * the second pass finds nothing to remove and stops, so there is no loop.
 *
 * The setting alone does not prove the service is gone. On 2026-12-24 the Portal
 * had it bound, and beeping, for 19 hours with no entry in the setting. The likely
 * cause is a removal made while Android was still connecting the service. Android
 * only acts when the setting changes, so the guard also reads which services are
 * bound, a few times after each start and removal. For a stale one it puts the
 * entry back for a moment and takes it out again, which makes Android disconnect it.
 *
 * Touches ONLY components that mention "KeyEvent" and are not ours. The
 * Portal's presence and launcher services, and this app's own service, stay.
 */
final class VolumeBeepGuard {
    /** What the guard needs from Android. */
    interface Platform {
        /** The enabled_accessibility_services setting; null when it is not set. */
        String enabled();
        boolean write(String value);
        /** Components of the services Android has bound now, whatever the setting says. */
        List<String> bound();
        void later(Runnable task, long delayMs);
    }

    /** When the bound services are read, counted from a start or a removal. */
    static final long[] CHECKS_MS = { 5_000, 30_000, 120_000 };
    /** How long a stale entry stays back in the setting, so Android sees two changes and not none. */
    static final long HOLD_MS = 500;

    /** This app's component prefix, "<package>/". The guard never removes this app's own service. */
    private final String ours;
    private final Platform platform;
    private final Consumer<String> notes;
    /** Raised by each new round of checks and by end(), so older rounds do nothing. */
    private int round;
    /** True while a stale entry is back in the setting on purpose. */
    private boolean holding;
    private Runnable unwatch;

    VolumeBeepGuard(Platform platform, String ours, Consumer<String> notes) {
        this.platform = platform;
        this.ours = ours;
        this.notes = notes;
    }

    static VolumeBeepGuard start(Context context, ShellServices shell) {
        Handler handler = new Handler(Looper.getMainLooper());
        VolumeBeepGuard guard = new VolumeBeepGuard(new AndroidPlatform(context, handler),
                context.getPackageName() + "/", message -> shell.note("BEEP", message));
        Uri uri = Settings.Secure.getUriFor(Settings.Secure.ENABLED_ACCESSIBILITY_SERVICES);
        ContentObserver observer = new ContentObserver(handler) {
            @Override public void onChange(boolean selfChange) { guard.silence("changed"); }
        };
        context.getContentResolver().registerContentObserver(uri, false, observer);
        guard.unwatch = () -> context.getContentResolver().unregisterContentObserver(observer);
        guard.begin();
        return guard;
    }

    void stop() {
        if (unwatch != null) {
            try { unwatch.run(); } catch (Throwable ignored) { }
            unwatch = null;
        }
        end();
    }

    synchronized void begin() {
        silence("start");
        scheduleChecks();
    }

    synchronized void end() {
        round++;
        if (holding) {
            holding = false;
            strip("stop");
        }
    }

    static boolean beeps(String component, String ours) {
        return component.contains("KeyEvent") && !component.startsWith(ours);
    }

    /** One pass; returns what it did as JSON for the ops route and the shell log. */
    synchronized JSONObject silence(String reason) {
        // The entry is back on purpose: release() takes it out in a moment.
        if (holding) return answer(true, reason, new JSONArray());
        JSONObject out = strip(reason);
        if (out.optJSONArray("removed") != null && out.optJSONArray("removed").length() > 0) {
            if (out.optBoolean("ok")) scheduleChecks();
        } else if ("request".equals(reason) && out.optBoolean("ok")) {
            disconnectStale(out);
        }
        return out;
    }

    private JSONObject strip(String reason) {
        try {
            String cur = platform.enabled();
            JSONArray removed = new JSONArray();
            StringBuilder kept = new StringBuilder();
            if (cur != null) {
                for (String c : cur.split(":")) {
                    if (c.isEmpty()) continue;
                    if (beeps(c, ours)) { removed.put(c); continue; }
                    if (kept.length() > 0) kept.append(':');
                    kept.append(c);
                }
            }
            if (removed.length() == 0) return answer(true, reason, removed);
            boolean ok = platform.write(kept.toString());
            notes.accept((ok ? "silenced " : "FAILED to silence ") + removed.length() + " volume-beep service(s) on " + reason);
            return answer(ok, reason, removed);
        } catch (Throwable t) {
            return failed(t);
        }
    }

    private void scheduleChecks() {
        final int mine = ++round;
        for (long delay : CHECKS_MS) platform.later(() -> check(mine), delay);
    }

    private synchronized void check(int of) {
        if (of == round && !holding) disconnectStale(new JSONObject());
    }

    /** Bound but not in the setting: put the entries back, then take them out after HOLD_MS. */
    private void disconnectStale(JSONObject out) {
        try {
            String cur = platform.enabled();
            // With no list to add to, a write here could cost the other services theirs.
            if (cur == null || cur.isEmpty()) return;
            JSONArray stale = new JSONArray();
            StringBuilder with = new StringBuilder(cur);
            for (String c : platform.bound()) {
                if (!beeps(c, ours)) continue;
                stale.put(c);
                with.append(':').append(c);
            }
            if (stale.length() == 0) return;
            boolean ok = platform.write(with.toString());
            out.put("ok", ok).put("disconnecting", stale);
            notes.accept((ok ? "disconnecting " : "FAILED to disconnect ") + stale.length() + " volume-beep service(s) still bound");
            if (!ok) return;
            holding = true;
            platform.later(this::release, HOLD_MS);
        } catch (Throwable t) {
            failed(t);
        }
    }

    private synchronized void release() {
        if (!holding) return;
        holding = false;
        strip("disconnect");
    }

    private static JSONObject answer(boolean ok, String reason, JSONArray removed) {
        JSONObject out = new JSONObject();
        try { out.put("ok", ok).put("reason", reason).put("removed", removed); } catch (Throwable ignored) { }
        return out;
    }

    private JSONObject failed(Throwable t) {
        notes.accept("guard error " + t);
        JSONObject out = new JSONObject();
        try { out.put("ok", false).put("error", t.toString()); } catch (Throwable ignored) { }
        return out;
    }

    private static final class AndroidPlatform implements Platform {
        private final Context context;
        private final Handler handler;

        AndroidPlatform(Context context, Handler handler) {
            this.context = context;
            this.handler = handler;
        }

        @Override public String enabled() {
            return Settings.Secure.getString(context.getContentResolver(), Settings.Secure.ENABLED_ACCESSIBILITY_SERVICES);
        }

        @Override public boolean write(String value) {
            return Settings.Secure.putString(context.getContentResolver(), Settings.Secure.ENABLED_ACCESSIBILITY_SERVICES, value);
        }

        @Override public List<String> bound() {
            List<String> out = new ArrayList<>();
            AccessibilityManager am = (AccessibilityManager) context.getSystemService(Context.ACCESSIBILITY_SERVICE);
            if (am == null) return out;
            // Despite its name this answers from the manager's bound services, not from the setting.
            for (AccessibilityServiceInfo info : am.getEnabledAccessibilityServiceList(AccessibilityServiceInfo.FEEDBACK_ALL_MASK)) {
                if (info.getId() != null) out.add(info.getId());
            }
            return out;
        }

        @Override public void later(Runnable task, long delayMs) { handler.postDelayed(task, delayMs); }
    }
}
