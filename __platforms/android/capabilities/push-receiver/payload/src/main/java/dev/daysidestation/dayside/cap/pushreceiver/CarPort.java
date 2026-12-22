package dev.daysidestation.dayside.cap.pushreceiver;

import org.json.JSONException;
import org.json.JSONObject;

import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicReference;

/**
 * The payload's side of the port `push-car`: the shell's CarReplyReceiver hands the
 * Dayside conversation's actions here.
 *
 *   in   {"op":"reply","notificationId","nonceId","nonce","reply"}   the driver answered
 *        {"op":"read"}                                               marked as read
 *   out  {"ok":bool,"code":"…"|null}
 *
 * A reply shows in the conversation at once; one that could not be sent is followed by a
 * line from the phone saying so, which Android Auto reads aloud.
 */
final class CarPort {
    static final String NAME = "push-car";
    static final long WAIT_MS = 20_000L;

    /** The conversation, as the port changes it. */
    interface Conversation {
        void replied(String text);
        void note(String text);
        void read();
    }

    private final CarReplyPresser presser;
    private final Conversation conversation;

    CarPort(CarReplyPresser presser, Conversation conversation) {
        this.presser = presser;
        this.conversation = conversation;
    }

    String handle(String request) throws JSONException {
        JSONObject in = new JSONObject(request);
        String op = in.optString("op");
        if ("read".equals(op)) {
            conversation.read();
            return result(true, null);
        }
        if (!"reply".equals(op)) return result(false, "UNKNOWN_OP");
        String text = in.optString("reply", "").trim();
        if (!text.isEmpty()) conversation.replied(text);
        CountDownLatch latch = new CountDownLatch(1);
        AtomicReference<CarReplyPresser.Outcome> out = new AtomicReference<>();
        presser.reply(in.optString("notificationId", ""), in.optString("nonceId", ""), in.optString("nonce", ""), text, o -> {
            out.set(o);
            latch.countDown();
        });
        try {
            if (!latch.await(WAIT_MS, TimeUnit.MILLISECONDS)) {
                conversation.note("That did not reach home in time.");
                return result(false, "TIMEOUT");
            }
        } catch (InterruptedException interrupted) {
            Thread.currentThread().interrupt();
            return result(false, "INTERRUPTED");
        }
        CarReplyPresser.Outcome o = out.get();
        if (!o.sent) conversation.note(noteFor(o.code));
        return result(o.sent, o.code);
    }

    static String noteFor(String code) {
        if ("NO_NONCE".equals(code)) return "This message cannot be answered from the car.";
        if ("UNAVAILABLE".equals(code)) return "This phone is not set up to answer home yet.";
        if ("NOT_SENT".equals(code)) return "Home did not answer. Try again in a minute.";
        if ("REPLY_INVALID".equals(code)) return "I did not catch that.";
        return "Home did not take that reply.";
    }

    private static String result(boolean ok, String code) throws JSONException {
        return new JSONObject().put("ok", ok).put("code", code == null ? JSONObject.NULL : code).toString();
    }
}
