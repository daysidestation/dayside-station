package dev.daysidestation.dayside.cap.widgets.shell;

import org.json.JSONObject;

import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/**
 * Where the home shows the games and under which headings, from the device file as the games
 * list carries it ("placement", "groups": the payload's GamesPresentation). Pure.
 */
final class GamesLayout {
    private GamesLayout() {}

    /** A Games tab of its own: placement tab or both (and tab when the list has not said yet). */
    static boolean tab(String placement) {
        return placement == null || placement.isEmpty() || "tab".equals(placement) || "both".equals(placement);
    }

    /** A Games section in the Play tab's library: placement library or both. */
    static boolean library(String placement) {
        return "library".equals(placement) || "both".equals(placement);
    }

    /**
     * The games under their headings, in order: the groups the spec names ("Handheld=gb,gbc,gba;
     * Console=nes"), each with its games in the list's order, then each system no group names
     * under its own name (systemLabel). An empty spec groups by system. A group with no game
     * here is left out.
     */
    static LinkedHashMap<String, List<JSONObject>> group(List<JSONObject> games, String spec) {
        Map<String, String> groupOf = new LinkedHashMap<>();
        LinkedHashMap<String, List<JSONObject>> named = new LinkedHashMap<>();
        if (spec != null) {
            for (String part : spec.split(";")) {
                int eq = part.indexOf('=');
                if (eq <= 0) continue;
                String name = part.substring(0, eq).trim();
                if (name.isEmpty()) continue;
                named.put(name, new ArrayList<>());
                for (String system : part.substring(eq + 1).split(",")) {
                    String s = system.trim();
                    if (!s.isEmpty() && !groupOf.containsKey(s)) groupOf.put(s, name);
                }
            }
        }
        LinkedHashMap<String, List<JSONObject>> rest = new LinkedHashMap<>();
        for (JSONObject g : games) {
            String system = g.optString("system");
            String group = groupOf.get(system);
            if (group != null) { named.get(group).add(g); continue; }
            String own = g.optString("systemLabel", system);
            if (!rest.containsKey(own)) rest.put(own, new ArrayList<>());
            rest.get(own).add(g);
        }
        LinkedHashMap<String, List<JSONObject>> out = new LinkedHashMap<>();
        for (Map.Entry<String, List<JSONObject>> e : named.entrySet()) if (!e.getValue().isEmpty()) out.put(e.getKey(), e.getValue());
        for (Map.Entry<String, List<JSONObject>> e : rest.entrySet()) {
            String key = out.containsKey(e.getKey()) ? e.getKey() + " " : e.getKey();
            out.put(key, e.getValue());
        }
        return out;
    }
}
