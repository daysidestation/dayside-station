package dev.daysidestation.dayside.cap.nativehome;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import org.json.JSONArray;
import org.json.JSONObject;
import org.junit.Test;

public class AllowanceTest {
    private static final long NOW = 1_800_000_000_000L;

    private static JSONObject item(String cap, String kid, String decision, Long start, Long end, String label) throws Exception {
        JSONObject period = new JSONObject().put("kind", "local_day").put("id", "d");
        if (start != null) period.put("startsAt", start);
        if (end != null) period.put("endsAt", end);
        JSONObject it = new JSONObject().put("capabilityId", cap).put("subject", new JSONObject().put("kind", "learner").put("id", kid))
                .put("period", period).put("decision", decision);
        if (label != null) it.put("reasons", new JSONArray().put(new JSONObject().put("code", "CLAIM_FALSE").put("label", label)));
        return it;
    }

    @Test public void onlyTheCurrentPeriodCountsAndPastDenialsAreIgnored() throws Exception {
        JSONObject answer = new JSONObject().put("items", new JSONArray()
                .put(item("tablet.music", "kid-a", "denied", NOW - 2 * 86_400_000L, NOW - 86_400_000L, "stale"))
                .put(item("tablet.music", "kid-a", "granted", NOW - 1000, NOW + 1000, null)));
        assertTrue(Allowance.read(answer, "tablet.music", "kid-a", NOW).granted());
    }

    @Test public void aDenialCarriesThePolicysReasonAndAnOpenEndedGrantCounts() throws Exception {
        JSONObject denied = new JSONObject().put("items", new JSONArray()
                .put(item("tablet.games.play", "kid-a", "denied", 0L, null, "Ask Mom or Dad to play.")));
        Allowance a = Allowance.read(denied, "tablet.games.play", "kid-a", NOW);
        assertEquals(Allowance.DENIED, a.decision);
        assertEquals("Ask Mom or Dad to play.", a.reason);
        JSONObject granted = new JSONObject().put("items", new JSONArray().put(item("tablet.games.play", "kid-a", "granted", 0L, null, null)));
        assertTrue(Allowance.read(granted, "tablet.games.play", "kid-a", NOW).granted());
    }

    @Test public void anotherChildAnUndeclaredCapabilityOrNoAnswerIsUnknownAndNotAllowed() throws Exception {
        JSONObject answer = new JSONObject().put("items", new JSONArray().put(item("tablet.music", "kid-b", "granted", null, null, null)));
        assertEquals(Allowance.UNKNOWN, Allowance.read(answer, "tablet.music", "kid-a", NOW).decision);
        assertFalse(Allowance.read(null, "tablet.music", "kid-a", NOW).granted());
        assertEquals("/api/v1/entitlements?capabilityId=tablet.games.play&subjectKind=learner&subjectId=kid-a&periodKind=interval&periodId=approvals-current",
                Allowance.path("tablet.games.play", "kid-a"));
    }
}
