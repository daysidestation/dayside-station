package dev.daysidestation.dayside.shell;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.time.Clock;
import java.util.HashSet;
import java.util.Set;
import java.util.concurrent.TimeUnit;

/** One shell-owned authority, including while a payload is loading or being rolled back. */
final class ControlTrust {
    interface Store {
        String read();
        boolean write(String record);
    }

    private final Clock clock;
    private final Store store;
    private final Set<Runnable> clients = new HashSet<>();
    private String control, recovery;
    private long expires;
    private String nextControl, nextRecovery;
    private long deadline;
    private boolean stagedLocally;

    ControlTrust(Clock clock, Store store) {
        this.clock = clock;
        this.store = store;
        String[] record = store.read().split(":");
        if (record.length == 3 && valid(record[0], record[1])) {
            try {
                expires = Long.parseLong(record[2]);
                control = record[0];
                recovery = record[1];
            } catch (NumberFormatException ignored) { /* unpaired */ }
        }
    }

    private static boolean valid(String a, String b) {
        return a != null && b != null && !a.equals(b)
                && a.matches("[a-f0-9]{64}") && b.matches("[a-f0-9]{64}");
    }

    static String digest(String token) {
        if (token == null || !token.matches("[A-Za-z0-9_-]{32,128}")) return null;
        try {
            byte[] hash = MessageDigest.getInstance("SHA-256").digest(token.getBytes(StandardCharsets.US_ASCII));
            StringBuilder hex = new StringBuilder();
            for (byte b : hash) hex.append(Integer.toHexString(256 + (b & 255)), 1, 3);
            return hex.toString();
        } catch (NoSuchAlgorithmException impossible) { throw new AssertionError(impossible); }
    }

    synchronized boolean accepts(String token, boolean privileged) {
        return clock.millis() < expires && TokenCheck.accepts(privileged ? recovery : control, digest(token));
    }

    synchronized boolean stageLocal(String a, String b) {
        boolean ok = stage(a, b, Long.MAX_VALUE);
        if (ok) stagedLocally = true;
        return ok;
    }

    synchronized boolean stageRecovery(String a, String b) {
        boolean ok = stage(a, b, expires);
        if (ok) stagedLocally = false;
        return ok;
    }

    private boolean stage(String a, String b, long authorityExpiry) {
        long now = clock.millis();
        if (now >= authorityExpiry) return false;
        if (!valid(a, b) || a.equals(control) || a.equals(recovery) || b.equals(control) || b.equals(recovery))
            return false;
        nextControl = a;
        nextRecovery = b;
        deadline = Math.min(authorityExpiry, now + TimeUnit.MINUTES.toMillis(5));
        return true;
    }

    /** A pair staged over local ADB is finished through the tunnel too, never from the network. */
    synchronized boolean pendingIsLocal() { return stagedLocally && nextControl != null; }

    synchronized boolean commit(String normal, String privileged) {
        if (clock.millis() >= deadline || !TokenCheck.accepts(nextControl, digest(normal))
                || !TokenCheck.accepts(nextRecovery, digest(privileged))) return false;
        long until = clock.millis() + TimeUnit.DAYS.toMillis(30);
        if (!store.write(nextControl + ":" + nextRecovery + ":" + until)) return false;
        control = nextControl;
        recovery = nextRecovery;
        expires = until;
        invalidate();
        return true;
    }

    synchronized boolean revoke() {
        if (!store.write("")) return false;
        control = recovery = null;
        expires = 0;
        invalidate();
        return true;
    }

    synchronized void watch(String token, Runnable abort) {
        if (accepts(token, false)) clients.add(abort);
        else abort.run();
    }

    synchronized void forget(Runnable abort) { clients.remove(abort); }

    private void invalidate() {
        nextControl = nextRecovery = null;
        deadline = 0;
        Runnable[] retiring = clients.toArray(new Runnable[0]);
        clients.clear();
        for (Runnable abort : retiring) abort.run();
    }
}
