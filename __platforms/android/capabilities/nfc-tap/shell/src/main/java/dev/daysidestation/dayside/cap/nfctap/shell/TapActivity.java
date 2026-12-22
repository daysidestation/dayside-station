package dev.daysidestation.dayside.cap.nfctap.shell;

import android.app.Activity;
import android.app.KeyguardManager;
import android.content.Context;
import android.content.Intent;
import android.nfc.NfcAdapter;
import android.nfc.Tag;
import android.os.Build;
import android.os.Bundle;
import android.os.PowerManager;
import android.util.Log;
import android.view.WindowManager;

import dev.daysidestation.dayside.api.PayloadPort;
import dev.daysidestation.dayside.shellkit.PayloadReady;
import dev.daysidestation.dayside.shellkit.ShellStart;

import org.json.JSONObject;

/**
 * A sticker tapped with the phone. Android's tag dispatch starts this activity (a household
 * sticker's dayside://tap record, or the NfcA + MIFARE Ultralight tech filter). It reads
 * the tag's id and nothing else, with whether the phone is locked and its screen on, and
 * hands {uid, lockState, screen} to the payload through the port `nfc`, which applies the
 * lock setting and talks to home. The payload answers with what is left to do here:
 *
 *   {"effect":"done"}                  nothing; the activity closes
 *   {"effect":"admin","uid","admin"}   an admin phone read a tag that is not a sticker: open
 *                                      AdminActivity with it, then close
 *   {"effect":"unlock","tapId":"..."}  ask for the lock screen to be dismissed; when it is,
 *                                      the same tap goes back as unlocked, else as cancelled
 *
 * No window of its own (translucent, and touches pass through it), over the lock screen so
 * a prompt the payload starts (the fingerprint) can show there. Installed half: it shares
 * no types with the payload, only JSON on the port.
 */
public final class TapActivity extends Activity {
    static final String PORT = "nfc";
    private static final String TAG = "DaysideNfc";
    /** How long a call waits for the port's handler once the payload says it is ready. */
    private static final long ATTACH_WAIT_MS = 1_000L;

