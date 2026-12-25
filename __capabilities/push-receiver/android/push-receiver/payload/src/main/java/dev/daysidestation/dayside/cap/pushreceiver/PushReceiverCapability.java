package dev.daysidestation.dayside.cap.pushreceiver;

import dev.daysidestation.dayside.api.PayloadPort;
import dev.daysidestation.dayside.api.PayloadState;
import dev.daysidestation.dayside.core.Capability;
import dev.daysidestation.dayside.core.CoreContext;
import dev.daysidestation.dayside.core.ProofStatement;
import dev.daysidestation.dayside.core.Replies;
import dev.daysidestation.dayside.core.Router;
import dev.daysidestation.dayside.core.backend.Backend;
import dev.daysidestation.dayside.core.spi.AttentionNotices;
import dev.daysidestation.dayside.core.backend.BackendHttp;
import dev.daysidestation.dayside.core.backend.DeviceLost;
import dev.daysidestation.dayside.core.backend.Http;
import dev.daysidestation.dayside.core.spi.IdentityConfirmation;
import dev.daysidestation.dayside.core.spi.LinkKeySource;

import org.json.JSONException;
import org.json.JSONObject;

import java.io.File;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.util.UUID;
import java.util.concurrent.Executors;
import java.util.concurrent.RejectedExecutionException;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.ScheduledFuture;
import java.util.concurrent.TimeUnit;

/**
 * Household pushes over the push link (PushLink): connects to the backend's bus when
 * push.enabled, says who it is with this build's inbox token, and shows what home sends.
 * With push.background the link's foreground service keeps the process (and the socket)
 * up while the app is closed; without it the link lives only while something else keeps
 * the payload loaded.
 *
 * The hello interval follows the app's windows: push.helloSec while one is on screen,
 * push.helloBackgroundSec otherwise. GET /push/status answers the link's state; it never
 * holds the token.
 *
 * An approval push is answered on the phone: the shell's approval screens hand a press to
 * the port `push-approval` (ApprovalPort), which signs the decision with this phone's
 * confirmed key (a fingerprint to approve a high-tier request; a deny never asks for one)
 * and posts it home.
 *
 * Battery: BatteryWatch keeps the link within push.budget.*. Over budget it turns economy
 * on: the background hello every 15 min with economy: true, and wake or full-screen pushes
 * shown as heads-up unless critical or an approval. The port `push-battery` answers
 * {"op":"status"} for the Battery row on the phone's home; GET /push/status carries the
 * same under "battery".
 */
public final class PushReceiverCapability implements Capability {
    static final String INSTALL_ID_FILE = "push-install-id";
    static final String NOTE = "PUSH";

    /** The Android facts and calls the link needs, behind an interface for JVM tests. */
    interface Device {
        boolean visible();
        boolean notificationsAllowed();
        boolean fullScreenAllowed();
        /** Starts or stops the link's foreground service. */
        void keepInBackground(boolean on);
        /** The screen is on (PowerManager.isInteractive). */
        boolean interactive();
        void watchVisibility(Runnable onChange);
        void unwatchVisibility();
    }

    private CoreContext core;
    private Backend backend;
    private Device device;
    private PushLink.Transport transport;
    private PushRenderer renderer;
    private PushLink.Scheduler scheduler;
    private ScheduledExecutorService executor;
    private volatile PushLink link;
    private String installId;
    private AttentionNotices localAttention;
    private final PayloadPort approvalPort = PayloadPort.named(ApprovalPort.NAME);
    private PayloadPort.Handler approvalHandler;
    static final String BATTERY_PORT = "push-battery";
    private final PayloadPort batteryPort = PayloadPort.named(BATTERY_PORT);
    private PayloadPort.Handler batteryHandler;
    private UidHealthSource health;
    private BatteryWatch.Clock clock;
    // Android Auto: the Dayside conversation, and whether the phone is projecting (null off a car-capable phone).
    private AndroidCarMessenger carMessenger;
    private CarProjection carProjection;
    private final PayloadPort carPort = PayloadPort.named(CarPort.NAME);
    private PayloadPort.Handler carHandler;
    private volatile BatteryWatch battery;

