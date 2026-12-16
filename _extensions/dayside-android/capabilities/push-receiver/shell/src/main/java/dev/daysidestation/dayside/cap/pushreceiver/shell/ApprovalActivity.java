package dev.daysidestation.dayside.cap.pushreceiver.shell;

import android.app.Activity;
import android.app.KeyguardManager;
import android.app.RemoteInput;
import android.content.Context;
import android.content.Intent;
import android.os.Build;
import android.os.Bundle;
import android.view.WindowManager;

import dev.daysidestation.dayside.api.PayloadPort;

import org.json.JSONException;
import org.json.JSONObject;

/**
 * One answer to an approval push, from its card or its full-screen view: translucent,
 * nothing of its own on screen. It dismisses the lock screen first only for a low-tier
 * approval whose request asks for that (unlocksFirst), then hands the press to the payload (port `push-approval`), which signs and
 * sends it, and shows the outcome as a toast. Options and a Deny that needs a message
 * open TermsActivity instead.
 *
 * Not exported: only this app's own notification actions and views start it. The press
 * and the sheet are JSON the payload made (ApprovalPrompt), so a payload swap cannot break
 * this installed half.
 */
public final class ApprovalActivity extends Activity {
    public static final String EXTRA_PRESS = "dev.daysidestation.dayside.push.approval.press";
    public static final String EXTRA_SHEET = "dev.daysidestation.dayside.push.approval.sheet";
    /** The inline reply's key on the card's Deny action. */
    public static final String REPLY_KEY = "dev.daysidestation.dayside.push.approval.reply";
    static final String PORT = "push-approval";
    /** How long to wait for a payload to attach; the call itself then waits for the person. */
    private static final long WAIT_FOR_PAYLOAD_MS = 5_000L;

    public static Intent intent(Context context, String pressJson, String sheetJson) {
        return new Intent(context, ApprovalActivity.class)
                .putExtra(EXTRA_PRESS, pressJson)
                .putExtra(EXTRA_SHEET, sheetJson)
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_NO_ANIMATION);
    }

    @Override protected void onCreate(Bundle saved) {
        super.onCreate(saved);
        if (Build.VERSION.SDK_INT >= 27) {
            setShowWhenLocked(true);
        } else {
            getWindow().addFlags(WindowManager.LayoutParams.FLAG_SHOW_WHEN_LOCKED);
        }
        JSONObject press;
        try {
            press = new JSONObject(String.valueOf(getIntent().getStringExtra(EXTRA_PRESS)));
        } catch (JSONException unreadable) {
            finish();
            return;
        }
        String sheet = getIntent().getStringExtra(EXTRA_SHEET);
        String actionId = press.optString("actionId", "");
        String reply = typedReply(getIntent());
        if (actionId.endsWith("_TERMS")) {
            startActivity(TermsActivity.intent(this, press.toString(), sheet, TermsActivity.MODE_TERMS));
            finish();
            return;
        }
        if (actionId.endsWith("_DENY") && reply == null && needsDenySheet(sheet)) {
            startActivity(TermsActivity.intent(this, press.toString(), sheet, TermsActivity.MODE_DENY));
            finish();
            return;
        }
        try {
            if (reply != null) press.put("reply", reply);
        } catch (JSONException impossible) {
            finish();
            return;
        }
        afterUnlock(this, press, () -> send(this, press.toString(), this::finish));
    }

    /** A Deny from the full-screen view (no inline reply) that takes a message asks for it first. */
    private static boolean needsDenySheet(String sheet) {
        try {
            return !"off".equals(new JSONObject(String.valueOf(sheet)).optString("denyMessage", "optional"));
        } catch (JSONException unreadable) {
            return false;
        }
    }

    private static String typedReply(Intent intent) {
        Bundle results = RemoteInput.getResultsFromIntent(intent);
        CharSequence text = results == null ? null : results.getCharSequence(REPLY_KEY);
        return text == null ? null : text.toString();
    }

    /**
     * Whether a press dismisses the lock screen before it is signed. A deny never does: it is
     * a dismissal, signed by the device key. A high-tier approval does not either: its
     * fingerprint prompt (biometric's ConfirmActivity, shown when locked) runs over the lock
     * screen and is the person's proof. A low-tier approval, signed by the device key with no
     * one present, asks for the unlock when the request says so (requires_unlock).
     */
    static boolean unlocksFirst(String actionId, String tier, boolean requiresUnlock) {
        if (actionId == null || actionId.endsWith("_DENY")) return false;
        if ("high".equals(tier)) return false;
        return requiresUnlock;
    }

    /** Runs `then` once the phone is unlocked, when the press needs that (unlocksFirst); else at once. */
    static void afterUnlock(Activity activity, JSONObject press, Runnable then) {
        KeyguardManager keyguard = (KeyguardManager) activity.getSystemService(Context.KEYGUARD_SERVICE);
        JSONObject approval = press.optJSONObject("approval");
        boolean unlock = unlocksFirst(press.optString("actionId", ""), approval == null ? "" : approval.optString("tier", ""),
                press.optBoolean("requiresUnlock", true));
        if (unlock && keyguard != null && keyguard.isKeyguardLocked()) {
            keyguard.requestDismissKeyguard(activity, new KeyguardManager.KeyguardDismissCallback() {
                @Override public void onDismissSucceeded() { then.run(); }
                @Override public void onDismissCancelled() { toast(activity, "Not sent: the phone stayed locked."); activity.finish(); }
                @Override public void onDismissError() { toast(activity, "Not sent: the phone stayed locked."); activity.finish(); }
            });
            return;
        }
        then.run();
    }

    /** Hands the press to the payload off the main thread, shows the outcome, then runs `after` on the main thread. */
    static void send(Activity activity, String pressJson, Runnable after) {
        Thread t = new Thread(() -> {
            String text;
            try {
                String request = new JSONObject(pressJson).put("op", "press").toString();
                JSONObject out = new JSONObject(PayloadPort.named(PORT).call(request, WAIT_FOR_PAYLOAD_MS));
                // It lands on someone else's device, so home's own words are said; a bare "Sent." is not.
                String said = out.optString("text", "").trim();
                text = out.optBoolean("ok") ? (said.isEmpty() || said.equals("Sent.") ? null : said) : (said.isEmpty() ? "Not sent." : said);
            } catch (PayloadPort.NotReadyException notReady) {
                text = "Not sent: Dayside is starting. Try again.";
            } catch (Exception failed) {
                text = "Not sent.";
            }
            String shown = text;
            activity.runOnUiThread(() -> {
                if (shown != null) toast(activity, shown);
                after.run();
            });
        }, "Dayside-approval");
        t.setDaemon(true);
        t.start();
    }

    static void toast(Context context, String text) {
        dev.daysidestation.dayside.shellkit.Notice.say(context.getApplicationContext(), text);
    }
}
