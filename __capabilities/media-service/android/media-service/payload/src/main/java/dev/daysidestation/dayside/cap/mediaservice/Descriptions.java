package dev.daysidestation.dayside.cap.mediaservice;

import java.util.ArrayList;
import java.util.List;
import java.util.regex.Pattern;

/**
 * A description as the phone shows it, in rows and in Now playing's info block: a video's words about itself,
 * without the channel's promotion (phone 387: Tropical Beach's row said "Please SUBSCRIBE by clicking here:
 * http://www.youtube.com/subscription…"). Addresses are removed, and so is every sentence that asks the
 * viewer to subscribe, click, follow or support; a line left with only a label or hashtags goes too. Nothing
 * left is "": the row and the block show nothing rather than an empty heading. Pure.
 */
public final class Descriptions {
    private Descriptions() { }

    private static final Pattern URL = Pattern.compile("(?i)\\b(?:https?://|www\\.)\\S+");
    private static final Pattern PROMO = Pattern.compile("(?i)\\b(?:subscrib\\w*|click(?:ing)? (?:here|the link|below)"
            + "|follow (?:us|me)\\b|hit the bell|notification bell|turn on notifications|like and share"
            + "|links? (?:below|in the description)|check out (?:my|our) (?:channel|website|other)|patreon|support (?:us|me|the channel))");
    private static final Pattern SENTENCE = Pattern.compile("(?<=[.!?])\\s+");
    /** A line with no words of its own: "Website:", "#relax #sleep", "-", "►". */
    private static final Pattern EMPTY_LINE = Pattern.compile("^[\\p{Punct}\\p{S}\\s]*(?:\\p{L}[\\p{L} ]{0,20}:)?[\\p{Punct}\\p{S}\\s]*$");
    private static final Pattern HASHTAGS = Pattern.compile("^(?:#\\S+\\s*)+$");

    /** {@code text} without addresses and promotion; "" when nothing is left. */
    public static String clean(String text) {
        if (text == null) return "";
        List<String> kept = new ArrayList<>();
        for (String line : text.split("\\r?\\n")) {
            StringBuilder out = new StringBuilder();
            for (String sentence : SENTENCE.split(line.trim())) {
                if (PROMO.matcher(sentence).find()) continue;
                String s = URL.matcher(sentence).replaceAll("").replaceAll("[ \\t]{2,}", " ").trim();
                if (s.isEmpty()) continue;
                if (out.length() > 0) out.append(' ');
                out.append(s);
            }
            String l = out.toString().trim();
            if (l.isEmpty() || HASHTAGS.matcher(l).matches() || EMPTY_LINE.matcher(l).matches()) continue;
            kept.add(l);
        }
        return String.join("\n", kept).trim();
    }
}
