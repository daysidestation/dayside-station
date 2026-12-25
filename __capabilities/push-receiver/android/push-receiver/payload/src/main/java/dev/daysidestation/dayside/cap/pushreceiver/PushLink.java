package dev.daysidestation.dayside.cap.pushreceiver;

import dev.daysidestation.dayside.core.backend.DeviceLost;

import org.json.JSONObject;

import java.util.function.Consumer;
import java.util.function.DoubleSupplier;
import java.util.function.Supplier;

/**
 * The phone's end of the push link: one socket to the backend's bus, a hello on open
 * and then every helloEverySec seconds (the hello says how often, so home knows when the
 * phone is gone), and the frames home sends. A notification is shown first and
 * acked after; one that showed nothing is not acked, so home's fallback shows it. A
 * closed socket is opened again after a backoff that doubles from 2 s to at most 5 min,
 * with jitter so a house full of devices does not reconnect at once.
 *
 * Every change of state runs on the scheduler's one thread; the transport's callbacks
 * are posted onto it, and a callback from a socket that is no longer the current one is
 * dropped. A log line never holds a frame: a hello carries the inbox token.
 *
 * Device trust: when home knows an active device key for this phone it refuses a hello
 * without a proof and sends push.challenge. The link answers with one hello carrying a
 * proof over the nonce (from the Prover); later hellos on that socket go without one. At
 * most {@link #MAX_PROOFS_PER_SOCKET} challenges are answered per socket, so a key home
 * turns down cannot keep the phone signing.
 */
final class PushLink {
    static final long BACKOFF_BASE_MS = 2_000L;
    static final long BACKOFF_CAP_MS = 5 * 60_000L;
    static final int MAX_PROOFS_PER_SOCKET = 3;

    /** Signs a push:hello for a challenge; null when this phone cannot (no device key). */
    interface Prover {
        JSONObject prove(String deviceId, String challengeId, String nonce);
    }

    interface Transport {
        /** Opens a socket to the URL. The events may arrive on any thread. */
        Connection open(String url, Events events) throws Exception;
    }

    interface Connection {
        /** False when the frame could not be queued (the socket is closing or closed). */
        boolean send(String text);
        void close();
    }

    interface Events {
        void opened();
        void message(String text);
        void closed(String why);
    }

    interface Scheduler {
        /** Runs the task on the link's thread after the delay; the answer cancels it. */
        Runnable schedule(Runnable task, long delayMs);
        void post(Runnable task);
    }

    private final Transport transport;
    private final Scheduler scheduler;
    private final Supplier<String> url;
    private final Supplier<WireFormat.Hello> hello;
    private final PushRenderer renderer;
    private final Consumer<String> log;
    private final DoubleSupplier random;
    private final Prover prover;

    private boolean running;
    private int generation;
    private Connection connection;
    private boolean open;
    private Runnable helloTimer;
    private Runnable retryTimer;
    private volatile int failures;
    private volatile int helloEverySec;
    private volatile boolean connected;
    private volatile int shown;
    private int proofsThisSocket;
    private volatile int proofsSent;
    private volatile Runnable opened = () -> { };

    PushLink(Transport transport, Scheduler scheduler, Supplier<String> url, Supplier<WireFormat.Hello> hello,
             PushRenderer renderer, Consumer<String> log, DoubleSupplier random) {
        this(transport, scheduler, url, hello, renderer, log, random, null);
    }

    PushLink(Transport transport, Scheduler scheduler, Supplier<String> url, Supplier<WireFormat.Hello> hello,
             PushRenderer renderer, Consumer<String> log, DoubleSupplier random, Prover prover) {
        this.transport = transport;
        this.scheduler = scheduler;
        this.url = url;
        this.hello = hello;
        this.renderer = renderer;
        this.log = log;
        this.random = random;
        this.prover = prover;
    }

    /** Runs on the link's thread each time a socket opens (the battery budget counts reconnects). Set before start. */
    PushLink whenOpened(Runnable r) {
        opened = r == null ? () -> { } : r;
        return this;
    }

    void start() {
        scheduler.post(() -> {
            if (running) return;
            running = true;
            failures = 0;
            connect();
        });
    }

    /** Closes the socket and forgets every timer. Safe to call twice. */
    void stop() {
        scheduler.post(() -> {
            running = false;
            generation++;
            cancelTimers();
            Connection c = connection;
            connection = null;
            open = false;
            connected = false;
            if (c != null) {
                try { c.close(); } catch (RuntimeException ignored) { }
            }
        });
    }

    /** The app came to the front or left it: a hello now, with the interval that goes with it. */
    void visibilityChanged() {
        scheduler.post(() -> {
            if (!running || !open) return;
            sayHello();
        });
    }

    boolean connected() { return connected; }
    int failures() { return failures; }
    int helloEverySec() { return helloEverySec; }
    int shown() { return shown; }
    int proofsSent() { return proofsSent; }

    /** The delay before reconnect attempt {@code n} (from 1): doubling, capped, the upper half jittered. */
    static long backoffMs(int n, double random) {
        int doublings = Math.min(Math.max(n, 1) - 1, 20);
        long full = Math.min(BACKOFF_CAP_MS, BACKOFF_BASE_MS << doublings);
        double r = Math.max(0.0, Math.min(1.0, random));
        return full / 2 + (long) (r * (full / 2));
    }

