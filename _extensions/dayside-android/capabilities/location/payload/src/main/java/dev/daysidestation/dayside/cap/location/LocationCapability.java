package dev.daysidestation.dayside.cap.location;

import android.content.Context;

import dev.daysidestation.dayside.api.PayloadPort;
import dev.daysidestation.dayside.api.PayloadState;
import dev.daysidestation.dayside.core.Capability;
import dev.daysidestation.dayside.core.CoreContext;
import dev.daysidestation.dayside.core.LinkEffect;
import dev.daysidestation.dayside.core.Replies;
import dev.daysidestation.dayside.core.Router;
import dev.daysidestation.dayside.core.SettingsRegistry;
import dev.daysidestation.dayside.core.SpecialPermissions;
import dev.daysidestation.dayside.core.backend.Backend;
import dev.daysidestation.dayside.core.backend.BackendHttp;
import dev.daysidestation.dayside.core.backend.Backoff;
import dev.daysidestation.dayside.core.backend.Http;
import dev.daysidestation.dayside.core.spi.LinkHandler;
import dev.daysidestation.dayside.core.spi.LocalNotices;
import dev.daysidestation.dayside.core.spi.LocationStatus;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.io.File;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.util.List;
import java.util.Map;
import java.util.function.LongSupplier;
import java.util.function.Supplier;

/**
 * The phone's trail. The shell half captures (fused fixes, the home geofence, activity
 * transitions, the hourly heartbeat) into a spool with no payload loaded; this decides
 * and sends:
 *
 *  - on every start, and when a location.* setting changes, it writes the request table
 *    (Profiles) for the shell half and asks Play services for what the current activity
 *    needs, the activity transitions and the home fence (PlaceSync). Play services drops
 *    them at a reboot, an update and a data clear, so they are asked for again each time;
 *  - a worker takes the spool into the on-disk queue (LocationQueue) and uploads closed
 *    batches one at a time (LocationUploader), with the backoff the answer asks for.
 *
 * stop() leaves the Play services requests in place: on the phone the payload stops
 * whenever the app's service is not needed, and the trail goes on without it. Only
 * location.trail set to false stops them.
 *
 * The person's switches (This device, settings feature.<id>.on, declared by the
 * notifications capability) are read at each pass. Location or Location all the time
 * switched off stops the trail as location.trail does, and the pass then takes nothing
 * from the spool and sends nothing, the batches already queued included, until it is
 * switched on again. Physical activity switched off watches no transitions and samples
 * as an unknown activity, which is what is sent as the activity. Switching off also
 * removes the "Location not sent" notice.
 *
 * What it needs from Android is declared in capability.yml (specialPermissions:) and asked
 * for by the notifications capability's PermissionDoctor, one notice per missing grant.
 * Without fine and background location nothing is requested. GET /location/status (also
 * provided as the LocationStatus service, for This device) says what the trail is
 * doing as one state. A refusal by the home server posts the "Location not sent" notice,
 * whose tap opens dayside://settings/location. Owns the link kind
 * dayside://location/status.
 */
public final class LocationCapability implements Capability {
    static final String PORT = "location";
    static final String WORKER = "Dayside-location";
    static final String TRAIL = "location.trail";
    static final String PROFILE = "location.profile";
    static final String SHARE_DEFAULT_MIN = "location.shareDefaultMin";
    static final String HEARTBEAT_MIN = "location.heartbeatMin";
    static final String HOME_WIFI = "location.homeWifi";
    static final String DEVICE_ID = "location.deviceId";
    static final String REFUSED_NOTICE = "location-refused";
    /** A tap on the refused notice opens This device at its location card. */
    static final String REFUSED_LINK = "dayside://settings/location";
    /** The switchable special permissions of capability.yml that gate the trail and the activity. */
    static final String[] TRAIL_SWITCHES = { "location", "location-background" };
    static final String ACTIVITY_SWITCH = "activity";
    static final String PLACES_FILE = "location-places.json";
    /** The fence list is asked for again at most this often. */
    static final long PLACES_EVERY_MS = 6 * 3_600_000L;
    static final long IDLE_MS = 5 * 60_000L;
    static final long RETRY_BASE_MS = 5_000L;
    static final long RETRY_CAP_MS = 3_600_000L;

