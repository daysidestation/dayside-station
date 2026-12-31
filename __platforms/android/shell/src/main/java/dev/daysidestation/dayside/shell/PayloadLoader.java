package dev.daysidestation.dayside.shell;

import android.content.Context;
import android.util.Log;

import dev.daysidestation.dayside.api.Payload;
import dev.daysidestation.dayside.api.ShellServices;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.BufferedReader;
import java.io.FileReader;
import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.IOException;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.file.Files;
import java.nio.file.StandardCopyOption;
import java.util.Set;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.ExecutionException;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.FutureTask;
import java.util.concurrent.RejectedExecutionException;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.TimeoutException;
import java.util.regex.Pattern;

import dalvik.system.DexClassLoader;

/**
 * PayloadLoader gets a payload running, keeps one running, and swaps it on request.
 *
 * The shell is the installed APK. Android fixes its manifest (permissions, declared
 * services and receivers, native libraries) at install time. Everything else, the
 * core and the device's capabilities, lives in a payload jar that this class loads
 * from app-private storage. A new payload is one {@code POST /payload} to the lifeline.
 *
 * Rules:
 *  - A pushed payload is stored under its content hash and activated only after its
 *    signed selection and sha256 match ({@link PayloadStore#commit}).
 *  - Every operation (boot, swap, rollback, restart) runs on one worker thread, one
 *    at a time. Requests only queue work, so the lifeline answers while one runs.
 *  - {@code start()} runs on its own thread with a deadline. If it throws or does not
 *    return in time, that payload is marked failed and the loader goes to the
 *    previous payload, and after that to the payload baked into the APK.
 *  - If the process keeps dying with a payload current (3 boots in 10 minutes), the
 *    next boot rolls back before loading it. With nothing left to load, it waits out
 *    the ten minutes and tries again.
 *  - When the shell stamp (its versionCode) differs from the recorded one, a new APK
 *    was installed: its baked payload is extracted and made current, and the payload
 *    that was current becomes previous only if it still verifies.
 *
 * This class has no opinion about what a payload does.
 */
public final class PayloadLoader {

    private static final String TAG = "Dayside-Loader";
    static final String ENTRY_CLASS = "dev.daysidestation.dayside.payload.Main";
    static final String BAKED_ASSET = "payload-baked.jar";
    static final long START_DEADLINE_MS = dev.daysidestation.dayside.api.PayloadStart.START_DEADLINE_MS;
    /** The largest pushed payload the shell will download. A payload jar is a few megabytes. */
    static final long MAX_PAYLOAD_BYTES = 64L * 1024 * 1024;
    private static final Pattern SHA256 = Pattern.compile("[0-9a-fA-F]{64}");

    /** Turns a payload jar into a Payload instance. The device uses a dex class loader; tests supply fakes. */
    interface PayloadSource { Payload open(File jar) throws Exception; }

    /** Writes the payload baked into the APK to a file. Throws when the APK has none. */
    interface BakedPayload { void extractTo(File dst) throws Exception; }

    /** Downloads a pushed payload. */
    interface Fetcher { void fetch(String url, File dst) throws Exception; }

    private final PayloadStore store;
    private final ShellServices shell;
    private final PayloadSource source;
    private final BakedPayload baked;
    private final Fetcher fetcher;
    private final String shellStamp;
    private final long startDeadlineMs;
    private final long stopDeadlineMs;
    private final AtomicBoolean restartPending = new AtomicBoolean();
    private final Set<File> fencedStores;
    private static final Set<File> PROCESS_FENCES = ConcurrentHashMap.newKeySet();
    private final ExecutorService exec = Executors.newSingleThreadExecutor(r -> {
        Thread t = new Thread(r, "Dayside-payload"); t.setDaemon(true); return t;
    });

