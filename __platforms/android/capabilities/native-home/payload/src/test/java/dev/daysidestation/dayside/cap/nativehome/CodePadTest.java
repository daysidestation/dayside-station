package dev.daysidestation.dayside.cap.nativehome;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertNull;

import org.junit.Test;

public class CodePadTest {
    @Test public void sixDigitsMakeTheCodeOnceAndDeleteTakesOneBack() {
        CodePad p = new CodePad(6);
        for (String k : new String[] { "1", "2", "3", "4", "5" }) assertNull(p.press(k));
        assertNull(p.press(CodePad.DELETE));
        assertEquals(4, p.length());
        assertNull(p.press("9"));
        assertEquals("123490", p.press("0"));
        assertEquals("the pad forgets the code", 0, p.length());
        assertNull(p.press(""));
        assertNull(p.press("x"));
        assertEquals(0, p.length());
    }

    @Test public void clearEmptiesWhatWasTyped() {
        CodePad p = new CodePad(6);
        for (String k : new String[] { "1", "2", "3" }) assertNull(p.press(k));
        assertNull(p.press(CodePad.CLEAR));
        assertEquals(0, p.length());
        for (String k : new String[] { "4", "5", "6", "7", "8" }) assertNull(p.press(k));
        assertEquals("456789", p.press("9"));
    }
}