    private CoreContext core;
    private Backend backend;
    private Http http;
    private File stateDir;
    private LongSupplier clock;
    private LocationEngine engine;
    private Supplier<String> token;

    private volatile LocationQueue queue;
    private LocationUploader uploader;
    private PlaceSync placeSync;
    private volatile Thread loop;
    private final Object wake = new Object();
    private boolean woken;
    private volatile boolean rearm = true;
    private long notBeforeMs;
    private int attempts;
    private long placesAtMs;
    private volatile String lastResult = "";
    private volatile String blocked = "";
    private boolean refusedShown;
    /** Why the home server last turned the batches down (not_allowed, device_token); "" once one is taken. */
    private volatile String refusal = "";
    private volatile boolean armed;
    /** The switches as the last pass found them; a change arms again. */
    private String switches = "";
    private final PayloadPort port = PayloadPort.named(PORT);
    private final PayloadPort.Handler onCall = request -> {
        String op = new JSONObject(request).optString("op");
        if ("recheck".equals(op)) rearm = true;
        wake();
        return Replies.ok().toString();
    };

    public LocationCapability() { }

    /** For tests: everything Android is behind the engine; the state directory is the queue's parent. */
    LocationCapability(LocationEngine engine, Http http, File stateDir, LongSupplier clock, Supplier<String> token) {
        this.engine = engine;
        this.http = http;
        this.stateDir = stateDir;
        this.clock = clock;
        this.token = token;
    }

    @Override public String name() { return "location"; }

    @Override public void register(CoreContext core) {
        this.core = core;
        this.backend = Backend.from(core);
        if (http == null) http = new BackendHttp(backend::deviceHeader);
        if (clock == null) clock = System::currentTimeMillis;
        if (token == null) token = this::inboxToken;
        SettingsRegistry s = core.settings();
        s.declare(TRAIL, SettingsRegistry.Type.BOOLEAN, true);
        s.declare(PROFILE, SettingsRegistry.Type.STRING, Profiles.BALANCED, SettingsRegistry.oneOf(Profiles.BALANCED, Profiles.PRECISE));
        s.declare(SHARE_DEFAULT_MIN, SettingsRegistry.Type.INTEGER, 120, SettingsRegistry.range(5, 240));
        s.declare(HEARTBEAT_MIN, SettingsRegistry.Type.INTEGER, 60, SettingsRegistry.range(15, 720));
        s.declare(HOME_WIFI, SettingsRegistry.Type.STRING, "", value -> ((String) value).length() <= 32 ? null : "at most 32 characters");
        s.declare(DEVICE_ID, SettingsRegistry.Type.STRING, "dayside-phone",
                value -> ((String) value).matches("[A-Za-z0-9._-]{1,64}") ? null : "must be 1 to 64 of A-Z a-z 0-9 . _ -");
        s.onChange(key -> {
            if (key.startsWith("location.")) { rearm = true; wake(); }
            // A switch: the pass compares what it finds with the last pass and arms again.
            if (key.startsWith("feature.")) wake();
        });
        uploader = new LocationUploader(backend, http, token);
        placeSync = new PlaceSync(backend, http, token);

        core.services().provide(LinkHandler.class, new LinkHandler() {
            @Override public String kind() { return "location"; }
            @Override public JSONObject handle(String arg, Map<String, String> query, boolean keyed) throws Exception {
                if (!keyed) return LinkEffect.refused("forbidden", "That link has expired. Try it again from the app.");
                return handle(arg, query);
            }
            @Override public JSONObject handle(String arg, Map<String, String> query) throws Exception {
                if ("status".equals(arg)) return LinkEffect.toast(summary());
                throw new IllegalArgumentException("expected location/status");
            }
        });
        core.router().route("GET", "/location/status", req -> Router.Response.json(200, status()));
        core.services().provide(LocationStatus.class, this::status);
        core.router().route("POST", "/location/pass", req -> { wake(); return Router.Response.json(200, Replies.ok()); });
    }

