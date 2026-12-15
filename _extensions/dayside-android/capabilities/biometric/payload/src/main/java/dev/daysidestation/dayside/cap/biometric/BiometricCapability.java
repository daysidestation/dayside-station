package dev.daysidestation.dayside.cap.biometric;

import dev.daysidestation.dayside.api.PayloadPort;
import dev.daysidestation.dayside.api.PayloadState;
import dev.daysidestation.dayside.core.Capability;
import dev.daysidestation.dayside.core.CoreContext;
import dev.daysidestation.dayside.core.Replies;
import dev.daysidestation.dayside.core.Router;
import dev.daysidestation.dayside.core.SpecialPermissions;
import dev.daysidestation.dayside.core.backend.Backend;
import dev.daysidestation.dayside.core.backend.BackendHttp;
import dev.daysidestation.dayside.core.backend.Http;
import dev.daysidestation.dayside.core.spi.DeviceKeys;
import dev.daysidestation.dayside.core.spi.IdentityConfirmation;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.io.File;
import java.util.UUID;
import java.util.concurrent.Executors;
import java.util.concurrent.RejectedExecutionException;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.TimeUnit;

/**
 * Device trust on the phone: two Android Keystore keys, enrolled with the backend
 * (KeyEnrollment) and confirmed there by the owner, and IdentityConfirmation over them
 * (Signer) for the other capabilities: the push link signs its hello with the device key;
 * approvals and stickers will ask for the biometric key.
 *
 * At start, and every 30 minutes while a key waits for the owner, it asks home what it
 * thinks of each key and enrolls a new one where home has none, revoked it, or a new
 * fingerprint ended it. GET /biometric/status answers the keys' ids and states; the
 * DeviceKeys service answers the same for This device.
 */
public final class BiometricCapability implements Capability {
    static final String NOTE = "BIOMETRIC";
    /** The special permission whose switch (feature.biometric.on) turns the fingerprint off. */
    static final String SWITCH = "biometric";
    static final String PORT = "identity";
    static final String STATE_FILE = "device-trust.json";
    static final long REFRESH_MS = 30 * 60_000L;

    private CoreContext core;
    private Keys keys;
    private Signer.Platform platform;
    private Signer.Prompt prompt;
    private Http http;
    private volatile KeyState state;
    private Signer signer;
    private KeyEnrollment enrollment;
    private ScheduledExecutorService executor;
    private final PayloadPort port = PayloadPort.named(PORT);
    private final PayloadPort.Handler onCall = request -> signer.handle(request);

    public BiometricCapability() { }

    /** For tests: everything Android replaced. */
    BiometricCapability(Keys keys, Signer.Platform platform, Signer.Prompt prompt, Http http, KeyState state) {
        this.keys = keys;
        this.platform = platform;
        this.prompt = prompt;
        this.http = http;
        this.state = state;
    }

    @Override public String name() { return "biometric"; }

    @Override public void register(CoreContext core) {
        this.core = core;
        core.router().route("GET", "/biometric/status", req -> Router.Response.json(200, status()));
        core.services().provide(DeviceKeys.class, this::enrolledKeys);
    }

    /** DeviceKeys: each key enrolled so far, device first. Empty before start. */
    private JSONArray enrolledKeys() {
        JSONArray out = new JSONArray();
        KeyState s = state;
        if (s == null) return out;
        try {
            for (String purpose : new String[] { KeyState.DEVICE, KeyState.BIOMETRIC }) {
                KeyState.Entry e = s.get(purpose);
                if (e != null) out.put(new JSONObject().put("purpose", purpose).put("keyId", e.keyId).put("status", e.status));
            }
        } catch (JSONException impossible) {
            throw new IllegalStateException(impossible);
        }
        return out;
    }

