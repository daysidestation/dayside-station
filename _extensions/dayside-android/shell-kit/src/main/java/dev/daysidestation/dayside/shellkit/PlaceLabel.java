package dev.daysidestation.dayside.shellkit;

import org.json.JSONObject;

import java.util.Locale;

/**
 * Where a device is, said the way a person says it (owner, 2026-12-11): devices.yml carries a
 * {@code preposition} ("in" or "on") beside {@code short_name}, so the office screen is "In office"
 * and the piano tablet "On piano". The one place the phone builds that phrase: the WHERE chip's
 * spoken text ("Playing in office"), a Continue row's line ("… · In office"), and wherever
 * "on &lt;device&gt;" was written before. Pure.
 *
 * <p>Read defensively: a YAML 1.1 parser makes a bare {@code on} the boolean {@code true}, so
 * {@code true} is "on"; missing or anything else is "on" too.
 */
public final class PlaceLabel {
    private PlaceLabel() { }

    public static final String IN = "in", ON = "on";

    /** "in" or "on" from devices.yml's raw value ({@code true}, missing, junk: "on"). */
    public static String preposition(Object raw) {
        if (raw instanceof String && IN.equalsIgnoreCase(((String) raw).trim())) return IN;
        return ON;
    }

    /** The guess at a short name when none is configured: "Office Screen" → "Office", "Den TV" → "Den". */
    public static String guessShort(String name) {
        String n = name == null ? "" : name.trim();
        String s = n.replaceFirst("(?i)\\s+(screen|tv|display)$", "").trim();
        return s.isEmpty() ? n : s;
    }

    /**
     * "In office", "On piano", "In living room": the capitalized preposition and the short name
     * (the configured one, else {@link #guessShort}) lowercased after it. A word in capitals ("TV")
     * is kept: it is an initialism, not a capitalized word. "" when there is no name at all.
     */
    public static String of(String name, String shortName, Object preposition) {
        String s = shortName == null ? "" : shortName.trim();
        if (s.isEmpty()) s = guessShort(name);
        if (s.isEmpty()) return "";
        String p = preposition(preposition);
        return Character.toUpperCase(p.charAt(0)) + p.substring(1) + " " + lowered(s);
    }

    /** "in office", "on piano": for the middle of a sentence ("Playing in office"). */
    public static String inSentence(String name, String shortName, Object preposition) {
        String label = of(name, shortName, preposition);
        return label.isEmpty() ? "" : Character.toLowerCase(label.charAt(0)) + label.substring(1);
    }

    /** A device object as home sends it ({id, name, shortName, preposition}); "" for none. */
    public static String of(JSONObject device) {
        if (device == null) return "";
        return of(device.optString("name", ""), device.optString("shortName", ""), device.opt("preposition"));
    }

    /** Each word lowercased, unless it is all capitals of two letters or more ("TV", "BBC"). */
    static String lowered(String words) {
        StringBuilder out = new StringBuilder();
        for (String w : words.split(" ", -1)) {
            if (out.length() > 0) out.append(' ');
            boolean initialism = w.length() > 1 && w.equals(w.toUpperCase(Locale.ROOT)) && !w.equals(w.toLowerCase(Locale.ROOT));
            out.append(initialism ? w : w.toLowerCase(Locale.ROOT));
        }
        return out.toString();
    }
}