    private volatile Payload active;
    private volatile String activeJar;
    private volatile String starting;
    /** The payload whose start() is running. Cleared once it is active or was given up on. */
    private volatile Payload startingPayload;
    private volatile String lastError;
    private volatile String lastFailed;
    // Correlate pre-activation errors with a push, even when two errors have identical text.
    private volatile String lastRejected;
    private volatile int bootsThisPayload;
    private volatile boolean closed;

    public PayloadLoader(final Context ctx, ShellServices shell, int shellVersionCode) throws Exception {
        this(new File(ctx.getFilesDir(), "payloads"), shell, dexSource(ctx), assetPayload(ctx), PayloadLoader::download,
                String.valueOf(shellVersionCode), START_DEADLINE_MS, 5_000L, PROCESS_FENCES, installed(ctx));
    }

    @SuppressWarnings("deprecation") // GET_SIGNATURES also supports API 26 and 27.
    private static PayloadStore.ShellSelection installed(Context ctx) throws Exception {
        android.content.pm.Signature[] signers = ctx.getPackageManager().getPackageInfo(
                ctx.getPackageName(), android.content.pm.PackageManager.GET_SIGNATURES).signatures;
        if (signers == null || signers.length != 1) throw new IOException("expected one shell signer");
        java.security.PublicKey key = java.security.cert.CertificateFactory.getInstance("X.509")
                .generateCertificate(new java.io.ByteArrayInputStream(signers[0].toByteArray())).getPublicKey();
        try (InputStream in = ctx.getAssets().open("payload-baked.proof")) {
            java.io.ByteArrayOutputStream proof = new java.io.ByteArrayOutputStream();
            copyCapped(in, proof, PayloadStore.MAX_PROOF);
            PayloadStore.ShellSelection selection = new PayloadStore.ShellSelection(key, proof.toByteArray());
            if (!selection.baked.identity.equals(BuildConfig.DEVICE_ID + "/" + ctx.getPackageName()))
                throw new IOException("wrong shell identity");
            return selection;
        }
    }

    PayloadLoader(File dir, ShellServices shell, PayloadSource source, BakedPayload baked, Fetcher fetcher,
                  String shellStamp, long startDeadlineMs, long stopDeadlineMs, Set<File> fencedStores,
                  PayloadStore.ShellSelection installed) {
        this.store = new PayloadStore(dir, installed);
        this.shell = shell;
        this.source = source;
        this.baked = baked;
        this.fetcher = fetcher;
        this.shellStamp = shellStamp.replaceAll("[^A-Za-z0-9._-]", "");
        this.startDeadlineMs = startDeadlineMs;
        this.stopDeadlineMs = stopDeadlineMs;
        this.fencedStores = fencedStores;
    }

    public PayloadStore store() { return store; }
    public Payload active() { return active; }
    public String activeJar() { return activeJar; }

    /** The file name the baked payload of this shell is extracted to. */
    String bakedName() { return PayloadStore.BAKED_PREFIX + "-v" + shellStamp + ".jar"; }

    // ── boot ────────────────────────────────────────────────────────────────

    /**
     * Queue the boot: pick the payload for this process and start it. Returns at
     * once, so the service's main thread is never held by a payload's start().
     */
    public Future<?> boot() {
        return submit(() -> {
            if (active != null) return;
            dev.daysidestation.dayside.api.PayloadStart.starting();
            bootNow();
            // A screen waiting for the payload (PayloadReady) hears at once that none will come.
            if (active == null && !closed) dev.daysidestation.dayside.api.PayloadStart.failed(lastError);
        });
    }

    /** How long to wait before trying again at the crash limit: by then this process has outlived the window. */
    long crashRetryMs = PayloadStore.CRASH_WINDOW_MS + 5_000L;

    /**
     * Too many starts in a row: nothing is loaded now. A process that then stays up is not
     * crashing, so it tries again by itself; a kiosk used to stay on "Starting up" until
     * somebody restarted it.
     */
    private void crashLimited() {
        lastError = "baked recovery crash limit reached";
        shell.note("PAYLOAD", lastError + "; trying again in " + crashRetryMs / 1000 + " s");
        Thread again = new Thread(() -> {
            try { Thread.sleep(crashRetryMs); } catch (InterruptedException stopping) { return; }
            boot();
        }, "Dayside-payload-retry");
        again.setDaemon(true);
        again.start();
    }