    @Override protected void onCreate(Bundle saved) {
        super.onCreate(saved);
        if (Build.VERSION.SDK_INT >= 27) {
            setShowWhenLocked(true);
        } else {
            getWindow().addFlags(WindowManager.LayoutParams.FLAG_SHOW_WHEN_LOCKED);
        }
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_NOT_TOUCHABLE);
        if (saved != null) {
            // Recreated (a rotation): the first instance's thread already has the tap.
            finish();
            return;
        }
        take(getIntent());
    }

    @Override protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        take(intent);
    }

    static final class Scan {
        final String uid;
        final Intent original;

        Scan(String uid, Intent original) {
            this.uid = uid;
            this.original = original;
        }

        boolean current(Scan latest, String responseUid) {
            return this == latest && uid.equals(responseUid);
        }
    }

    private Scan latest;

    static void route(Runnable inspect, Runnable tap) {
        if (ManagerReader.managing()) inspect.run();
        else tap.run();
    }

    private void take(Intent intent) {
        latest = null;
        route(() -> {
            ManagerReader.scan(tagOf(intent));
            finish();
        }, () -> ordinaryTap(intent));
    }

    private void ordinaryTap(Intent intent) {
        String uid = uidOf(intent);
        if (uid == null) {
            Log.w(TAG, "a tag intent with no id");
            finish();
            return;
        }
        Scan scan = new Scan(uid, intent);
        latest = scan;
        submit(scan);
    }

    private void submit(Scan scan) {
        String lockState = locked() ? "locked" : "unlocked";
        String screen = screenOn() ? "on" : "off";
        Log.i(TAG, "tap lock=" + lockState + " screen=" + screen);
        ShellStart.ensure(this);
        JSONObject request = new JSONObject();
        try {
            request.put("op", "tap").put("uid", scan.uid).put("lockState", lockState).put("screen", screen);
        } catch (Exception impossible) {
            finish();
            return;
        }
        send(scan, request);
    }

    /**
     * Off the main thread: the payload may still be loading, and the call returns only when
     * the tap is done (a fingerprint prompt and two trips home at most), so a prompt the
     * payload starts has this activity under it.
     */
    private void send(Scan scan, JSONObject request) {
        new Thread(() -> {
            JSONObject answer = null;
            try {
                PayloadReady.Answer ready = PayloadReady.await(PORT);
                if (ready.ready()) answer = new JSONObject(PayloadPort.named(PORT).call(request.toString(), ATTACH_WAIT_MS));
                else Log.w(TAG, "the payload is not there: " + ready.state);
            } catch (Throwable failed) {
                // The payload is replaceable code; whatever it throws must not take this activity down.
                Log.w(TAG, "the payload failed on a tap: " + failed.getClass().getSimpleName());
            }
            final JSONObject result = answer;
            runOnUiThread(() -> after(scan, result));
        }, "Dayside-nfc-tap").start();
    }

    private void after(Scan scan, JSONObject answer) {
        if (scan != latest || isFinishing() || isDestroyed()) return;
        if (answer != null && "unlock".equals(answer.optString("effect"))) {
            unlockThenResend(scan, answer.optString("tapId", ""));
            return;
        }
        if (answer != null && "admin".equals(answer.optString("effect")) && answer.optJSONObject("admin") != null
                && scan.current(latest, answer.optString("uid", ""))) {
            // An admin phone: the tag is administered on its own screen (not over the lock screen:
            // the system asks for the unlock first), and this activity has done its part.
            startActivity(new Intent(this, AdminActivity.class)
                    .putExtra(AdminActivity.EXTRA_UID, answer.optString("uid", ""))
                    .putExtra(AdminActivity.EXTRA_ADMIN, answer.optJSONObject("admin").toString())
                    .putExtra(AdminActivity.EXTRA_TAG_INTENT, scan.original));
        }
        finish();
    }

    private void unlockThenResend(Scan scan, String tapId) {
        KeyguardManager km = (KeyguardManager) getSystemService(Context.KEYGUARD_SERVICE);
        if (km == null || !km.isKeyguardLocked()) {
            resend(scan, tapId, true);
            return;
        }
        km.requestDismissKeyguard(this, new KeyguardManager.KeyguardDismissCallback() {
            @Override public void onDismissSucceeded() { resend(scan, tapId, true); }

            @Override public void onDismissCancelled() { resend(scan, tapId, false); }

            @Override public void onDismissError() { resend(scan, tapId, false); }
        });
    }

    /** The same tap again: unlocked now, or the unlock refused. The payload does the rest. */
    private void resend(Scan scan, String tapId, boolean unlocked) {
        if (scan != latest || isFinishing() || isDestroyed()) return;
        JSONObject request = new JSONObject();
        try {
            request.put("op", unlocked ? "unlocked" : "unlock-cancelled").put("tapId", tapId);
        } catch (Exception impossible) {
            finish();
            return;
        }
        send(scan, request);
    }

    private boolean locked() {
        KeyguardManager km = (KeyguardManager) getSystemService(Context.KEYGUARD_SERVICE);
        return km != null && km.isKeyguardLocked();
    }

    private boolean screenOn() {
        PowerManager pm = (PowerManager) getSystemService(Context.POWER_SERVICE);
        return pm != null && pm.isInteractive();
    }

    /**
     * The tag's id as lower-case hex, or null. Only from a tag dispatch (the system's Tag
     * object, which another app cannot make), never from an extra an app could set.
     */
    @SuppressWarnings("deprecation")
    static String uidOf(Intent intent) {
        Tag tag = tagOf(intent);
        return tag == null ? null : hex(tag.getId());
    }

    private static Tag tagOf(Intent intent) {
        if (intent == null) return null;
        String action = intent.getAction();
        if (!NfcAdapter.ACTION_NDEF_DISCOVERED.equals(action) && !NfcAdapter.ACTION_TECH_DISCOVERED.equals(action)
                && !NfcAdapter.ACTION_TAG_DISCOVERED.equals(action)) return null;
        return intent.getParcelableExtra(NfcAdapter.EXTRA_TAG);
    }

    static String hex(byte[] id) {
        if (id == null || id.length == 0 || id.length > 16) return null;
        StringBuilder out = new StringBuilder(id.length * 2);
        for (byte b : id) out.append(String.format(java.util.Locale.ROOT, "%02x", b & 0xff));
        return out.toString();
    }
}
