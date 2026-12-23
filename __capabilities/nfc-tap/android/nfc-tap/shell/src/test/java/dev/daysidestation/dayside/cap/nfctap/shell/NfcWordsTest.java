package dev.daysidestation.dayside.cap.nfctap.shell;

import static org.junit.Assert.assertEquals;

import java.time.ZoneId;
import java.time.ZonedDateTime;
import java.util.Locale;
import org.junit.Test;

public class NfcWordsTest {
    @Test public void readersAndActionsReadAsWords() {
        assertEquals("Living room", NfcWords.place("livingroom"));
        assertEquals("Study", NfcWords.place("study-omr"));
        assertEquals("Phone", NfcWords.place("phone"));
        assertEquals("Mud room", NfcWords.place("mud_room"));
        assertEquals("", NfcWords.place(""));
        assertEquals("Prints the agenda", NfcWords.readerAction("print-agenda"));
        assertEquals("Water plants", NfcWords.readerAction("water-plants"));
    }

    @Test public void daysReadFromNow() {
        ZoneId zone = ZoneId.of("America/Los_Angeles");
        long now = at(2026, 12, 23, 0, zone);
        assertEquals("Today", NfcWords.day(now + 1, now, zone, Locale.US));
        assertEquals("Yesterday", NfcWords.day(now - 1, now, zone, Locale.US));
        assertEquals("Mon, Dec 21", NfcWords.day(at(2026, 12, 21, 9, zone), now, zone, Locale.US));
        assertEquals("Dec 21, 2025", NfcWords.day(at(2025, 12, 21, 9, zone), now, zone, Locale.US));
    }

    private static long at(int y, int m, int d, int h, ZoneId zone) {
        return ZonedDateTime.of(y, m, d, h, 0, 0, 0, zone).toInstant().toEpochMilli();
    }
}
