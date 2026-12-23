package dev.daysidestation.dayside.cap.pushreceiver;

import org.json.JSONException;
import org.json.JSONObject;

import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicReference;

/**
 * The payload's side of the port `push-approval`: the shell's approval screens
 * (ApprovalActivity, TermsActivity, AttentionActivity) hand a press here as JSON and get
 * the outcome back. A press home took removes the card; one home refused replaces the
 * card's buttons with why. A press that never reached home (cancelled, no key, no
 * network) leaves the card as it was, to try again; the screen that asked shows why.
 *
 *   in   {"op":"press","notificationId","actionId","tag","approval":{…},"choice":{…}|null,"reply":"…"|null}
 *   out  {"ok":bool,"code":"…"|null,"text":"…"}
 */
final class ApprovalPort {
    static final String NAME = "push-approval";
    /** A fingerprint prompt waits for a person. */
    static final long WAIT_MS = 120_000L;

    private final ApprovalPresser presser;
    private final PushRenderer renderer;

    ApprovalPort(ApprovalPresser presser, PushRenderer renderer) {
        this.presser = presser;
        this.renderer = renderer;
    }

    /** Runs on the shell's calling thread (never the main thread) and waits for the outcome. */
    String handle(String request) throws JSONException {
        JSONObject in = new JSONObject(request);
        if (!"press".equals(in.optString("op"))) return error("UNKNOWN_OP", "Unknown request.");
        ApprovalPrompt prompt = ApprovalPrompt.parse(in.optJSONObject("approval"));
        String notificationId = in.optString("notificationId", "");
        String actionId = in.optString("actionId", "");
        if (prompt == null || notificationId.isEmpty() || actionId.isEmpty()) return error("MALFORMED", "This request cannot be answered here.");
        String tag = in.optString("tag", "");
        String reply = in.isNull("reply") ? null : in.optString("reply", null);
        ApprovalPresser.Press press = new ApprovalPresser.Press(notificationId, actionId, prompt, in.optJSONObject("choice"), reply);

        CountDownLatch latch = new CountDownLatch(1);
        AtomicReference<ApprovalPresser.Outcome> out = new AtomicReference<>();
        presser.press(press, o -> {
            out.set(o);
            latch.countDown();
        });
        try {
            if (!latch.await(WAIT_MS, TimeUnit.MILLISECONDS)) return error("TIMEOUT", "Not sent: no answer in time.");
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            return error("INTERRUPTED", "Not sent.");
        }
        ApprovalPresser.Outcome o = out.get();
        if (!tag.isEmpty()) {
            if (o.done) renderer.dismiss(tag);
            else if (o.refusedByHome) renderer.outcome(tag, notificationId, o.text);
            // An inline reply leaves the card waiting on its reply until it is posted again.
            else if (reply != null) renderer.restore(tag);
        }
        return o.json().toString();
    }

    private static String error(String code, String text) {
        return new ApprovalPresser.Outcome(false, code, text).json().toString();
    }
}
