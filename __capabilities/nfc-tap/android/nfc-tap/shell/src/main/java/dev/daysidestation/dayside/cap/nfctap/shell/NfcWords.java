package dev.daysidestation.dayside.cap.nfctap.shell;

import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneId;
import java.time.format.DateTimeFormatter;
import java.util.Locale;

/** The tag screens' words for what home stores as ids: a reader, what a reader does, a day. */
final class NfcWords {
    private NfcWords() { }

    /** "livingroom" is "Living room", "study-omr" (the paper scanner in the study) is "Study". */
    static String place(String reader) {
        String words = reader.replace('_', ' ').replace('-', ' ').trim();
        if (words.endsWith(" omr")) words = words.substring(0, words.length() - 4);
        return sentence(words.replaceAll("(?i)\\b([a-z]{3,})room\\b", "$1 room"));
    }

    /** What a reader does with a person's tag. */
    static String readerAction(String action) {
        switch (action) {
            case "print-agenda": return "Prints the agenda";
            case "reading-session": return "Starts a reading session";
            default: return sentence(action.replace('_', ' ').replace('-', ' ').trim());
        }
    }

    /** "Today", "Yesterday", "Mon, Dec 21"; the year only when it is another one. */
    static String day(long atMs, long nowMs, ZoneId zone, Locale locale) {
        LocalDate day = Instant.ofEpochMilli(atMs).atZone(zone).toLocalDate();
        LocalDate today = Instant.ofEpochMilli(nowMs).atZone(zone).toLocalDate();
        if (day.equals(today)) return "Today";
        if (day.equals(today.minusDays(1))) return "Yesterday";
        return day.format(DateTimeFormatter.ofPattern(day.getYear() == today.getYear() ? "EEE, MMM d" : "MMM d, yyyy", locale));
    }

    private static String sentence(String words) {
        return words.isEmpty() ? "" : Character.toUpperCase(words.charAt(0)) + words.substring(1);
    }
}
