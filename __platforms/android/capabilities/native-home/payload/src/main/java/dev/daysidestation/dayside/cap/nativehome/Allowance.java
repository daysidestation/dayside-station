package dev.daysidestation.dayside.cap.nativehome;

import org.json.JSONArray;
import org.json.JSONObject;

/**
 * What State Gates says a child may do on this tablet now, read from
 * GET /api/v1/entitlements?capabilityId=&subjectKind=learner&subjectId= (pure). The tablet
 * decides nothing itself: the household policy names the capabilities (tablet.music,
 * tablet.stories, tablet.games.play) and their gates.
 *
 * Past periods stay in the answer as denials, so only the item whose period holds now
 * counts (startsAt <= now < endsAt; no end is open). A capability the policy does not
 * declare, or no answer at all, is {@link #UNKNOWN}: the caller treats it as not allowed and
 * says the household has not set it up.
 */
final class Allowance {
    static final String GRANTED = "granted", DENIED = "denied", UNKNOWN = "unknown";

    static final String MUSIC = "tablet.music", STORIES = "tablet.stories", GAMES_PLAY = "tablet.games.play";
    /** The approvals publisher's fixed period: the games grant is read on it. */
    static final String APPROVALS_PERIOD = "approvals-current";

    final String decision;
    /** The gate's reason for a denial, as the policy words it, or "". */
    final String reason;

    Allowance(String decision, String reason) {
        this.decision = decision;
        this.reason = reason == null ? "" : reason;
    }

    boolean granted() { return GRANTED.equals(decision); }

    /** The query for one capability and child. */
    static String path(String capability, String learner) {
        String q = "/api/v1/entitlements?capabilityId=" + capability + "&subjectKind=learner&subjectId=" + learner;
        return GAMES_PLAY.equals(capability) ? q + "&periodKind=interval&periodId=" + APPROVALS_PERIOD : q;
    }

    /** The decision now for this capability and child, from the answer. */
    static Allowance read(JSONObject answer, String capability, String learner, long nowMs) {
        JSONArray items = answer == null ? null : answer.optJSONArray("items");
        if (items == null) return new Allowance(UNKNOWN, "");
        for (int i = 0; i < items.length(); i++) {
            JSONObject it = items.optJSONObject(i);
            if (it == null || !capability.equals(it.optString("capabilityId"))) continue;
            JSONObject subject = it.optJSONObject("subject");
            if (subject == null || !learner.equals(subject.optString("id"))) continue;
            if (!current(it.optJSONObject("period"), nowMs)) continue;
            String d = it.optString("decision");
            if (GRANTED.equals(d)) return new Allowance(GRANTED, "");
            if (DENIED.equals(d)) return new Allowance(DENIED, reason(it.optJSONArray("reasons")));
        }
        return new Allowance(UNKNOWN, "");
    }

    private static boolean current(JSONObject period, long nowMs) {
        if (period == null) return true;
        Object start = period.opt("startsAt"), end = period.opt("endsAt");
        if (start instanceof Number && ((Number) start).longValue() > nowMs) return false;
        return !(end instanceof Number) || nowMs < ((Number) end).longValue();
    }

    private static String reason(JSONArray reasons) {
        if (reasons == null) return "";
        for (int i = 0; i < reasons.length(); i++) {
            JSONObject r = reasons.optJSONObject(i);
            if (r == null) continue;
            String label = r.optString("label", r.optString("message", ""));
            if (!label.isEmpty()) return label;
        }
        return "";
    }
}