    /** Never throws on a setting or a missing permission. With no Android context (a JVM test of the whole payload) nothing starts. */
    @Override public void start() {
        if (engine() == null || queueOrNull() == null) return;
        rearm = true;
        Thread t = new Thread(this::run, WORKER);
        t.setDaemon(true);
        loop = t;
        t.start();
        port.attach(onCall);
    }

    /** The Play services requests stay: the trail goes on while the payload is not loaded. */
    @Override public void stop() {
        port.detach(onCall);
        Thread t = loop;
        loop = null;
        if (t != null) t.interrupt();
    }

    // ── the worker ────────────────────────────────────────────────────────────

    private void run() {
        while (loop == Thread.currentThread()) {
            long next;
            try {
                next = pass();
            } catch (RuntimeException broke) {
                core.shell().note("LOCATION", "pass failed: " + broke.getClass().getSimpleName());
                next = clock.getAsLong() + IDLE_MS;
            }
            synchronized (wake) {
                long waitMs = Math.max(1_000L, Math.min(IDLE_MS, next - clock.getAsLong()));
                if (!woken) {
                    try { wake.wait(waitMs); } catch (InterruptedException stopping) { return; }
                }
                woken = false;
            }
        }
    }

    void wake() {
        synchronized (wake) {
            woken = true;
            wake.notifyAll();
        }
    }

    /**
     * One pass: arm Play services if a setting or the permissions changed, take the spool
     * into the queue, close a batch that is due, and send what is due. Answers when to
     * look again. Package-private and clock-driven, so tests call it directly.
     */
    synchronized long pass() {
        LocationQueue q = queueOrNull();
        LocationEngine e = engine();
        long now = clock.getAsLong();
        if (q == null || e == null) return now + IDLE_MS;
        boolean on = trailSwitchedOn();
        String found = on + "/" + activitySwitchedOn();
        if (!found.equals(switches)) { switches = found; rearm = true; }
        if (!on) {
            if (rearm) {
                rearm = false;
                stopTrail(e);
                // Nothing is sent while off, so "Location not sent" no longer applies, even
                // one posted before this process started.
                cancelRefused();
                core.shell().note("LOCATION", "not recording: switched off on This device");
            }
            return now + IDLE_MS;
        }
        if (rearm) { rearm = false; arm(e, now); }
        List<JSONObject> lines = e.take();
        if (!lines.isEmpty()) {
            q.add(lines, now);
            e.taken();
        }
        q.closeIfDue(now);
        if (now < notBeforeMs) return notBeforeMs;
        if (!e.networkUp()) return now + IDLE_MS;
        LocationQueue.Batch batch;
        while ((batch = q.next()) != null) {
            // Switched off while a backlog is going: the batch on its way finishes, no other starts.
            if (!trailSwitchedOn()) return now + IDLE_MS;
            LocationUploader.Result r = uploader.send(batch, (String) core.settings().get(DEVICE_ID), client(e, q));
            lastResult = r.outcome + " " + r.detail;
            blocked = r.outcome == LocationUploader.Outcome.BLOCKED ? r.detail : "";
            switch (r.outcome) {
                case DONE:
                    q.done(batch.batchId);
                    attempts = 0;
                    refusal = "";
                    clearRefused();
                    continue;
                case PARK:
                    q.park(batch.batchId, r.detail);
                    core.shell().note("LOCATION", "batch refused, kept aside: " + r.detail);
                    continue;
                case PARK_SOME:
                    q.parkSome(batch.batchId, r.refused, r.detail);
                    attempts = 0;
                    continue;
                case SPLIT:
                    q.split(batch.batchId);
                    continue;
                case HOLD_AUTH:
                    notBeforeMs = now + r.waitMs;
                    refusal = "device_token";
                    showRefused("Home did not accept this phone's device token. The trail is kept on the phone.");
                    return notBeforeMs;
                case NOT_ALLOWED:
                    attempts++;
                    notBeforeMs = now + Backoff.delayMs(attempts, 60_000L, RETRY_CAP_MS);
                    refusal = "not_allowed";
                    showRefused("Home does not take location from this phone for this user yet. The trail is kept on the phone.");
                    return notBeforeMs;
                case WAIT:
                    // store_unconfigured / store_unavailable: the queue keeps everything.
                    notBeforeMs = now + r.waitMs;
                    return notBeforeMs;
                case BLOCKED:
                    return now + IDLE_MS;
                case RETRY:
                default:
                    attempts++;
                    notBeforeMs = now + Backoff.delayMs(attempts, RETRY_BASE_MS, RETRY_CAP_MS);
                    return notBeforeMs;
            }
        }
        // Nothing closed waits: look again when the open batch comes due.
        return now + (q.openSize() > 0 ? LocationQueue.BATCH_AGE_MS : IDLE_MS);
    }

