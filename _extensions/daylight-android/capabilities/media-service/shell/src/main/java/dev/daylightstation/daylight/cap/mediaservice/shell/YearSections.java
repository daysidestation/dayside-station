package dev.daylightstation.daylight.cap.mediaservice.shell;

import org.json.JSONException;
import org.json.JSONObject;

import java.util.ArrayList;
import java.util.HashSet;
import java.util.List;
import java.util.Set;

/**
 * A list in year order is partitioned by year (owner, 2026-12-15: "in decade view, we need year by year
 * partitions"; UX standard §2.10, the index follows the order). The headings are only as fine as the list is
 * dense: years when the titles average {@link #PER_HEADING} a year or more (a decade of films), else decades when
 * those do (a collection over thirty years), else none, so a heading never stands over a single poster. Rows
 * without a year after the dated ones go under "Undated". Pure: the heading rows are kind "section", id "y:...",
 * and are put back fresh on each call.
 */
final class YearSections {
    private YearSections() { }

    /** A list shorter than this has no headings: it reads at a glance. */
    static final int MIN_ROWS = 12;
    /** The titles a heading should average, at the least. */
    static final int PER_HEADING = 3;
    /** The share of titles that must carry a year for the list to read by year. */
    private static final double DATED_SHARE = 0.8;

    /** Whether the rows carry these headings: a list in year order, which no A–Z index fits. */
    static boolean present(List<JSONObject> rows) {
        for (JSONObject r : rows) if (heading(r)) return true;
        return false;
    }

    /** The row with a leading "<year> · " taken off its line. */
    static JSONObject withoutYear(JSONObject r, int year) {
        String line = r.optString("subtitle", "");
        String lead = year + " \u00B7 ";
        if (!line.startsWith(lead) && !line.equals(String.valueOf(year))) return r;
        try {
            return new JSONObject(r.toString()).put("subtitle", line.startsWith(lead) ? line.substring(lead.length()) : "");
        } catch (JSONException unreadable) {
            return r;
        }
    }

    /** Whether a row is one of these headings. */
    static boolean heading(JSONObject r) {
        return r.optString("id").startsWith("y:");
    }

    /** A row's year, or 0. */
    static int yearOf(JSONObject r) {
        try { return Integer.parseInt(r.optString("year", "").trim()); } catch (NumberFormatException none) { return 0; }
    }

    /** {@code rows} with this class's headings taken out and put back where the year order calls for them. */
    static List<JSONObject> apply(List<JSONObject> rows) {
        List<JSONObject> plain = new ArrayList<>(rows.size());
        for (JSONObject r : rows) if (!heading(r)) plain.add(r);
        int step = step(plain);
        if (step == 0) return plain;
        List<JSONObject> out = new ArrayList<>(plain.size() + 16);
        String current = null;
        for (JSONObject r : plain) {
            if (LetterIndex.content(r)) {
                int y = yearOf(r);
                String label = y > 0 ? (step == 1 ? String.valueOf(y) : (y / 10 * 10) + "s") : "Undated";
                if (!label.equals(current)) {
                    current = label;
                    out.add(sectionRow(label));
                }
                // Under its year's heading a row does not say the year again ("1990 · 1 h 58 min" is "1 h 58 min").
                if (step == 1 && y > 0) r = withoutYear(r, y);
            }
            out.add(r);
        }
        return out;
    }

    /** 1 (years), 10 (decades) or 0 (no headings) for these rows. */
    static int step(List<JSONObject> rows) {
        List<Integer> years = new ArrayList<>();
        int content = 0;
        for (JSONObject r : rows) {
            if (!LetterIndex.content(r) || heading(r)) continue;
            content++;
            int y = yearOf(r);
            if (y > 0) years.add(y);
        }
        if (content < MIN_ROWS || years.size() < content * DATED_SHARE || !ordered(years)) return 0;
        Set<Integer> distinctYears = new HashSet<>(), decades = new HashSet<>();
        for (int y : years) { distinctYears.add(y); decades.add(y / 10); }
        if (distinctYears.size() >= 2 && years.size() >= PER_HEADING * distinctYears.size()) return 1;
        if (decades.size() >= 2 && years.size() >= PER_HEADING * decades.size()) return 10;
        return 0;
    }

    /** Whether the years run one way (oldest or newest first), a few out of place allowed. */
    static boolean ordered(List<Integer> years) {
        int up = 0, down = 0;
        for (int i = 1; i < years.size(); i++) {
            int c = Integer.compare(years.get(i), years.get(i - 1));
            if (c > 0) up++; else if (c < 0) down++;
        }
        int allowed = Math.max(1, years.size() / 20);
        return (up > 0 && down <= allowed) || (down > 0 && up <= allowed);
    }

    private static JSONObject sectionRow(String label) {
        try {
            return new JSONObject().put("id", "y:" + label).put("kind", "section").put("title", label);
        } catch (JSONException impossible) {
            throw new IllegalStateException(impossible);
        }
    }
}
