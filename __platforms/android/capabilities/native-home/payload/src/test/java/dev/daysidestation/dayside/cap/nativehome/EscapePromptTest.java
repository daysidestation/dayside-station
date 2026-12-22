package dev.daysidestation.dayside.cap.nativehome;

import org.junit.Test;
import static org.junit.Assert.*;

public class EscapePromptTest {
    @Test public void staleCallbacksCannotExit() {
        EscapePrompt p = new EscapePrompt();
        long a = p.start(0);
        p.cancel();
        long b = p.start(1);
        assertFalse(p.consume(a,2,true));
        assertFalse(p.consume(b,120001,true));
        long c = p.start(120002);
        assertTrue(p.consume(c,120003,true));
        assertFalse(p.consume(c,120004,true));
    }

    @Test public void methodChangeRejectionAndServerDeadlineAreTerminal() {
        EscapePrompt p = new EscapePrompt();
        long code = p.start(0);
        long phone = p.start(20);
        assertFalse(p.consume(code, 21, true));
        p.shorten(100);
        assertFalse(p.consume(phone, 100, true));
        long next = p.start(110);
        assertFalse(p.consume(next, 120, false));
        assertFalse(p.consume(next, 130, true));
    }
}