    public PushReceiverCapability() { }

    /** For tests: everything Android replaced. */
    PushReceiverCapability(Device device, PushLink.Transport transport, PushRenderer renderer, PushLink.Scheduler scheduler,
                           UidHealthSource health, BatteryWatch.Clock clock) {
        this.device = device;
        this.transport = transport;
        this.renderer = renderer;
        this.scheduler = scheduler;
        this.health = health;
        this.clock = clock;
    }

    @Override public String name() { return "push-receiver"; }

    @Override public void register(CoreContext core) {
        this.core = core;
        this.backend = Backend.from(core);
        PushSettings.declare(core.settings());
        core.settings().onChange(key -> {
            if (key.startsWith("push.") && link != null) apply();
        });
        core.router().route("GET", "/push/status", req -> Router.Response.json(200, status()));
    }

    /** Never throws on a setting. With no Android context (a JVM test of the whole payload) nothing starts. */
    @Override public void start() {
        if (device == null) {
            Object context = core.shell().context();
            if (context == null) return;
            try {
                android.content.Context c = (android.content.Context) context;
                AndroidDevice d = new AndroidDevice(c);
                AndroidPushRenderer r = new AndroidPushRenderer(c, this::installKey,
                        () -> (String) core.settings().get(PushSettings.ATTENTION_MAX), this::baseUrl, this::economy);
                r.ensureChannels();
                device = d;
                renderer = r;
                if (android.os.Build.VERSION.SDK_INT >= 28) {
                    carMessenger = new AndroidCarMessenger(c, line -> core.shell().note(NOTE, line));
                    carProjection = new CarProjection(c, java.util.concurrent.Executors.newSingleThreadExecutor(),
                            line -> core.shell().note(NOTE, line));
                }
                transport = new WebSocketTransport(core.shell().phoneOrigin());
                health = new AndroidUidHealth(c);
                clock = new BatteryWatch.Clock() {
                    @Override public long elapsedMs() { return android.os.SystemClock.elapsedRealtime(); }
                    @Override public long wallMs() { return System.currentTimeMillis(); }
                };
            } catch (LinkageError olderShell) {
                // An installed shell without the push-receiver half: nothing to drive.
                core.shell().note(NOTE, "the installed app has no push half");
                return;
            }
        }
        if (scheduler == null) scheduler = executorScheduler();
        BatteryWatch b = new BatteryWatch(health, new File(PayloadState.dir(core.shell().payloadDir()), BatteryWatch.STATE_FILE),
                () -> PushSettings.budgets(core.settings()), () -> PushSettings.sampleMs(core.settings()),
                device::interactive, clock, java.time.ZoneId.systemDefault(), line -> core.shell().note(NOTE, line));
        battery = b;
        batteryHandler = this::batteryRequest;
        batteryPort.attach(batteryHandler);
        // A card with no push behind it (a sticker tap's answer), clamped like a push, not metered.
        localAttention = new LocalAttention(renderer);
        core.services().provide(AttentionNotices.class, localAttention);
        HelloProver prover = new HelloProver(() -> core.services().find(IdentityConfirmation.class), ProofStatement::signedAtNow);
        // While projecting to Android Auto a push is spoken, held until the drive ends, or shown as always.
        PushRenderer pushes = renderer;
        if (carMessenger != null && carProjection != null) {
            CarRouter car = new CarRouter(renderer, carMessenger, carProjection::projecting,
                    new File(PayloadState.dir(core.shell().payloadDir()), CarRouter.STATE_FILE), line -> core.shell().note(NOTE, line));
            carProjection.start(() -> { if (!carProjection.projecting()) car.projectionEnded(); });
            CarPort cars = new CarPort(new CarReplyPresser(() -> core.services().find(IdentityConfirmation.class),
                    approvalPoster(), this::fleetId, ProofStatement::signedAtNow, line -> core.shell().note(NOTE, line)), carMessenger);
            carHandler = cars::handle;
            carPort.attach(carHandler);
            pushes = car;
        }
        link = new PushLink(transport, scheduler, this::busUrl, this::hello, b.meter(pushes),
                line -> core.shell().note(NOTE, line), Math::random, prover);
        link.whenOpened(b::connected);
        ApprovalPresser presser = new ApprovalPresser(() -> core.services().find(IdentityConfirmation.class),
                approvalPoster(), this::fleetId, ProofStatement::signedAtNow, line -> core.shell().note(NOTE, line));
        ApprovalPort approvals = new ApprovalPort(presser, renderer);
        approvalHandler = approvals::handle;
        approvalPort.attach(approvalHandler);
        device.watchVisibility(() -> {
            PushLink l = link;
            if (l != null) l.visibilityChanged();
        });
        DeviceLost.forget(new File(PayloadState.dir(core.shell().payloadDir()), CarRouter.STATE_FILE));
        DeviceLost.watch(onLost);
        apply();
    }