    private void bootNow() {
        long now = System.currentTimeMillis();
        try {
            store.enroll();
            store.deviceStarted(deviceStart());
        } catch (IOException e) {
            lastError = e.getMessage();
            shell.note("PAYLOAD", "not started: " + lastError);
            fencedStores.add(store.dir());
            return;
        }
        if (store.recoveryPending()) {
            String name = bakedName();
            try {
                extractBaked(name);
                store.selectBakedForRecovery(name);
                store.recordShellStamp(shellStamp);
                store.recordBoot(name, now);
                bootsThisPayload = store.recentBoots(name, now);
                if (bootsThisPayload > PayloadStore.CRASH_LIMIT) {
                    crashLimited();
                } else if (start(name)) {
                    store.finishRecovery();
                }
            } catch (Exception e) {
                lastError = "baked recovery failed: " + e.getMessage();
            }
            return;
        }
        try {
            if (!shellStamp.equals(store.shellStamp())) {
                String name = bakedName();
                extractBaked(name);
                if (store.shellStamp() == null) store.selectBakedForRecovery(name);
                else store.activate(name);
                store.markCleanStop(name);
                store.recordShellStamp(shellStamp);
            }
            String jar = store.current();
            if (!store.usable(jar) || store.shouldRollBack(now)) {
                jar = rollbackOrBaked();
            }
            store.recordBoot(jar, now);
            bootsThisPayload = store.recentBoots(jar, now);
            if (bootsThisPayload > PayloadStore.CRASH_LIMIT) {
                crashLimited();
                return;
            }
            startOrFallBack(jar);
        } catch (Exception e) {
            lastError = "payload unavailable: " + e.getMessage();
            shell.note("PAYLOAD", lastError);
        }
    }

    private static String deviceStart() {
        try (BufferedReader reader = new BufferedReader(new FileReader("/proc/sys/kernel/random/boot_id"))) {
            return reader.readLine();
        } catch (IOException e) {
            return null;
        }
    }

    private String rollbackOrBaked() throws IOException {
        String previous = store.rollback();
        if (previous != null) return previous;
        String baked = ensureBakedFile();
        if (baked == null) throw new IOException("no verified baked payload");
        store.selectBakedForRecovery(baked);
        return baked;
    }

    /** Orderly shutdown (Service.onDestroy). Nothing queued runs after this, and the crash counter is cleared. */
    public void shutdown() {
        closed = true;
        exec.shutdownNow();
        try {
            if (!exec.awaitTermination(stopDeadlineMs, TimeUnit.MILLISECONDS)) {
                fence("loader worker still running during shutdown");
                return;
            }
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            fence("interrupted awaiting loader shutdown");
            return;
        }
        String jar = activeJar;
        if (!unloadActive()) return;
        if (jar != null && !fencedStores.contains(store.dir())) store.markCleanStop(jar);
    }

    // ── swap / rollback / restart: each only queues work ────────────────────

    public String requestSwap(final String url, String sha256) {
        if (fencedStores.contains(store.dir())) return "refused: process recovery required";
        if (url == null || url.isEmpty()) return "refused: no url";
        if (sha256 == null || !SHA256.matcher(sha256.trim()).matches()) return "refused: sha256 must be 64 hex characters";
        final String sha = sha256.trim().toLowerCase(java.util.Locale.ROOT);
        if (submit(() -> swap(url, sha)) == null) return "refused: loader is shut down";
        return "accepted: fetching " + url;
    }

