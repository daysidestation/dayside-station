package dev.daysidestation.dayside.cap.mediaservice;

import java.util.Locale;
import org.json.JSONArray;
import org.json.JSONObject;

/** How far along an activity is, in the words every viewer uses ("Pages 4\u20135 of 52", "1:42 of 4:10", "0:32 left"). */
final class ActivityProgress {
    private ActivityProgress() { }

    /** An activity's one progress: the preferred entry, else the first (progressOf in the shared contract). */
    static JSONObject of(JSONObject row) {
        JSONArray all = row.optJSONArray("progress");
        for (int i = 0; all != null && i < all.length(); i++) {
            JSONObject one = all.optJSONObject(i);
            if (one != null && one.optBoolean("preferred")) return one;
        }
        return all == null ? null : all.optJSONObject(0);
    }

    /** "" for a kind with no measure (indeterminate, continuous). */
    static String words(JSONObject p) {
        if (p == null || !(p.opt("current") instanceof Number)) return "";
        String unit = p.optString("unit");
        double current = p.optDouble("current");
        if ("seconds".equals(unit)) {
            if ("down".equals(p.optString("direction"))) return clock(current) + " left";
            return clock(current) + (p.has("total") ? " of " + clock(p.optDouble("total")) : "");
        }
        long from = (long) current, to = p.optLong("to", from);
        String range = place(p);
        String of = p.has("total") ? " of " + p.optLong("total") : "";
        if ("tasks".equals(unit) || "rings".equals(unit)) {
            boolean one = p.optLong("total", to) == 1;
            return range + of + " " + (one ? unit.substring(0, unit.length() - 1) : unit);
        }
        String noun = "pages".equals(unit) ? "page" : "rounds".equals(unit) ? "round" : p.optString("noun");
        if (noun.isEmpty()) return range + of;
        return noun.substring(0, 1).toUpperCase(Locale.ROOT) + noun.substring(1) + (to > from ? "s " : " ") + range + of;
    }

    /** Only where it is, for a small space: "4\u20135", "0:32". */
    static String place(JSONObject p) {
        if ("seconds".equals(p.optString("unit"))) return clock(p.optDouble("current"));
        long from = (long) p.optDouble("current"), to = p.optLong("to", from);
        return to > from ? from + "\u2013" + to : String.valueOf(from);
    }

    /** "1:42", or "1:02:03" from an hour on. */
    static String clock(double seconds) {
        long s = (long) Math.floor(seconds);
        return s >= 3600 ? String.format(Locale.ROOT, "%d:%02d:%02d", s / 3600, s / 60 % 60, s % 60)
                : String.format(Locale.ROOT, "%d:%02d", s / 60, s % 60);
    }
}
