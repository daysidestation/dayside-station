package dev.daysidestation.dayside.cap.mediaservice.shell;

import java.util.LinkedHashSet;
import java.util.Map;
import java.util.Set;
import java.util.TreeMap;

/**
 * A page's episode rows whose still was not a still (phone 390), for one browse.row-art line per kind:
 * "portrait" (a poster served in a still's place, fitted whole) and "missing" (none, the page's cover
 * fitted instead). Each row counts once however often the page redraws it. Pure.
 */
final class RowArt {
    private final Map<String, Set<String>> rows = new TreeMap<>();

    void add(String kind, String row) { rows.computeIfAbsent(kind, k -> new LinkedHashSet<>()).add(row == null ? "" : row); }

    /** {kind: rows}, by kind. */
    Map<String, Integer> counts() {
        Map<String, Integer> out = new TreeMap<>();
        for (Map.Entry<String, Set<String>> e : rows.entrySet()) out.put(e.getKey(), e.getValue().size());
        return out;
    }
}
