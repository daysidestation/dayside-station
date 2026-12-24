package dev.daysidestation.dayside.shell;

import org.junit.Test;
import java.time.Clock;
import java.time.Duration;
import java.util.HashMap;
import java.util.Map;
import java.util.concurrent.atomic.AtomicBoolean;
import static org.junit.Assert.*;

public class ControlTrustTest {
    static final String A = "0123456789abcdef0123456789abcdef";
    static final String B = A + "2";
    static final String C = A + "3";
    static final String D = A + "4";
    static final String LOCAL = "127.0.0.1";
    static class Storage implements ControlTrust.Store {
        String data = "";
        boolean writable = true;
        public String read() { return data; }
        public boolean write(String value) { if (writable) data = value; return writable; }
    }

    @Test public void onlyLocalProofCanCarryRotationAcrossRecoveryExpiry() {
        for (boolean local : new boolean[]{false, true}) {
            Storage store = new Storage();
            long expiry = 1_000_000L;
            store.data = ControlTrust.digest(A) + ":" + ControlTrust.digest(B) + ":" + expiry;
            java.util.concurrent.atomic.AtomicLong now = new java.util.concurrent.atomic.AtomicLong(expiry - 1);
            Clock clock = new Clock() {
                public java.time.ZoneId getZone() { return java.time.ZoneOffset.UTC; }
                public Clock withZone(java.time.ZoneId zone) { throw new UnsupportedOperationException(); }
                public java.time.Instant instant() { return java.time.Instant.ofEpochMilli(now.get()); }
            };
            ControlTrust trust = new ControlTrust(clock, store);
            ShellServer server = new ShellServer(null, LOCAL, 0, trust);
            Map<String, String> headers = new HashMap<>();
            headers.put("x-dayside-token", B);
            headers.put("x-dayside-control-hash", ControlTrust.digest(C));
            headers.put("x-dayside-recovery-hash", ControlTrust.digest(D));
            if (local) assertTrue(trust.stageLocal(ControlTrust.digest(C), ControlTrust.digest(D)));
            else assertEquals(200, server.changeTrust("POST", "/trust/stage", LOCAL, headers).status);

            now.set(expiry);
            assertFalse(trust.accepts(B, true));
            headers.put("x-dayside-token", D);
            headers.put("x-dayside-control", C);
            if (local) now.addAndGet(Duration.ofMinutes(5).toMillis() - 2);
            assertEquals(local ? 200 : 403, server.changeTrust("POST", "/trust/commit", LOCAL, headers).status);
            assertEquals(local, new ControlTrust(clock, store).accepts(C, false));
        }
    }

    @Test public void stagedRotationIsAtomicAndDisconnectsExistingClients() {
        Storage store = new Storage();
        Clock clock = Clock.systemUTC();
        ControlTrust trust = new ControlTrust(clock, store);
        ShellServer server = new ShellServer(null, LOCAL, 0, trust);
        Map<String, String> headers = new HashMap<>();
        headers.put("x-dayside-token", B);
        headers.put("x-dayside-control", A);
        assertFalse(trust.accepts(A, false));
        assertFalse(trust.stageLocal(ControlTrust.digest(A), ControlTrust.digest(A)));
        assertTrue(trust.stageLocal(ControlTrust.digest(A), ControlTrust.digest(B)));
        assertEquals(403, server.changeTrust("POST", "/trust/commit", "192.0.2.1", headers).status);
        assertEquals(200, server.changeTrust("POST", "/trust/commit", LOCAL, headers).status);
        assertFalse(store.data.contains(A));
        assertTrue(trust.accepts(A, false));
        assertFalse(trust.accepts(B, false));
        assertEquals(401, server.handle("GET", "/", A, null, null).status);
        assertTrue(trust.accepts(B, true));
        assertFalse(trust.commit(A, B));
        AtomicBoolean disconnected = new AtomicBoolean();
        trust.watch(A, () -> disconnected.set(true));
        headers.put("x-dayside-control-hash", ControlTrust.digest(C));
        headers.put("x-dayside-recovery-hash", ControlTrust.digest(D));
        headers.put("x-dayside-token", A);
        assertEquals(401, server.changeTrust("POST", "/trust/stage", LOCAL, headers).status);
        headers.put("x-dayside-token", B);
        assertEquals(200, server.changeTrust("POST", "/trust/stage", LOCAL, headers).status);
        assertFalse(trust.commit(C, B));
        store.writable = false;
        assertFalse(trust.commit(C, D));
        assertTrue(trust.accepts(A, false));
        assertFalse(trust.accepts(C, false));
        assertFalse(disconnected.get());
        store.writable = true;
        assertTrue(trust.commit(C, D));
        assertTrue(disconnected.get());
        assertFalse(trust.accepts(A, false));
        assertFalse(trust.accepts(B, true));
        assertTrue(new ControlTrust(clock, store).accepts(C, false));
        assertFalse(new ControlTrust(Clock.offset(clock, Duration.ofDays(31)), store).accepts(D, true));
        assertEquals(401, server.changeTrust("POST", "/trust/revoke", LOCAL, headers).status);
        headers.put("x-dayside-token", D);
        assertEquals(200, server.changeTrust("POST", "/trust/revoke", LOCAL, headers).status);
        assertFalse(new ControlTrust(clock, store).accepts(D, true));
        assertFalse(trust.accepts(C, false));
    }

    @Test public void aRenewalWorksFromTheNetworkButPairingAndRevokingDoNot() {
        Storage store = new Storage();
        Clock clock = Clock.systemUTC();
        store.data = ControlTrust.digest(A) + ":" + ControlTrust.digest(B) + ":" + (clock.millis() + 60_000);
        ControlTrust trust = new ControlTrust(clock, store);
        ShellServer server = new ShellServer(null, LOCAL, 0, trust);
        String lan = "192.0.2.1";
        Map<String, String> headers = new HashMap<>();
        headers.put("x-dayside-control-hash", ControlTrust.digest(C));
        headers.put("x-dayside-recovery-hash", ControlTrust.digest(D));
        headers.put("x-dayside-control", C);
        for (String wrong : new String[]{null, A, D}) {
            headers.put("x-dayside-token", wrong);
            assertEquals(401, server.changeTrust("POST", "/trust/stage", lan, headers).status);
        }
        headers.put("x-dayside-token", B);
        assertEquals(403, server.changeTrust("GET", "/trust/stage", lan, headers).status);
        assertEquals(403, server.changeTrust("POST", "/trust/revoke", lan, headers).status);
        assertEquals(200, server.changeTrust("POST", "/trust/stage", lan, headers).status);
        assertEquals("the old recovery token cannot finish it", 403, server.changeTrust("POST", "/trust/commit", lan, headers).status);
        headers.put("x-dayside-token", D);
        assertEquals(200, server.changeTrust("POST", "/trust/commit", lan, headers).status);
        assertTrue(trust.accepts(C, false));

        // Staged over ADB, as in a first pairing: not from the network.
        assertTrue(trust.stageLocal(ControlTrust.digest(A), ControlTrust.digest(B)));
        headers.put("x-dayside-control", A);
        headers.put("x-dayside-token", B);
        assertEquals(403, server.changeTrust("POST", "/trust/commit", lan, headers).status);
        assertEquals(200, server.changeTrust("POST", "/trust/commit", LOCAL, headers).status);
    }
}