    /** Stop and start the current payload in place, with no fetch. For a payload that stopped answering. */
    public String requestRestart() {
        if (fencedStores.contains(store.dir())) return "refused: process recovery required";
        String cur = store.current();
        if (cur == null) return "refused: no current payload";
        if (closed) return "refused: loader is shut down";
        if (!restartPending.compareAndSet(false, true)) return "accepted: restart already pending";
        if (submit(() -> {
            try {
                String now = store.current();
                if (now == null || !unloadActive()) return;
                shell.note("PAYLOAD", "manual restart of " + now);
                startOrFallBack(now);
            } finally {
                restartPending.set(false);
            }
        }) == null) {
            restartPending.set(false);
            return "refused: loader is shut down";
        }
        return "accepted: restarting " + cur;
    }

    /**
     * Stop the payload, delete its stored settings overrides, and start a payload again:
     * the current one, or the baked one when there is none. For a stored setting that
     * keeps every payload from starting. The file is deleted between stop and start,
     * on the worker thread, so no running payload can write it back.
     */
    public String requestSettingsReset() {
        if (fencedStores.contains(store.dir())) return "refused: process recovery required";
        if (submit(() -> {
            if (!unloadActive()) return;
            File dir = shell.payloadDir();
            boolean gone = dev.daysidestation.dayside.api.PayloadState.deleteSettingsOverrides(dir == null ? store.dir() : dir);
            shell.note("PAYLOAD", "settings reset: overrides " + (gone ? "deleted" : "could NOT be deleted"));
            String now = store.current();
            if (now == null) {
                now = ensureBakedFile();
                if (now == null) return;
                try { store.activate(now); } catch (Exception e) { lastError = "baked payload unavailable: " + e.getMessage(); return; }
            }
            startOrFallBack(now);
        }) == null) return "refused: loader is shut down";
        return "accepted: resetting settings and restarting";
    }

    public String requestRollback() {
        if (fencedStores.contains(store.dir())) return "refused: process recovery required";
        String prev = store.previous();
        if (prev == null && (store.current() == null || bakedName().equals(store.current())))
            return "refused: no previous payload";
        if (submit(this::rollbackNow) == null) return "refused: loader is shut down";
        return "accepted: rolling back to " + (prev == null ? bakedName() : prev);
    }

    private void swap(String url, String sha256) {
        String name = PayloadStore.pushedName(sha256);
        File part = new File(store.dir(), name + ".part");
        boolean verified = false;
        try {
            if (!shellStamp.equals(store.shellStamp()) || store.recoveryPending())
                throw new IOException("verified shell enrollment or recovery required");
            Files.deleteIfExists(part.toPath());
            Files.deleteIfExists(new File(part.getPath() + ".proof").toPath());
            shell.note("PAYLOAD", "fetch " + url);
            fetcher.fetch(url, part);
            if (!sha256.equals(PayloadStore.sha256(part))) throw new IOException("sha256 mismatch");
            // Append the proof suffix to the path, preserving any query parameters.
            String proofUrl = url.replaceFirst("(?=[?#]|$)", ".proof");
            fetcher.fetch(proofUrl, new File(part.getPath() + ".proof"));
            store.commit(part, name, sha256);
            store.verified(name);
            verified = true;
            shell.note("PAYLOAD", "verified " + name + " sha256=" + sha256.substring(0, 12) + "…");
            if (closed) {
                // The service was destroyed during the fetch. The jar is stored; nothing is activated.
                shell.note("PAYLOAD", "shut down before " + name + " was activated");
                return;
            }
            if (!unloadActive()) return;
            store.activate(name);
            store.recordBoot(name, System.currentTimeMillis());
            if (startOrFallBack(name)) shell.note("PAYLOAD", "ACTIVE " + name + " v=" + safeVersion());
        } catch (Exception e) {
            lastError = e.getClass().getSimpleName() + ": " + e.getMessage();
            if (!verified) lastRejected = name;
            shell.note("PAYLOAD", "swap FAILED: " + lastError);
            part.delete();
            new File(part.getPath() + ".proof").delete();
            // The running payload is unloaded only after the download is verified, so a
            // download or sha failure leaves it running.
            if (!closed && active == null && store.current() != null && shellStamp.equals(store.shellStamp())
                    && !store.recoveryPending()) startOrFallBack(store.current());
        }
    }

