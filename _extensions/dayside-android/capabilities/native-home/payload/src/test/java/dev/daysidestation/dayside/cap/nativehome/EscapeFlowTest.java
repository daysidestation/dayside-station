package dev.daysidestation.dayside.cap.nativehome;

import org.json.JSONObject;
import org.junit.Test;
import java.util.function.Consumer;
import static org.junit.Assert.*;

public class EscapeFlowTest implements EscapeFlow.Host {
    long now;
    int grants, cancels;
    boolean visible = true;
    String op;
    Runnable pick, poll, timeout;
    Consumer<JSONObject> result;
    EscapeFlow flow = new EscapeFlow(this);

    public long elapsed() { return now; }
    public long wall() { return now; }
    public boolean foreground() { return visible; }
    public void status(String text) {}
    public void choice(String name, Runnable action) { pick = action; }
    public void granted() { grants++; }
    public void later(long delay, Runnable action) {
        if (delay == 2000) poll = action;
        else timeout = action;
    }
    public void send(String op, String field, String value, Consumer<JSONObject> done) {
        this.op = op;
        if ("cancel".equals(op)) cancels++;
        else result = done;
    }

    void ask() throws Exception {
        flow.parents();
        result.accept(new JSONObject("{parents:[{id:'p',name:'Parent'}]}"));
        pick.run();
        assertEquals("ask", op);
    }

    void pending() throws Exception {
        ask();
        result.accept(new JSONObject("{requestId:'r',expiresAt:9000}"));
        now = 2000;
        poll.run();
        poll = null;
        assertEquals("take", op);
    }

    void latePhone() throws Exception {
        result.accept(new JSONObject("{state:'approved'}"));
        assertEquals(0, grants);
        assertEquals(1, cancels);
    }

    @Test public void dismissalDuringAskCancelsLateRequest() throws Exception {
        ask();
        flow.close();
        result.accept(new JSONObject("{requestId:'r',expiresAt:9000}"));
        assertEquals(1, cancels);
        assertNull(poll);
    }

    @Test public void backOrScreenOffDuringPoll() throws Exception {
        pending();
        flow.close();
        latePhone();
    }

    @Test public void lossOfForegroundBeforePauseCallback() throws Exception {
        pending();
        visible = false;
        latePhone();
    }

    @Test public void timeoutBeforeLateApproval() throws Exception {
        pending();
        now = 9000;
        timeout.run();
        latePhone();
    }

    @Test public void switchingMethodsIgnoresCodeSuccess() throws Exception {
        flow.code("000000");
        Consumer<JSONObject> delayed = result;
        flow.close();
        new EscapeFlow(this).parents();
        delayed.accept(new JSONObject("{ok:true}"));
        assertEquals(0, grants);
    }

    @Test public void serverDeadlineAppliesBeforeTimerCallback() throws Exception {
        pending();
        now = 9000;
        result.accept(new JSONObject("{state:'approved'}"));
        assertEquals(0, grants);
        timeout.run();
        assertEquals(1, cancels);
    }

    @Test public void delayedCodeAfterDismissalCannotGrant() throws Exception {
        flow.code("000000");
        assertTrue(flow.waiting());
        flow.close();
        result.accept(new JSONObject("{ok:true}"));
        assertEquals(0, grants);
        assertFalse(flow.waiting());
    }

    @Test public void currentCodeGrantsOnlyOnce() throws Exception {
        flow.code("000000");
        result.accept(new JSONObject("{ok:true}"));
        result.accept(new JSONObject("{ok:true}"));
        assertEquals(1, grants);
    }

    @Test public void disconnectedPollClosesAndCancels() throws Exception {
        pending();
        result.accept(null);
        latePhone();
    }

    @Test public void nextPollOnlyAfterPendingAndApprovalOnce() throws Exception {
        pending();
        assertNull(poll);
        result.accept(new JSONObject("{state:'pending'}"));
        now += 2000;
        poll.run();
        result.accept(new JSONObject("{state:'approved'}"));
        result.accept(new JSONObject("{state:'approved'}"));
        assertEquals(1, grants);
        assertEquals(0, cancels);
    }
}