    // ── on the link's thread ─────────────────────────────────────────────────

    private void connect() {
        if (!running) return;
        retryTimer = null;
        String target = url.get();
        if (target == null || target.isEmpty()) {
            log.accept("no backend address: not connecting");
            retry();
            return;
        }
        final int gen = ++generation;
        try {
            connection = transport.open(target, new Events() {
                @Override public void opened() { scheduler.post(() -> { if (gen == generation) onOpen(); }); }
                @Override public void message(String text) { scheduler.post(() -> { if (gen == generation) onMessage(text); }); }
                @Override public void closed(String why) { scheduler.post(() -> { if (gen == generation) onClosed(why); }); }
            });
        } catch (Exception refused) {
            connection = null;
            log.accept("connect failed: " + refused.getClass().getSimpleName());
            retry();
        }
    }

    private void onOpen() {
        open = true;
        connected = true;
        failures = 0;
        proofsThisSocket = 0;
        try { opened.run(); } catch (RuntimeException ignored) { }
        log.accept("connected");
        sayHello();
    }

    private void sayHello() {
        sayHello(null, null);
    }

    /** A hello now; with a challenge, signed over its nonce. */
    private void sayHello(String challengeId, String nonce) {
        if (helloTimer != null) { helloTimer.run(); helloTimer = null; }
        WireFormat.Hello h = hello.get();
        Connection c = connection;
        if (h == null || c == null) return;
        helloEverySec = h.helloEverySec;
        JSONObject proof = null;
        if (challengeId != null) {
            try {
                proof = prover.prove(h.deviceId, challengeId, nonce);
                if (proof == null) log.accept("challenge not answered: no device key to sign with");
                else proofsSent++;
            } catch (RuntimeException broke) {
                log.accept("challenge not answered: " + broke.getClass().getSimpleName());
            }
        }
        if (!c.send(WireFormat.hello(h, proof))) {
            dropAndRetry("hello not sent");
            return;
        }
        helloTimer = scheduler.schedule(this::sayHello, h.helloEverySec * 1000L);
    }

    private void onMessage(String text) {
        WireFormat.Incoming in = WireFormat.parse(text);
        if (in == null) return;
        switch (in.type) {
            case WireFormat.NOTIFICATION: {
                PushRenderer.Result r;
                try {
                    r = renderer.post(in.notification);
                } catch (RuntimeException broke) {
                    log.accept("push " + in.key + " not shown: " + broke.getClass().getSimpleName());
                    return;
                }
                if (r == null || !r.shown) {
                    // No ack: home falls back to its other transport.
                    log.accept("push " + in.key + " not shown" + (r == null || r.reason == null ? "" : ": " + r.reason));
                    return;
                }
                shown++;
                Connection c = connection;
                boolean acked = c != null && c.send(WireFormat.ack(in.key, r.rendered, r.requested, r.reason));
                log.accept("push " + in.key + " shown " + r.rendered
                        + (r.reason == null ? "" : " (asked " + r.requested + ": " + r.reason + ")")
                        + (acked ? "" : ", ack not sent"));
                return;
            }
            case WireFormat.CANCEL:
                try { renderer.cancel(in.key); } catch (RuntimeException ignored) { }
                return;
            case WireFormat.DISMISS:
                try { renderer.dismiss(in.key); } catch (RuntimeException ignored) { }
                return;
            case WireFormat.REFUSED:
                log.accept("hello refused: " + (DeviceLost.CODE.equals(in.key) ? in.key : "other"));
                if (DeviceLost.CODE.equals(in.key)) DeviceLost.report();
                return;
            case WireFormat.CHALLENGE:
                if (prover == null || !open) return;
                if (proofsThisSocket >= MAX_PROOFS_PER_SOCKET) {
                    if (proofsThisSocket++ == MAX_PROOFS_PER_SOCKET) log.accept("home keeps refusing this phone's proofs: no more answered on this socket");
                    return;
                }
                proofsThisSocket++;
                log.accept("challenge " + in.key + ": signing the hello");
                sayHello(in.key, in.nonce);
                return;
            default:
        }
    }

    private void onClosed(String why) {
        connection = null;
        open = false;
        connected = false;
        cancelTimers();
        log.accept("disconnected" + (why == null || why.isEmpty() ? "" : ": " + why));
        retry();
    }

    private void dropAndRetry(String why) {
        generation++;
        Connection c = connection;
        connection = null;
        open = false;
        connected = false;
        if (c != null) {
            try { c.close(); } catch (RuntimeException ignored) { }
        }
        cancelTimers();
        log.accept(why);
        retry();
    }

    private void retry() {
        if (!running || retryTimer != null) return;
        failures++;
        long delay = backoffMs(failures, random.getAsDouble());
        retryTimer = scheduler.schedule(this::connect, delay);
    }

    private void cancelTimers() {
        if (helloTimer != null) { helloTimer.run(); helloTimer = null; }
        if (retryTimer != null) { retryTimer.run(); retryTimer = null; }
    }

    /** For the status route: the hello's shape, never its token. */
    JSONObject describe() {
        try {
            return new JSONObject().put("connected", connected).put("failures", failures)
                    .put("helloEverySec", helloEverySec).put("shown", shown).put("proofsSent", proofsSent);
        } catch (org.json.JSONException impossible) {
            throw new IllegalStateException(impossible);
        }
    }
}