    /** No link while the household has this device marked lost. */
    private final java.util.function.Consumer<Boolean> onLost = lost -> apply();

    @Override public void stop() {
        DeviceLost.unwatch(onLost);
        PayloadPort.Handler ch = carHandler;
        carHandler = null;
        if (ch != null) carPort.detach(ch);
        if (carProjection != null) carProjection.stop();
        PayloadPort.Handler h = approvalHandler;
        approvalHandler = null;
        if (h != null) approvalPort.detach(h);
        PayloadPort.Handler bh = batteryHandler;
        batteryHandler = null;
        if (bh != null) batteryPort.detach(bh);
        PushLink l = link;
        link = null;
        if (localAttention != null) core.services().withdraw(AttentionNotices.class, localAttention);
        localAttention = null;
        try { if (device != null) device.unwatchVisibility(); } catch (RuntimeException ignored) { }
        if (l != null) l.stop();
        // The service stays: it keeps the process for the next payload, which connects again.
        ScheduledExecutorService e = executor;
        executor = null;
        if (e != null) e.shutdown();
    }

    /** Starts or stops the link and its service to match the settings. */
    private void apply() {
        PushLink l = link;
        if (l == null) return;
        boolean enabled = (Boolean) core.settings().get(PushSettings.ENABLED);
        boolean background = (Boolean) core.settings().get(PushSettings.BACKGROUND);
        if (enabled && backend.user().isEmpty()) {
            core.shell().note(NOTE, "identity.user is not set: no push link");
            enabled = false;
        }
        if (DeviceLost.lost()) enabled = false;
        if (enabled) l.start(); else l.stop();
        try {
            device.keepInBackground(enabled && background);
        } catch (RuntimeException | LinkageError refused) {
            core.shell().note(NOTE, "background link not started: " + refused.getClass().getSimpleName());
        }
    }

    /** POST /api/v1/notifications/actions with this phone's X-Dayside-Device. */
    private ApprovalPresser.Poster approvalPoster() {
        Http http = new BackendHttp(backend::deviceHeader);
        return json -> {
            String url;
            try {
                url = backend.url(ApprovalPresser.PATH);
            } catch (IllegalStateException notConfigured) {
                throw new java.io.IOException("no backend address");
            }
            Http.Reply reply = http.postJson(url, json);
            return new ApprovalPresser.Reply(reply.status, reply.body);
        };
    }

    private String baseUrl() {
        try {
            return backend.baseUrl();
        } catch (IllegalStateException notConfigured) {
            return null;
        }
    }

    private String busUrl() {
        try {
            return WebSocketTransport.busUrl(backend.baseUrl());
        } catch (IllegalStateException notConfigured) {
            return null;
        }
    }

    /** Saving battery (BatteryWatch). False before the link starts. */
    boolean economy() {
        BatteryWatch b = battery;
        return b != null && b.economy();
    }

