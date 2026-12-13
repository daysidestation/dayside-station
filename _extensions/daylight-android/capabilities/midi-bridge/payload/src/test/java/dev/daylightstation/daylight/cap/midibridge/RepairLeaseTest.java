package dev.daylightstation.daylight.cap.midibridge;

import static org.junit.Assert.*;

import org.json.JSONObject;
import org.junit.Test;

import java.util.ArrayList;
import java.util.List;

public class RepairLeaseTest {
    private long now = 1_000_000L;
    private final List<JSONObject> events = new ArrayList<>();
    private final RepairLease lease = new RepairLease(() -> now, (msg, level, d) -> {
        assertEquals(RepairLease.EVENT, msg);
        events.add(d);
    });

    private String lastAction() throws Exception { return events.get(events.size() - 1).getString("action"); }

    @Test public void aFreeLeaseIsTaken() throws Exception {
        RepairLease.Taken t = lease.take("backend-link", 5_000, "linkCycle");
        assertTrue(t.ok);
        assertNull(t.preempted);
        assertEquals("backend-link", t.lease.owner);
        assertEquals("linkCycle", t.lease.rung);
        assertEquals(now, t.lease.startedAt);
        assertEquals(now + 5_000, t.lease.expiresAt);
        assertEquals("taken", lastAction());
        assertEquals("backend-link", events.get(0).getString("by"));
    }

    @Test public void theSameOwnerExtendsAndKeepsItsStart() throws Exception {
        RepairLease.Taken first = lease.take("backend-link", 5_000, "linkCycle");
        now += 3_000;
        RepairLease.Taken again = lease.take("backend-link", 5_000, null);
        assertTrue(again.ok);
        assertEquals(first.lease.startedAt, again.lease.startedAt);
        assertEquals(now + 5_000, again.lease.expiresAt);
        assertEquals("the rung is kept when the extension names none", "linkCycle", again.lease.rung);
        assertEquals("extended", lastAction());
    }

    @Test public void anotherOwnerIsRefusedWithTheHolder() throws Exception {
        lease.take("backend-link", 5_000, "linkCycle");
        RepairLease.Taken t = lease.take("backend-speaker", 5_000, "reconnect");
        assertFalse(t.ok);
        assertEquals("backend-link", t.lease.owner);
        assertEquals("refused", lastAction());
        assertEquals("the holder is the owner of the event", "backend-link", events.get(events.size() - 1).getString("owner"));
        assertEquals("backend-speaker", events.get(events.size() - 1).getString("by"));
        assertEquals("the automatic doctor is refused too", false, lease.take("doctor-auto", 5_000, null).ok);
    }

    @Test public void aPersonPreEmptsAnyOtherOwner() throws Exception {
        lease.take("doctor-auto", 60_000, "L1");
        RepairLease.Taken t = lease.take("doctor-person", 60_000, "check");
        assertTrue(t.ok);
        assertEquals("doctor-auto", t.preempted);
        assertEquals("doctor-person", t.lease.owner);
        assertEquals("preempted", lastAction());
        assertEquals("doctor-auto", events.get(events.size() - 1).getString("owner"));
        assertEquals("doctor-person", events.get(events.size() - 1).getString("by"));
        assertFalse("the pre-empted owner no longer holds it", lease.heldBy("doctor-auto"));
        assertFalse("and cannot take it back", lease.take("doctor-auto", 60_000, null).ok);
    }

    @Test public void anExpiredLeaseIsFreeAndSaysSo() throws Exception {
        lease.take("backend-link", 2_000, "linkCycle");
        now += 2_000;
        assertNull(lease.current());
        assertEquals("expired", lastAction());
        assertTrue(lease.take("backend-speaker", 2_000, null).ok);
    }

    @Test public void onlyTheHolderReleases() throws Exception {
        lease.take("backend-link", 5_000, null);
        assertFalse(lease.release("backend-speaker"));
        assertNotNull(lease.current());
        assertTrue(lease.release("backend-link"));
        assertEquals("released", lastAction());
        assertNull(lease.current());
        assertFalse("releasing a free lease says false", lease.release("backend-link"));
    }

    @Test public void ttlIsHeldBetweenOneSecondAndTenMinutes() {
        assertEquals(1_000, lease.take("backend-link", 5, null).lease.expiresAt - now);
        lease.release("backend-link");
        assertEquals(600_000, lease.take("backend-link", 99_999_999L, null).lease.expiresAt - now);
    }

    @Test(expected = IllegalArgumentException.class)
    public void anUnknownOwnerIsRefused() { lease.take("somebody", 5_000, null); }

    @Test public void withNoLeaseEveryRouteRuns() {
        assertNull(lease.refusal(null, false, "/connect"));
        assertNull(lease.refusal("backend-link", false, "/connect"));
        assertTrue(events.isEmpty());
    }

    @Test public void aGuardedRouteRefusesACallerWhoDoesNotHoldTheLease() throws Exception {
        lease.take("doctor-person", 60_000, "L3");
        JSONObject busy = lease.refusal(null, false, "/forget");
        assertFalse(busy.getBoolean("ok"));
        assertEquals("busy", busy.getString("code"));
        assertEquals("doctor-person", busy.getJSONObject("lease").getString("owner"));
        assertEquals("L3", busy.getJSONObject("lease").getString("rung"));
        assertNotNull(lease.refusal("backend-link", false, "/forget"));
        assertEquals("refused", lastAction());
    }

    @Test public void theHolderPassesWithItsOwnLease() {
        lease.take("backend-link", 60_000, null);
        assertNull(lease.refusal("backend-link", false, "/connect"));
    }

    @Test public void forceOverridesAndIsLogged() throws Exception {
        lease.take("doctor-person", 60_000, "L3");
        assertNull(lease.refusal(null, true, "/connect"));
        JSONObject e = events.get(events.size() - 1);
        assertEquals("forced", e.getString("action"));
        assertEquals("doctor-person", e.getString("owner"));
        assertEquals("/connect", e.getString("route"));
        assertNotNull("force does not take the lease", lease.current());
        assertEquals("doctor-person", lease.current().owner);
    }

    @Test public void jsonCarriesTheContractFields() throws Exception {
        assertSame(JSONObject.NULL, lease.json());
        lease.take("backend-speaker", 4_000, "reconnect");
        JSONObject j = (JSONObject) lease.json();
        assertEquals("backend-speaker", j.getString("owner"));
        assertEquals("reconnect", j.getString("rung"));
        assertEquals(now, j.getLong("startedAt"));
        assertEquals(now + 4_000, j.getLong("expiresAt"));
    }
}
