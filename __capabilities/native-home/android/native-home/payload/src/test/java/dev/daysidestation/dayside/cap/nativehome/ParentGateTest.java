package dev.daysidestation.dayside.cap.nativehome;

import org.junit.Test;

import java.nio.charset.StandardCharsets;

import static org.junit.Assert.*;

public class ParentGateTest {
    private static final byte[] KEY = "12345678901234567890".getBytes(StandardCharsets.US_ASCII);
    private static final long NOW = 1_234_567_890_000L;

    private static String right(long now) { return Totp.code(KEY, Totp.step(now)); }
    private static String wrong(long now) {
        String r = right(now);
        return r.equals("000000") ? "000001" : "000000";
    }

    @Test public void aRightCodeOpensOnceAndOnlyOnce() {
        ParentGate g = new ParentGate();
        assertEquals(ParentGate.Result.OPEN, g.attempt(KEY, right(NOW), NOW));
        assertEquals("the same code again", ParentGate.Result.WRONG, g.attempt(KEY, right(NOW), NOW + 1000));
        assertEquals(ParentGate.Result.OPEN, g.attempt(KEY, right(NOW + 30_000), NOW + 30_000));
    }

    @Test public void withoutASecretNothingOpens() {
        ParentGate g = new ParentGate();
        assertEquals(ParentGate.Result.NOT_SET_UP, g.attempt(null, "123456", NOW));
        assertEquals(ParentGate.Result.NOT_SET_UP, g.attempt(new byte[0], "123456", NOW));
        assertEquals(0, g.failures);
    }

    @Test public void wrongCodesLockThePadLongerEachTime() {
        assertEquals(0, ParentGate.lockoutAfter(2));
        assertEquals(30_000, ParentGate.lockoutAfter(3));
        assertEquals(60_000, ParentGate.lockoutAfter(4));
        assertEquals(120_000, ParentGate.lockoutAfter(5));
        assertEquals(ParentGate.MAX_LOCKOUT_MS, ParentGate.lockoutAfter(40));

        ParentGate g = new ParentGate();
        long t = NOW;
        assertEquals(ParentGate.Result.WRONG, g.attempt(KEY, wrong(t), t));
        assertEquals(ParentGate.Result.WRONG, g.attempt(KEY, wrong(t), t));
        assertEquals(0, g.lockedOutUntilMs);
        assertEquals(ParentGate.Result.WRONG, g.attempt(KEY, wrong(t), t));
        assertEquals(t + 30_000, g.lockedOutUntilMs);
        assertEquals("even the right code waits", ParentGate.Result.LOCKED, g.attempt(KEY, right(t + 10_000), t + 10_000));
        t += 31_000;
        assertEquals(ParentGate.Result.WRONG, g.attempt(KEY, wrong(t), t));
        assertEquals(t + 60_000, g.lockedOutUntilMs);
        t += 61_000;
        assertEquals(ParentGate.Result.OPEN, g.attempt(KEY, right(t), t));
        assertEquals(0, g.failures);
    }

    @Test public void aRestartKeepsTheLockoutAndTheUsedCode() {
        ParentGate g = new ParentGate();
        assertEquals(ParentGate.Result.OPEN, g.attempt(KEY, right(NOW), NOW));
        for (int i = 0; i < 3; i++) g.attempt(KEY, wrong(NOW), NOW);
        ParentGate after = ParentGate.fromJson(g.toJson());
        assertEquals(3, after.failures);
        assertEquals(g.lockedOutUntilMs, after.lockedOutUntilMs);
        assertEquals(ParentGate.Result.LOCKED, after.attempt(KEY, right(NOW), NOW + 1000));
        ParentGate later = ParentGate.fromJson(g.toJson());
        assertEquals("a used code stays used", ParentGate.Result.WRONG, later.attempt(KEY, right(NOW), NOW + 31_000));
        assertTrue(ParentGate.fromJson(null).failures == 0);
    }

    @Test public void theRosterKeepsNoNullNamesAndBalancesLikeThePianoPicker() throws Exception {
        org.json.JSONObject u = new org.json.JSONObject("{\"id\":\"kid-a\",\"name\":\"Kid A\",\"group_label\":null}");
        assertEquals("", Roster.text(u, "group_label"));
        assertEquals("Kid A", Roster.text(u, "name"));
        assertEquals(1, Roster.columnsFor(1));
        assertEquals(4, Roster.columnsFor(4));
        assertEquals(3, Roster.columnsFor(5));
        assertEquals(3, Roster.columnsFor(6));
        assertEquals(4, Roster.columnsFor(8));
    }
}
