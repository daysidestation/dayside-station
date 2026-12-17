package dev.daysidestation.dayside.cap.onetap;

/**
 * Where the games show on this device and how they are grouped, from the device file
 * (settings games.placement and games.groups), handed to the home in the games list. Pure.
 *
 * <p>games.placement: {@code tab} (the default: a Games tab of its own), {@code library} (a
 * Games section in the Play tab's library, no tab) or {@code both}.
 *
 * <p>games.groups: the headings games are grouped under, each a name and its systems, in
 * order: {@code "Handheld=gb,gbc,gba; Console=nes,snes,genesis"}. A system no group names keeps
 * a group of its own after them; empty (the default) groups by system.
 */
final class GamesPresentation {
    static final String PLACEMENT = "games.placement";
    static final String GROUPS = "games.groups";
    static final String TAB = "tab", LIBRARY = "library", BOTH = "both";

    private GamesPresentation() {}

    /** A settings validator for games.placement. */
    static String placementProblem(Object value) {
        return TAB.equals(value) || LIBRARY.equals(value) || BOTH.equals(value) ? null : "must be tab, library or both";
    }

    /** A settings validator for games.groups: "Name=sys,sys; Name=sys", each group a name and at least one system. */
    static String groupsProblem(Object value) {
        if (!(value instanceof String)) return "must be text";
        String spec = ((String) value).trim();
        if (spec.isEmpty()) return null;
        java.util.Set<String> seen = new java.util.HashSet<>();
        for (String part : spec.split(";")) {
            String group = part.trim();
            if (group.isEmpty()) continue;
            int eq = group.indexOf('=');
            if (eq <= 0) return "each group is Name=system,system (\"" + group + "\" has no name)";
            boolean any = false;
            for (String system : group.substring(eq + 1).split(",")) {
                String s = system.trim();
                if (s.isEmpty()) continue;
                if (!seen.add(s)) return "system " + s + " is in two groups";
                any = true;
            }
            if (!any) return "group " + group.substring(0, eq).trim() + " names no system";
        }
        return null;
    }
}
