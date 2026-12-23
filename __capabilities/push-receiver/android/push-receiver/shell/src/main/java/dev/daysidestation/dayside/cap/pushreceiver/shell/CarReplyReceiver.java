package dev.daysidestation.dayside.cap.pushreceiver.shell;

import android.app.RemoteInput;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.os.Bundle;
import android.util.Log;

import dev.daysidestation.dayside.api.PayloadPort;

import org.json.JSONException;
import org.json.JSONObject;

/**
 * The Dayside conversation's actions in Android Auto (and on the phone): Reply, with the
 * driver's words from RemoteInput, and Mark as read. Started only by this app's own
 * PendingIntents (not exported). Hands each to the payload's port `push-car`, which signs
 * and sends the reply; the shell never sees a key or a nonce beyond passing it on. The
 * words are never logged.
 */
public final class CarReplyReceiver extends BroadcastReceiver {
    static final String PORT = "push-car";
    static final String TAG = "CarReply";
    static final String REPLY_KEY = "car_reply";
    static final long WAIT_FOR_PAYLOAD_MS = 25_000L;

    @Override public void onReceive(Context context, Intent intent) {
        String op = intent.getStringExtra("op");
        JSONObject request = new JSONObject();
        try {
            if ("read".equals(op)) {
                request.put("op", "read");
            } else if ("reply".equals(op)) {
                Bundle results = RemoteInput.getResultsFromIntent(intent);
                CharSequence words = results == null ? null : results.getCharSequence(REPLY_KEY);
                request.put("op", "reply")
                        .put("notificationId", intent.getStringExtra("notificationId"))
                        .put("nonceId", intent.getStringExtra("nonceId"))
                        .put("nonce", intent.getStringExtra("nonce"))
                        .put("reply", words == null ? "" : words.toString());
            } else {
                return;
            }
        } catch (JSONException impossible) {
            return;
        }
        PendingResult pending = goAsync();
        Thread t = new Thread(() -> {
            try {
                PayloadPort.named(PORT).call(request.toString(), WAIT_FOR_PAYLOAD_MS);
            } catch (PayloadPort.NotReadyException notReady) {
                Log.w(TAG, "car " + op + ": payload not ready");
            } catch (Exception failed) {
                Log.w(TAG, "car " + op + " failed: " + failed.getClass().getSimpleName());
            } finally {
                pending.finish();
            }
        }, "car-reply");
        t.start();
    }
}