    /** Writes the request table and asks Play services for what it says, or stops everything when the trail is off. */
    private void arm(LocationEngine e, long now) {
        JSONObject permissions = e.permissions();
        boolean trail = (Boolean) core.settings().get(TRAIL);
        if (!trail) {
            // The batches already queued still go.
            stopTrail(e);
            return;
        }
        JSONArray fences = fences(now);
        writeTable(e, true, fences);
        if (!permissions.optBoolean("fine") || !permissions.optBoolean("background")) {
            core.shell().note("LOCATION", "not recording: location is not allowed all the time");
            armed = false;
            return;
        }
        String profile = (String) core.settings().get(PROFILE);
        Profiles.Request row = Profiles.forState(profile, activity(e), false);
        e.watchActivity(activitySwitchedOn());
        e.apply(row == null ? null : row.toJson());
        e.setFences(fences);
        e.scheduleHeartbeat((Integer) core.settings().get(HEARTBEAT_MIN));
        armed = true;
    }

    /** Stopping what was never asked for is harmless. */
    private void stopTrail(LocationEngine e) {
        e.stopAll();
        armed = false;
        writeTable(e, false, new JSONArray());
    }

    private boolean trailSwitchedOn() {
        for (String id : TRAIL_SWITCHES) {
            if (!SpecialPermissions.switchedOn(core.settings(), id)) return false;
        }
        return true;
    }

    private boolean activitySwitchedOn() {
        return SpecialPermissions.switchedOn(core.settings(), ACTIVITY_SWITCH);
    }

    /** The last activity a transition reported, or "unknown" while the activity switch is off. */
    private String activity(LocationEngine e) {
        return activitySwitchedOn() ? e.activity() : "unknown";
    }

    private void writeTable(LocationEngine e, boolean trail, JSONArray fences) {
        try {
            e.writeTable(new JSONObject()
                    .put("trail", trail)
                    // The shell half watches transitions after a reboot only while this is true.
                    .put("activity", activitySwitchedOn())
                    .put("profile", core.settings().get(PROFILE))
                    .put("requests", Profiles.table((String) core.settings().get(PROFILE)))
                    .put("fences", fences)
                    .put("heartbeatMin", core.settings().get(HEARTBEAT_MIN)));
        } catch (IOException | JSONException unwritable) {
            core.shell().note("LOCATION", "request table not written: " + unwritable.getClass().getSimpleName());
        }
    }

    /** The home fence: asked for at most every 6 hours; the last list is kept between. */
    private JSONArray fences(long now) {
        File f = new File(stateDir, PLACES_FILE);
        JSONObject saved = readJson(f);
        JSONArray last = saved.optJSONArray("fences");
        String etag = saved.optString("etag", "");
        if (last != null && now - placesAtMs < PLACES_EVERY_MS) return last;
        PlaceSync.Fences found = placeSync.sync(last, etag);
        if (found.fresh) {
            placesAtMs = now;
            try {
                Files.write(f.toPath(), new JSONObject().put("fences", found.fences).put("etag", found.etag)
                        .toString().getBytes(StandardCharsets.UTF_8));
            } catch (IOException | JSONException unwritable) { /* asked for again at the next start */ }
        }
        return found.fences;
    }

