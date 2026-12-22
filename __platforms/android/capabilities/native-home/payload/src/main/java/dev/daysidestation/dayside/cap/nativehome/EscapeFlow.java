package dev.daysidestation.dayside.cap.nativehome;

import org.json.JSONArray;
import org.json.JSONObject;
import java.util.function.BooleanSupplier;
import java.util.function.Consumer;

/** Main-thread state for a single sheet. A delayed ask still needs its server request cancelled. */
final class EscapeFlow {
    interface Host {
        long elapsed();
        long wall();
        boolean foreground();
        void later(long delay, Runnable action);
        void send(String op, String field, String value, BooleanSupplier maySend, Consumer<JSONObject> done);
        void status(String text);
        void choice(String name, Runnable pick);
        void granted();
    }

    private final EscapePrompt prompt = new EscapePrompt();
    private final Host host;
    private String request;
    private boolean closed, started;

    EscapeFlow(Host host) { this.host = host; }

    boolean waiting() { return started && !closed; }

    boolean closed() { return closed; }

    void close() {
        closed = true;
        prompt.cancel();
        if (request != null) cancelRemote(request);
        request = null;
    }

    private void cancelRemote(String id) {
        host.send("cancel", "requestId", id, () -> true, ignored -> {});
    }

    private long start() {
        started = true;
        long id = prompt.start(host.elapsed());
        timeout(id, EscapePrompt.LIMIT);
        return id;
    }

    private void timeout(long id, long delay) {
        host.later(delay, () -> {
            if (prompt.matches(id)) fail("Request expired");
        });
    }

    private BooleanSupplier maySend(long id) {
        return () -> prompt.current(id, host.elapsed());
    }

    private boolean active(long id) {
        if (closed || !prompt.current(id, host.elapsed())) return false;
        if (host.foreground()) return true;
        close();
        return false;
    }

    private void fail(String message) {
        close();
        host.status(message);
    }

    void code(String code) {
        if (closed) return;
        long id = start();
        host.status("Checking code…");
        host.send("code", "code", code, maySend(id), reply -> {
            if (!active(id)) return;
            if (reply == null) fail("Offline or unavailable");
            else if (EscapeClient.approved("code", reply)) grant(id);
            else {
                long ms = reply.optLong("lockedOutForMs", reply.optLong("lockedOutUntil", 0) - host.wall());
                fail(ms > 0 ? "Try again in " + ((ms + 999) / 1000) + " s" : "That code did not work");
            }
        });
    }

    void parents() {
        if (closed) return;
        long id = start();
        host.status("Checking available phones…");
        host.send("parents", null, null, maySend(id), reply -> {
            if (!active(id)) return;
            JSONArray parents = reply == null ? null : reply.optJSONArray("parents");
            if (parents == null) { fail("Offline or unavailable"); return; }
            host.status("Choose a parent");
            int choices = 0;
            for (int i = 0; i < parents.length(); i++) {
                JSONObject parent = parents.optJSONObject(i);
                String who = string(parent, "id"), name = string(parent, "name");
                if (who.isEmpty() || name.isEmpty()) continue;
                choices++;
                host.choice(name, () -> { if (active(id)) ask(who); });
            }
            if (choices == 0) fail("No parent phones available");
        });
    }

    private static String string(JSONObject json, String field) {
        Object value = json == null ? null : json.opt(field);
        return value instanceof String ? (String) value : "";
    }

    private void ask(String who) {
        long id = start();
        host.status("Waiting for approval…");
        host.send("ask", "approverId", who, maySend(id), reply -> {
            String pending = string(reply, "requestId");
            if (!active(id)) {
                if (!pending.isEmpty()) cancelRemote(pending);
                return;
            }
            if (pending.isEmpty()) { fail("Phone unavailable. Try again later."); return; }
            request = pending;
            Object expiry = reply.opt("expiresAt");
            long left = expiry instanceof Number ? ((Number) expiry).longValue() - host.wall() : 0;
            if (left <= 0) { fail("Request expired"); return; }
            if (left < EscapePrompt.LIMIT) {
                prompt.shorten(host.elapsed() + left);
                timeout(id, left);
            }
            poll(id);
        });
    }

    private void poll(long id) {
        host.later(2000, () -> {
            if (!active(id)) return;
            host.send("take", "requestId", request, maySend(id), reply -> {
                if (!active(id)) return;
                if (reply == null) fail("Offline or unavailable");
                else if (EscapeClient.approved("take", reply)) grant(id);
                else if ("pending".equals(reply.opt("state"))) poll(id);
                else fail("Request declined or closed");
            });
        });
    }

    private void grant(long id) {
        if (!prompt.consume(id, host.elapsed(), true)) return;
        request = null;
        closed = true;
        host.granted();
    }
}
