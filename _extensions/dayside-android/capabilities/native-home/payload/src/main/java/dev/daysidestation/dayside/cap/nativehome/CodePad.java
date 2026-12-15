package dev.daysidestation.dayside.cap.nativehome;

/**
 * The parent pad's keys and what they have typed. Pure.
 *
 * It holds the digits only until the code is complete, then hands the code over once and
 * forgets it. It has no telemetry of its own: what a key was is never told to anyone but
 * the gate.
 */
final class CodePad {
    static final String DELETE = "Delete";
    static final String CLEAR = "Clear";
    /** The pad in reading order: Clear under 7, Delete under 9. */
    static final String[] KEYS = { "1", "2", "3", "4", "5", "6", "7", "8", "9", CLEAR, "0", DELETE };

    private final int digits;
    private final StringBuilder typed = new StringBuilder();

    CodePad(int digits) { this.digits = digits; }

    int length() { return typed.length(); }

    /** What has been typed so far (the pad shows it; telemetry never gets it). */
    String typed() { return typed.toString(); }

    /** One key. Returns the whole code when this key completed it (and empties the pad), else null. */
    String press(String key) {
        if (CLEAR.equals(key)) {
            typed.setLength(0);
            return null;
        }
        if (DELETE.equals(key)) {
            if (typed.length() > 0) typed.setLength(typed.length() - 1);
            return null;
        }
        if (key == null || key.length() != 1 || !Character.isDigit(key.charAt(0)) || typed.length() >= digits) return null;
        typed.append(key);
        if (typed.length() < digits) return null;
        String code = typed.toString();
        typed.setLength(0);
        return code;
    }
}