    private JSONObject client(LocationEngine e, LocationQueue q) {
        try {
            return new JSONObject()
                    .put("app", e.appVersion() == null ? JSONObject.NULL : e.appVersion())
                    .put("profile", core.settings().get(PROFILE))
                    .put("activity", activity(e))
                    .put("permissions", e.permissions())
                    .put("onHomeWifi", e.onWifi((String) core.settings().get(HOME_WIFI)))
                    .put("queueDepth", q.depth())
                    .put("share", JSONObject.NULL);
        } catch (JSONException impossible) {
            throw new IllegalStateException(impossible);
        }
    }

    // ── notices ───────────────────────────────────────────────────────────────

    private void showRefused(String text) {
        if (refusedShown) return;
        refusedShown = true;
        LocalNotices notices = core.services().find(LocalNotices.class);
        try { if (notices != null) notices.post(REFUSED_NOTICE, LocalNotices.GENERAL, "Location not sent", text, REFUSED_LINK); }
        catch (RuntimeException ignored) { }
    }

    private void clearRefused() {
        if (refusedShown) cancelRefused();
    }

    private void cancelRefused() {
        refusedShown = false;
        LocalNotices notices = core.services().find(LocalNotices.class);
        try { if (notices != null) notices.cancel(REFUSED_NOTICE); } catch (RuntimeException ignored) { }
    }

    // ── state ─────────────────────────────────────────────────────────────────

    private synchronized LocationEngine engine() {
        if (engine != null) return engine;
        Object context = core == null ? null : core.shell().context();
        if (context == null) return null;
        try {
            engine = new AndroidLocationEngine((Context) context);
        } catch (LinkageError olderShell) {
            // An installed shell without the location half: nothing to drive.
            core.shell().note("LOCATION", "the installed app has no location half");
            return null;
        }
        return engine;
    }

    private synchronized LocationQueue queueOrNull() {
        if (queue != null) return queue;
        LocationEngine e = engine();
        if (e == null) return null;
        if (stateDir == null) stateDir = PayloadState.dir(core.shell().payloadDir());
        queue = new LocationQueue(new File(stateDir, LocationQueue.DIR), e.installId());
        return queue;
    }

    private JSONObject status() {
        LocationQueue q = queue;
        LocationEngine e = engine;
        String state = state();
        try {
            return Replies.ok()
                    .put("state", state)
                    .put("detail", "refused".equals(state) ? refusal : "")
                    .put("trail", core.settings().get(TRAIL))
                    .put("armed", armed)
                    .put("activity", e == null ? "unknown" : activity(e))
                    .put("waiting", q == null ? 0 : q.depth())
                    .put("batches", q == null ? 0 : q.batches())
                    .put("parked", q == null ? 0 : q.parked())
                    .put("last", lastResult)
                    .put("blocked", blocked)
                    .put("permissions", e == null ? new JSONObject() : e.permissions());
        } catch (JSONException impossible) {
            throw new IllegalStateException(impossible);
        }
    }

    /** The LocationStatus states: off, refused, sending or stopped. */
    private String state() {
        if (!trailSwitchedOn() || !Boolean.TRUE.equals(core.settings().get(TRAIL))) return "off";
        if (!refusal.isEmpty()) return "refused";
        return armed ? "sending" : "stopped";
    }

    private String summary() {
        LocationQueue q = queue;
        int waiting = q == null ? 0 : q.depth();
        return (armed ? "Location is on" : "Location is off") + ", " + waiting + " waiting to send";
    }

    private String inboxToken() {
        try {
            Object shell = core == null ? null : core.shell();
            return shell == null ? "" : ((dev.daysidestation.dayside.api.ShellServices) shell).inboxToken();
        } catch (LinkageError olderShell) {
            return "";
        }
    }

    private static JSONObject readJson(File f) {
        try { return f.isFile() ? new JSONObject(new String(Files.readAllBytes(f.toPath()), StandardCharsets.UTF_8)) : new JSONObject(); }
        catch (IOException | JSONException unreadable) { return new JSONObject(); }
    }
}