    /** The port push-battery: {"op":"status"} answers the budget's state, its headline and the last downgrades. */
    private String batteryRequest(String request) throws JSONException {
        JSONObject in = new JSONObject(request);
        BatteryWatch b = battery;
        if (b == null) return new JSONObject().put("ok", false).put("error", "not_started").toString();
        if (!"status".equals(in.optString("op"))) return new JSONObject().put("ok", false).put("error", "unknown_op").toString();
        return b.describe().put("ok", true).toString();
    }

    /**
     * The hello as of now: the interval follows whether a window of the app is on screen, and
     * in the background whether the phone is saving battery. A battery sample is taken here
     * when one is due, so its verdict goes out with this hello.
     */
    WireFormat.Hello hello() {
        BatteryWatch b = battery;
        if (b != null) b.tick();
        boolean economy = economy();
        boolean visible = device.visible();
        JSONObject caps = new JSONObject();
        try {
            caps.put("attentionMax", core.settings().get(PushSettings.ATTENTION_MAX))
                    .put("notifications", device.notificationsAllowed())
                    .put("fullScreen", device.fullScreenAllowed());
        } catch (JSONException impossible) {
            throw new IllegalStateException(impossible);
        }
        return new WireFormat.Hello(backend.user(), fleetId(), installId(), inboxToken(),
                PushSettings.helloSec(core.settings(), visible, economy), caps, economy,
                core.payloadVersion() + "+" + core.shell().shellVersionCode());
    }

    /** The device's name in the household devices.yml: X-Dayside-Device without "fleet:". */
    private String fleetId() {
        String header = backend.deviceHeader();
        int colon = header.indexOf(':');
        return colon < 0 ? header : header.substring(colon + 1);
    }

    private String inboxToken() {
        return Backend.phoneCredential(core);
    }

    private String installKey() {
        LinkKeySource keys = core.services().find(LinkKeySource.class);
        return keys == null ? "" : keys.installKey();
    }

    /** Made once per install and kept beside the payload's state. Says which install of the app answers. */
    private synchronized String installId() {
        if (installId != null) return installId;
        File f = new File(PayloadState.dir(core.shell().payloadDir()), INSTALL_ID_FILE);
        try {
            if (f.isFile()) {
                String saved = new String(Files.readAllBytes(f.toPath()), StandardCharsets.UTF_8).trim();
                if (saved.matches("[a-f0-9-]{36}")) return installId = saved;
            }
            String made = UUID.randomUUID().toString();
            f.getParentFile().mkdirs();
            Files.write(f.toPath(), made.getBytes(StandardCharsets.UTF_8));
            return installId = made;
        } catch (IOException unwritable) {
            return installId = UUID.randomUUID().toString();
        }
    }

    private JSONObject status() throws JSONException {
        PushLink l = link;
        return Replies.ok()
                .put("enabled", core.settings().get(PushSettings.ENABLED))
                .put("background", core.settings().get(PushSettings.BACKGROUND))
                .put("link", l == null ? JSONObject.NULL : l.describe())
                .put("battery", battery == null ? JSONObject.NULL : battery.describe());
    }

    private PushLink.Scheduler executorScheduler() {
        ScheduledExecutorService e = Executors.newSingleThreadScheduledExecutor(r -> {
            Thread t = new Thread(r, "Dayside-push");
            t.setDaemon(true);
            return t;
        });
        executor = e;
        return new PushLink.Scheduler() {
            @Override public Runnable schedule(Runnable task, long delayMs) {
                try {
                    ScheduledFuture<?> f = e.schedule(task, delayMs, TimeUnit.MILLISECONDS);
                    return () -> f.cancel(false);
                } catch (RejectedExecutionException stopped) {
                    return () -> { };
                }
            }

            @Override public void post(Runnable task) {
                try { e.execute(task); } catch (RejectedExecutionException stopped) { }
            }
        };
    }
}