    @Override public void start() {
        Backend backend = Backend.from(core);
        if (keys == null) {
            Object context = core.shell().context();
            if (context == null) return;
            try {
                AndroidBiometrics android = new AndroidBiometrics((android.content.Context) context);
                keys = android;
                platform = android;
                prompt = android;
            } catch (LinkageError olderShell) {
                core.shell().note(NOTE, "the installed app has no biometric half");
                return;
            }
        }
        if (state == null) state = new KeyState(new File(PayloadState.dir(core.shell().payloadDir()), STATE_FILE));
        if (http == null) http = new BackendHttp(backend::deviceHeader);
        executor = Executors.newSingleThreadScheduledExecutor(r -> {
            Thread t = new Thread(r, "Dayside-biometric");
            t.setDaemon(true);
            return t;
        });
        // Enrollment runs with the fingerprint switched off: a key alone signs nothing, and it is ready when the person switches back on.
        enrollment = new KeyEnrollment(http, backend::url, () -> fleetId(backend), this::inboxToken, keys, state,
                line -> core.shell().note(NOTE, line), () -> UUID.randomUUID().toString().substring(0, 6));
        signer = new Signer(keys, state, platform, prompt, this::after,
                () -> submit(() -> enrollment.enroll(KeyState.BIOMETRIC, Keys.BIOMETRIC_ALIAS, true)),
                () -> SpecialPermissions.switchedOn(core.settings(), SWITCH),
                line -> core.shell().note(NOTE, line));
        core.services().provide(IdentityConfirmation.class, signer);
        port.attach(onCall);
        submit(this::refresh);
    }

    @Override public void stop() {
        port.detach(onCall);
        ScheduledExecutorService e = executor;
        executor = null;
        if (e != null) e.shutdownNow();
    }

    /** One pass of enrollment, then again in 30 minutes while a key is pending. */
    private void refresh() {
        if (!Backend.from(core).configured()) {
            core.shell().note(NOTE, "no backend address: keys not enrolled");
            return;
        }
        enrollment.run(platform.strongBiometric() == Signer.Platform.READY);
        KeyState.Entry device = state.get(KeyState.DEVICE);
        KeyState.Entry bio = state.get(KeyState.BIOMETRIC);
        boolean waiting = (device == null || !"active".equals(device.status))
                || (bio != null && !"active".equals(bio.status));
        if (waiting) after(REFRESH_MS, () -> submit(this::refresh));
    }

    private void submit(Runnable task) {
        ScheduledExecutorService e = executor;
        if (e == null) return;
        try { e.execute(task); } catch (RejectedExecutionException stopped) { }
    }

    private void after(long delayMs, Runnable task) {
        ScheduledExecutorService e = executor;
        if (e == null) return;
        try { e.schedule(task, delayMs, TimeUnit.MILLISECONDS); } catch (RejectedExecutionException stopped) { }
    }

    private static String fleetId(Backend backend) {
        String header = backend.deviceHeader();
        int colon = header.indexOf(':');
        return colon < 0 ? header : header.substring(colon + 1);
    }

    private String inboxToken() {
        try {
            String t = core.shell().inboxToken();
            return t == null ? "" : t;
        } catch (LinkageError olderShell) {
            return "";
        }
    }

    private JSONObject status() throws JSONException {
        JSONObject out = Replies.ok();
        if (signer == null) return out.put("running", false);
        for (IdentityConfirmation.Strength s : IdentityConfirmation.Strength.values()) {
            KeyState.Entry e = state.get(s == IdentityConfirmation.Strength.DEVICE ? KeyState.DEVICE : KeyState.BIOMETRIC);
            out.put(s.name().toLowerCase(java.util.Locale.ROOT), new JSONObject()
                    .put("keyId", e == null ? JSONObject.NULL : e.keyId)
                    .put("status", e == null ? JSONObject.NULL : e.status)
                    .put("reason", e == null || e.reason == null ? JSONObject.NULL : e.reason)
                    .put("unavailable", signer.unavailableReason(s) == null ? JSONObject.NULL : signer.unavailableReason(s)));
        }
        return out;
    }
}