    private void rollbackNow() {
        try {
            if (!unloadActive()) return;
            String to = rollbackOrBaked();
            shell.note("PAYLOAD", "manual rollback -> " + to);
            if (to != null) startOrFallBack(to);
        } catch (Exception e) {
            lastError = e.getMessage();
            shell.note("PAYLOAD", "manual rollback FAILED: " + lastError);
        }
    }

    // ── status ──────────────────────────────────────────────────────────────

    public JSONObject status() {
        JSONObject o = new JSONObject();
        try {
            o.put("ok", true);
            o.put("current", orNull(store.current()));
            o.put("previous", orNull(store.previous()));
            o.put("active", orNull(activeJar));
            o.put("activeVersion", active == null ? JSONObject.NULL : safeVersion());
            o.put("starting", orNull(starting));
            o.put("available", new JSONArray(store.available()));
            o.put("baked", bakedName());
            o.put("shellStamp", orNull(store.shellStamp()));
            o.put("bootsThisPayload", bootsThisPayload);
            o.put("crashLimit", PayloadStore.CRASH_LIMIT);
            o.put("crashWindowMs", PayloadStore.CRASH_WINDOW_MS);
            o.put("startDeadlineMs", startDeadlineMs);
            o.put("stopDeadlineMs", stopDeadlineMs);
            o.put("recoveryReason", orNull(store.recoveryReason()));
            o.put("lastFailed", orNull(lastFailed));
            o.put("lastRejected", orNull(lastRejected));
            o.put("lastError", orNull(lastError));
            o.put("entryClass", ENTRY_CLASS);
        } catch (Exception ignored) { }
        return o;
    }

    private static Object orNull(String s) { return s == null ? JSONObject.NULL : s; }

    // ── shell component forwarding (shell owns the component, payload owns the policy) ──

    /**
     * Forward a shell-owned component (bound or, with null, unbound) to the active
     * payload and to one that is still inside start(). A payload reads the components
     * that exist when it begins to watch them; one published after that and before the
     * payload became active (the kiosk Activity with launch-on-boot, the accessibility
     * service on a first install) used to reach nobody until the next restart.
     */
    public void onShellComponent(String name, Object instance) {
        Payload a = active;
        Payload s = startingPayload;
        if (a != null) forward(a, name, instance);
        if (s != null && s != a) forward(s, name, instance);
    }

    private static void forward(Payload p, String name, Object instance) {
        try { p.onShellComponent(name, instance); } catch (Throwable t) { Log.w(TAG, "component forward threw: " + name, t); }
    }

    // ── internals ───────────────────────────────────────────────────────────

    /** Queue work on the worker thread. Null when the loader is shut down. */
    private Future<?> submit(Runnable work) {
        if (closed) return null;
        try {
            return exec.submit(() -> {
                try { if (!closed && !fencedStores.contains(store.dir())) work.run(); } catch (Throwable t) { Log.e(TAG, "loader operation failed", t); }
            });
        } catch (RejectedExecutionException shutDown) {
            return null;
        }
    }

    /** Wait until everything queued so far has run. For tests. */
    void awaitIdle(long timeoutMs) throws Exception {
        Future<?> f = submit(() -> { });
        if (f != null) f.get(timeoutMs, TimeUnit.MILLISECONDS);
    }

