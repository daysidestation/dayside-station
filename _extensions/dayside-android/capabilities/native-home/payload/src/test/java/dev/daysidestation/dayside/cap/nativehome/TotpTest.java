package dev.daysidestation.dayside.cap.nativehome;

import org.junit.Test;

import java.nio.charset.StandardCharsets;

import static org.junit.Assert.*;

public class TotpTest {
    /** RFC 6238 appendix B, SHA-1: the key "12345678901234567890"; its 8-digit codes end in these 6. */
    private static final byte[] RFC = "12345678901234567890".getBytes(StandardCharsets.US_ASCII);

    @Test public void theRfcVectorsMatch() {
        assertEquals("287082", Totp.code(RFC, Totp.step(59_000L)));
        assertEquals("081804", Totp.code(RFC, Totp.step(1_111_111_109_000L)));
        assertEquals("050471", Totp.code(RFC, Totp.step(1_111_111_111_000L)));
        assertEquals("005924", Totp.code(RFC, Totp.step(1_234_567_890_000L)));
        assertEquals("279037", Totp.code(RFC, Totp.step(2_000_000_000_000L)));
    }

    @Test public void base32ReadsWhatAuthenticatorsShow() {
        // "12345678901234567890" in base32, as an otpauth QR carries it.
        assertArrayEquals(RFC, Totp.base32("GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ"));
        assertArrayEquals(RFC, Totp.base32("gezd gnbv gy3t qojq gezd gnbv gy3t qojq"));
        try { Totp.base32("GEZDGNBV1"); fail(); } catch (IllegalArgumentException expected) { }
        assertNull(Totp.problem(""));
        assertNull(Totp.problem("GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ"));
        assertNotNull(Totp.problem("GEZDGNBV"));
        assertNotNull(Totp.problem("not base32!"));
    }

    @Test public void oneStepEitherSideCountsAndNoMore() {
        long now = 1_234_567_890_000L, step = Totp.step(now);
        assertEquals(step, Totp.match(RFC, Totp.code(RFC, step), now, Long.MIN_VALUE));
        assertEquals(step - 1, Totp.match(RFC, Totp.code(RFC, step - 1), now, Long.MIN_VALUE));
        assertEquals(step + 1, Totp.match(RFC, Totp.code(RFC, step + 1), now, Long.MIN_VALUE));
        assertEquals(-1, Totp.match(RFC, Totp.code(RFC, step - 2), now, Long.MIN_VALUE));
        assertEquals(-1, Totp.match(RFC, "12345", now, Long.MIN_VALUE));
        assertEquals(-1, Totp.match(RFC, "abcdef", now, Long.MIN_VALUE));
    }

    @Test public void aCodeIsGoodOnce() {
        long now = 1_234_567_890_000L, step = Totp.step(now);
        String code = Totp.code(RFC, step);
        assertEquals(-1, Totp.match(RFC, code, now, step));
        assertEquals("a used step also shuts out older ones", -1, Totp.match(RFC, Totp.code(RFC, step - 1), now, step));
    }
}