    /**
     * Start {@code jar}. If it cannot run, go to the previous payload, and if that
     * cannot run either (or there is none), to the baked payload. True when
     * {@code jar} itself is the one now running.
     */
    private boolean startOrFallBack(String jar) {
        if (start(jar)) return true;
        // A shutdown is not a failed payload: leave the pointers as they are.
        if (closed || fencedStores.contains(store.dir())) return false;
        String to = null;
        try { to = store.rollback(); } catch (Exception e) { Log.e(TAG, "rollback after failed start also failed", e); }
        if (to != null && !to.equals(jar)) {
            shell.note("PAYLOAD", jar + " failed to start -> rollback to " + to + " (" + lastError + ")");
            if (start(to) || fencedStores.contains(store.dir())) return false;
        }
        String name = ensureBakedFile();
        if (name != null && !name.equals(jar) && !name.equals(to)) {
            try {
                store.selectBakedForRecovery(name);
                shell.note("PAYLOAD", "no usable previous payload -> baked " + name + " (" + lastError + ")");
                if (start(name)) return false;
            } catch (Exception e) {
                Log.e(TAG, "baked fallback failed", e);
            }
        }
        shell.note("PAYLOAD", "no payload could be started (" + lastError + ")");
        dev.daysidestation.dayside.api.PayloadStart.failed(lastError);
        return false;
    }

    /**
     * Load one jar and run its start() on a thread of its own, waiting at most the
     * start deadline. Returns false, with lastError and lastFailed set, when the
     * payload cannot be loaded, throws, or does not return in time.
     */
    private boolean start(final String jar) {
        if (closed || fencedStores.contains(store.dir())) return false;
        starting = jar;
        try {
            final Payload p;
            try {
                if (bakedName().equals(jar) && !store.usable(jar)) extractBaked(jar);
                p = source.open(store.verified(jar));
            } catch (Throwable t) {
                return failed(jar, t.getClass().getSimpleName() + ": " + t.getMessage(), t);
            }
            final FutureTask<Void> task = new FutureTask<>(() -> { p.start(shell); return null; });
            Thread runner = new Thread(task, "Dayside-payload-start");
            runner.setDaemon(true);
            startingPayload = p;
            runner.start();
            String problem = null;
            Throwable cause = null;
            try {
                task.get(startDeadlineMs, TimeUnit.MILLISECONDS);
            } catch (ExecutionException e) {
                cause = e.getCause() == null ? e : e.getCause();
                problem = cause.getClass().getSimpleName() + ": " + cause.getMessage();
            } catch (TimeoutException e) {
                problem = "start() did not return within " + startDeadlineMs + " ms";
            } catch (InterruptedException e) {
                Thread.currentThread().interrupt();
                problem = "loader shut down during start()";
            }
            if (problem == null && closed) problem = "loader shut down during start()";
            if (problem != null) {
                startingPayload = null;
                runner.interrupt();
                stopBounded(p, jar, runner);
                return failed(jar, problem, cause);
            }
            // active is set before startingPayload is cleared, so a component published
            // at this moment finds the payload under one name or the other.
            active = p;
            startingPayload = null;
            activeJar = jar;
            lastError = null;
            dev.daysidestation.dayside.api.PayloadStart.started();
            Log.i(TAG, "payload ACTIVE " + jar + " v=" + safeVersion());
            return true;
        } finally {
            starting = null;
            startingPayload = null;
        }
    }

    private boolean failed(String jar, String problem, Throwable cause) {
        lastError = problem;
        lastFailed = jar;
        Log.e(TAG, "payload " + jar + " failed to load/start: " + problem, cause);
        active = null;
        activeJar = null;
        return false;
    }

    private boolean stopBounded(Payload payload, String jar, Thread starter) {
        FutureTask<Void> cleanup = new FutureTask<>(() -> {
            // A late start can acquire resources again. Stop once start has actually exited.
            if (starter != null) starter.join();
            payload.stop();
            return null;
        });
        Thread stopper = new Thread(cleanup, "Dayside-payload-stop");
        stopper.setDaemon(true);
        stopper.start();
        String recoveryReason;
        try {
            cleanup.get(stopDeadlineMs, TimeUnit.MILLISECONDS);
            return true;
        } catch (TimeoutException e) {
            recoveryReason = jar + " cleanup exceeded " + stopDeadlineMs + " ms";
        } catch (ExecutionException e) {
            recoveryReason = jar + " cleanup failed: " + e.getCause();
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            recoveryReason = jar + " cleanup interrupted";
        }
        fence(recoveryReason);
        return false;
    }

    private void fence(String recoveryReason) {
        if (!fencedStores.add(store.dir())) return;
        try { store.recordRecovery(recoveryReason); }
        catch (Exception e) { lastError = "could not record recovery: " + e.getMessage(); }
        shell.note("PAYLOAD", recoveryReason);
    }

    private boolean unloadActive() {
        Payload p = active;
        String jar = activeJar;
        active = null;
        activeJar = null;
        return p == null || stopBounded(p, jar, null);
    }

    /** The baked jar's name once it is on disk, extracting it when absent. Null when the APK has none. */
    private String ensureBakedFile() {
        String name = bakedName();
        if (store.usable(name)) return name;
        try {
            extractBaked(name);
            return name;
        } catch (Exception e) {
            lastError = "baked payload unavailable: " + e.getMessage();
            Log.e(TAG, lastError);
            return null;
        }
    }

    /** Extract to a temp file, then rename, so a half-written jar never carries the baked name. */
    private void extractBaked(String name) throws Exception {
        File part = new File(store.dir(), name + ".part");
        try {
            Files.deleteIfExists(part.toPath());
            baked.extractTo(part);
            store.verifyBaked(part);
            if (!part.setReadOnly()) throw new IOException("cannot protect baked payload");
            Files.move(part.toPath(), new File(store.dir(), name).toPath(), StandardCopyOption.REPLACE_EXISTING, StandardCopyOption.ATOMIC_MOVE);
        } finally {
            part.delete();
        }
    }

    private static PayloadSource dexSource(final Context ctx) {
        return jar -> {
            File opt = new File(ctx.getCodeCacheDir(), "payload-opt");
            if (!opt.exists()) opt.mkdirs();
            // Parent = the shell's class loader, so the payload resolves ShellServices,
            // NanoHTTPD and org.json from the APK. A payload bundles no libraries.
            DexClassLoader cl = new DexClassLoader(jar.getAbsolutePath(), opt.getAbsolutePath(), null, ctx.getClassLoader());
            return (Payload) cl.loadClass(ENTRY_CLASS).getDeclaredConstructor().newInstance();
        };
    }

    private static BakedPayload assetPayload(final Context ctx) {
        return dst -> {
            try (InputStream in = ctx.getAssets().open(BAKED_ASSET); FileOutputStream out = new FileOutputStream(dst)) {
                byte[] buf = new byte[65536];
                int n;
                while ((n = in.read(buf)) > 0) out.write(buf, 0, n);
            }
        };
    }

    private static void download(String url, File dst) throws Exception {
        HttpURLConnection c = (HttpURLConnection) new URL(url).openConnection();
        c.setConnectTimeout(15000);
        c.setReadTimeout(60000);
        try (InputStream in = c.getInputStream(); FileOutputStream out = new FileOutputStream(dst)) {
            long limit = dst.getName().endsWith(".proof") ? PayloadStore.MAX_PROOF : MAX_PAYLOAD_BYTES;
            checkDeclaredLength(c.getContentLengthLong(), limit);
            copyCapped(in, out, limit);
        } finally {
            c.disconnect();
        }
    }

    /** Refuse a download whose declared length is over the limit. A length of -1 means none was declared. */
    static void checkDeclaredLength(long declared, long limit) throws java.io.IOException {
        dev.daysidestation.dayside.api.CappedCopy.checkDeclaredLength(declared, limit, "payload");
    }

    /** Copy until the stream ends, giving up once more than the limit has arrived. Returns the byte count. */
    static long copyCapped(InputStream in, java.io.OutputStream out, long limit) throws java.io.IOException {
        return dev.daysidestation.dayside.api.CappedCopy.copy(in, out, limit, "payload");
    }

    private String safeVersion() {
        try { Payload p = active; return p == null ? "?" : p.version(); } catch (Throwable t) { return "?"; }
    }
}
