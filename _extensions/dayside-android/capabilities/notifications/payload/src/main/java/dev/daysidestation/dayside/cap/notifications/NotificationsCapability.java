package dev.daysidestation.dayside.cap.notifications;

import dev.daysidestation.dayside.api.PayloadPort;
import dev.daysidestation.dayside.api.PayloadState;
import dev.daysidestation.dayside.core.Capability;
import dev.daysidestation.dayside.core.CoreContext;
import dev.daysidestation.dayside.core.LinkEffect;
import dev.daysidestation.dayside.core.Requests;
import dev.daysidestation.dayside.core.Router;
import dev.daysidestation.dayside.core.SettingsRegistry;
import dev.daysidestation.dayside.core.SpecialPermissions;
import dev.daysidestation.dayside.core.backend.Backend;
import dev.daysidestation.dayside.core.kiosk.Origins;
import dev.daysidestation.dayside.core.spi.DeviceKeys;
import dev.daysidestation.dayside.core.spi.LinkHandler;
import dev.daysidestation.dayside.core.spi.LinkKeySource;
import dev.daysidestation.dayside.core.spi.LocalNotices;
import dev.daysidestation.dayside.core.spi.LocationStatus;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.File;
import java.util.LinkedHashSet;
import java.util.Set;

/**
 * Receives every link the app is sent and hands it to the capability that owns its
 * kind. A link arrives from the installed link activity through the "links"
 * PayloadPort, or from the control API (POST /link), and both take the same path:
 * parse, check the origin or the install key, dispatch, answer with a LinkEffect.
 *
 * It also posts the app's own local notifications for the other capabilities
 * (LocalNotices). There is no push transport here: household pushes arrive through
 * push-receiver, or the Home Assistant relay. A tap on a local notice is one of this app's own
 * links and takes the path above.
 */
public final class NotificationsCapability implements Capability, LinkKeySource, LocalNotices {
    static final String ORIGINS = "links.origins";
    /** The port the This device page (shell PrivacyActivity) reads and sets the page through. */
    static final String PRIVACY_PORT = "privacy";

    private final RefusalLog refusals = new RefusalLog();
    private final PayloadPort port = PayloadPort.named(PayloadPort.LINKS);
    private final PayloadPort privacyPort = PayloadPort.named(PRIVACY_PORT);
    /** {"op":"get"} answers GET /privacy; {"op":"set","id","on"} answers POST /privacy, with ok false for a refused id. */
    private final PayloadPort.Handler onPrivacy = request -> {
        JSONObject body = new JSONObject(request);
        if ("set".equals(body.optString("op"))) {
            try {
                return setSwitch(body).toString();
            } catch (IllegalArgumentException refused) {
                return new JSONObject().put("ok", false).put("message", refused.getMessage()).toString();
            }
        }
        return privacy().toString();
    };
    private final PayloadPort.Handler onLink = request -> {
        String uri;
        try { uri = new JSONObject(request).optString("uri", ""); }
        catch (Exception notJson) { uri = ""; }
        return handle(uri).body.toString();
    };

    /** The Android side of local notifications, behind an interface so the rest runs in JVM tests. */
    interface NoticeSink {
        void ensureChannels();
        void post(Notice notice);
        void cancel(int androidId);
        /** "granted", "denied", or "unavailable" where there is no notification service. */
        String permission();
    }

    private CoreContext core;
    private Backend backend;
    /**
     * The key in force and the one before it, with when it was replaced (LinkKey). Read from
     * the stored state the first time it is needed, so a link that arrives before start()
     * still has the key before's grace; start() replaces the key when it is a day old.
     */
    private volatile LinkKey.Rotation keys;
    /** How long after a replacement a link under the key before it is still honoured. */
    static final long PREVIOUS_KEY_MS = LinkKey.PREVIOUS_KEY_MS;
    java.util.function.LongSupplier clock = System::currentTimeMillis;
    private volatile NoticeSink sink;

    /** The special permissions' Android side (shell-kit), behind an interface so the doctor runs in JVM tests. */
    interface PermissionPlatform extends PermissionDoctor.Checks {
        /** Calls back each time a window of the app comes on screen. */
        void watchForeground(Runnable onForeground);
        void unwatchForeground();
    }

    private volatile PermissionPlatform permissions;
    private volatile PermissionDoctor doctor;

    public NotificationsCapability() { }

    NotificationsCapability(NoticeSink sink) { this.sink = sink; }

    NotificationsCapability(NoticeSink sink, PermissionPlatform permissions) {
        this.sink = sink;
        this.permissions = permissions;
    }

    /** A link's answer, with the HTTP status the control route gives it. */
    static final class Outcome {
        final int status;
        final JSONObject body;
        Outcome(int status, JSONObject body) { this.status = status; this.body = body; }
    }

    @Override public String name() { return "notifications"; }

    @Override public void register(CoreContext core) {
        this.core = core;
        this.backend = Backend.from(core);
        // Web origins whose links open in the app, beside the backend's own. The link
        // activity's https filter names one host; this is where that host is trusted.
        core.settings().declare(ORIGINS, SettingsRegistry.Type.STRING, "", value -> {
            for (String part : ((String) value).split(",")) {
                if (!part.trim().isEmpty() && Origins.of(part.trim()) == null) {
                    return "must be a comma-separated list of http(s) origins";
                }
            }
            return null;
        });
        // A switch for each special permission whose feature the person may turn off
        // (capability.yml `switch: true`). The capability that owns the feature reads it
        // when the feature is used; the doctor stops asking for the grant while it is off.
        SpecialPermissions special = core.services().find(SpecialPermissions.class);
        if (special != null) {
            for (SpecialPermissions.Entry e : special.all()) {
                if (e.switchable) core.settings().declare(SpecialPermissions.switchKey(e.id), SettingsRegistry.Type.BOOLEAN, true);
            }
        }
        core.settings().onChange(key -> {
            PermissionDoctor d = doctor;
            if (d != null && key.startsWith("feature.")) runDoctor(d);
        });
        core.services().provide(LinkKeySource.class, this);
        core.services().provide(LocalNotices.class, this);
        // dayside://settings: This device, at the top; settings/permission/<id> at
        // one of this build's special permissions, settings/location and settings/keys at
        // those cards. Every setup notice opens one. No key: the page only shows. Any other
        // path or id is refused. Android's own grant screen is the page's button.
        core.services().provide(LinkHandler.class, new LinkHandler() {
            @Override public String kind() { return "settings"; }
            @Override public JSONObject handle(String arg, java.util.Map<String, String> query) throws Exception {
                if (arg.isEmpty() || "location".equals(arg) || "keys".equals(arg)) return LinkEffect.permissions(arg);
                String id = arg.startsWith("permission/") ? arg.substring("permission/".length()) : "";
                SpecialPermissions declared = core.services().find(SpecialPermissions.class);
                SpecialPermissions.Entry entry = declared == null || id.isEmpty() ? null : declared.byId(id);
                if (entry == null) throw new IllegalArgumentException("expected settings, settings/location, settings/keys or settings/permission/<a declared id>");
                return LinkEffect.permissions("permission/" + entry.id);
            }
        });

        // The same path the link activity takes, for the CLI: nothing opens on the
        // device's screen from here unless the handler itself loads a page.
        core.router().route("POST", "/link", req -> {
            Outcome o = handle(Requests.body(req).optString("uri", ""));
            return Router.Response.json(o.status, o.body);
        });

        // The same calls the other capabilities make in process. The answer never holds
        // the link, which can carry the install key.
        core.router().route("POST", "/notify", req -> {
            JSONObject body = Requests.body(req);
            Notice notice = show(str(body, "id"), body.optString("channel", GENERAL), str(body, "title"), str(body, "text"), str(body, "uri"));
            return Router.Response.json(200, new JSONObject().put("ok", true).put("androidId", notice.androidId()));
        });
        core.router().route("POST", "/notify/cancel", req -> {
            String id = str(Requests.body(req), "id");
            if (id.isEmpty()) throw new IllegalArgumentException("body needs 'id'");
            cancel(id);
            return Router.Response.json(200, new JSONObject().put("ok", true));
        });
        core.router().route("GET", "/notify/status", req -> {
            NoticeSink s = sink();
            return Router.Response.json(200, new JSONObject().put("ok", true)
                    .put("permission", s == null ? "unavailable" : s.permission())
                    .put("channels", new JSONArray(java.util.Arrays.asList(Notice.CHANNELS)))
                    .put("specialPermissions", new JSONObject(specialPermissionStates())));
        });

        // The This device page (shell PrivacyActivity, through PRIVACY_PORT): every
        // special permission, what it is for, where its data goes and its switch.
        core.router().route("GET", "/privacy", req -> Router.Response.json(200, privacy()));
        core.router().route("POST", "/privacy", req -> Router.Response.json(200, setSwitch(Requests.body(req))));
    }

    private static String str(JSONObject o, String key) {
        Object v = o.opt(key);
        return v instanceof String ? (String) v : "";
    }

    /**
     * The port needs no Android context, so it is attached in a JVM test of the whole
     * payload too. Nothing here can fail on a bad setting.
     */
    @Override public void start() {
        // The key is made once per install and kept: pinned shortcuts and the widget carry
        // it. The capabilities that build links (one-tap-actions, widgets, quick-input) start
        // after this one and rebuild their surfaces at every start with the key in force.
        synchronized (this) {
            keys = LinkKey.atStart(keyFile(), clock.getAsLong());
        }
        port.attach(onLink);
        privacyPort.attach(onPrivacy);
        startDoctor();
        // A device that refuses a channel must not take the whole payload down with it.
        try {
            NoticeSink s = sink();
            if (s != null) s.ensureChannels();
        } catch (RuntimeException e) {
            core.shell().note("NOTIFY", "could not create channels: " + e.getClass().getSimpleName());
        }
    }

    /** May be called twice. Detaches only this payload's handler: a successor may already be attached. */
    @Override public void stop() {
        port.detach(onLink);
        privacyPort.detach(onPrivacy);
        PermissionPlatform p = permissions;
        if (p != null) {
            try { p.unwatchForeground(); } catch (RuntimeException | LinkageError ignored) { }
        }
    }

    // ── special permissions ───────────────────────────────────────────────────

    /** Null with no Android context, or on an installed shell older than the checks. */
    private PermissionPlatform permissionPlatform() {
        PermissionPlatform p = permissions;
        if (p != null) return p;
        Object context = core.shell().context();
        if (context == null) return null;
        try {
            p = new AndroidPermissionPlatform((android.content.Context) context);
        } catch (LinkageError olderShell) {
            core.shell().note("NOTIFY", "the installed app has no permission checks");
            return null;
        }
        permissions = p;
        return p;
    }

    /** Runs the doctor now and again each time the app comes to the front. Never throws. */
    private void startDoctor() {
        SpecialPermissions declared = core.services().find(SpecialPermissions.class);
        if (declared == null || declared.all().isEmpty()) return;
        PermissionPlatform p = permissionPlatform();
        if (p == null) return;
        PermissionDoctor d = new PermissionDoctor(declared.all(), p, id -> SpecialPermissions.switchedOn(core.settings(), id), this, line -> {
            core.shell().note("NOTIFY", line);
            core.log().add(line);
        });
        doctor = d;
        runDoctor(d);
        try {
            p.watchForeground(() -> {
                // The window callback runs on the main thread; the checks and notices do not need it.
                Thread t = new Thread(() -> runDoctor(d), "Dayside-permissions");
                t.setDaemon(true);
                t.start();
            });
        } catch (RuntimeException | LinkageError olderShell) {
            core.shell().note("NOTIFY", "permission checks run at start only");
        }
    }

    private void runDoctor(PermissionDoctor d) {
        try { d.run(); } catch (RuntimeException broke) {
            core.shell().note("NOTIFY", "permission checks failed: " + broke.getClass().getSimpleName());
        }
    }

    /** id → granted (true, false) or "off", for GET /notify/status; empty before the first run. */
    private java.util.Map<String, Object> specialPermissionStates() {
        PermissionDoctor d = doctor;
        return d == null ? new java.util.LinkedHashMap<>() : d.states();
    }

    // ── This device ────────────────────────────────────────────────────

    /**
     * The page's whole state. "check" names the Android grant (shell-kit
     * SpecialPermissionChecks) the page's Android settings button opens. "granted" is the check asked now (false where it cannot be
     * asked); "on" is the switch, true for an entry without one. "location" is the
     * location capability's state and detail, null where it is not in this build; "keys"
     * the biometric capability's enrolled keys, empty where it is not.
     */
    private JSONObject privacy() throws org.json.JSONException {
        JSONArray entries = new JSONArray();
        SpecialPermissions declared = core.services().find(SpecialPermissions.class);
        PermissionPlatform p = permissionPlatform();
        if (declared != null) {
            for (SpecialPermissions.Entry e : declared.all()) {
                entries.put(new JSONObject()
                        .put("id", e.id).put("check", e.check).put("label", e.label).put("uses", e.uses).put("sendsTo", e.sendsTo)
                        .put("switchable", e.switchable).put("onUse", e.onUse)
                        .put("on", !e.switchable || SpecialPermissions.switchedOn(core.settings(), e.id))
                        .put("granted", granted(p, e.check))
                        .put("capability", e.capability));
            }
        }
        Object location = JSONObject.NULL;
        LocationStatus where = core.services().find(LocationStatus.class);
        if (where != null) {
            try {
                JSONObject s = where.status();
                location = new JSONObject().put("state", s.optString("state", "")).put("detail", s.optString("detail", ""));
            } catch (RuntimeException unreadable) {
                core.shell().note("NOTIFY", "location state unreadable: " + unreadable.getClass().getSimpleName());
            }
        }
        JSONArray keys = new JSONArray();
        DeviceKeys enrolled = core.services().find(DeviceKeys.class);
        if (enrolled != null) {
            try {
                JSONArray k = enrolled.keys();
                if (k != null) keys = k;
            } catch (RuntimeException unreadable) {
                core.shell().note("NOTIFY", "key state unreadable: " + unreadable.getClass().getSimpleName());
            }
        }
        String server;
        try { server = backend.baseUrl(); } catch (IllegalStateException notConfigured) { server = ""; }
        return new JSONObject().put("ok", true).put("server", server).put("entries", entries)
                .put("location", location).put("keys", keys);
    }

    private static boolean granted(PermissionPlatform p, String check) {
        if (p == null) return false;
        try { return p.granted(check); } catch (RuntimeException | LinkageError unknown) { return false; }
    }

    /** {id, on}: turns a switchable entry's feature on or off. IllegalArgumentException (400) for anything else. */
    private JSONObject setSwitch(JSONObject body) throws org.json.JSONException {
        String id = str(body, "id");
        Object on = body.opt("on");
        SpecialPermissions declared = core.services().find(SpecialPermissions.class);
        SpecialPermissions.Entry e = declared == null || id.isEmpty() ? null : declared.byId(id);
        if (e == null) throw new IllegalArgumentException("unknown id");
        if (!e.switchable) throw new IllegalArgumentException(id + " has no switch");
        if (!(on instanceof Boolean)) throw new IllegalArgumentException("body needs 'on' true or false");
        core.settings().set(SpecialPermissions.switchKey(id), on);
        return new JSONObject().put("ok", true).put("on", on);
    }

    // ── LocalNotices ──────────────────────────────────────────────────────────

    /** Null with no Android context (a JVM test of the whole payload): a post then shows nothing. */
    private NoticeSink sink() {
        NoticeSink s = sink;
        if (s == null) {
            Object context = core.shell().context();
            if (context == null) return null;
            s = new AndroidNotices((android.content.Context) context);
            sink = s;
        }
        return s;
    }

    @Override public void post(String id, String channel, String title, String text, String linkUri) {
        show(id, channel, title, text, linkUri);
    }

    @Override public void post(String id, String channel, String title, String text, String linkUri, String actionLabel, String actionUri) {
        Notice notice = Notice.of(id, channel, title, text, linkUri, actionLabel, actionUri, installKey());
        NoticeSink s = sink();
        if (s != null) s.post(notice);
    }

    /**
     * A notice that cannot be described is refused (IllegalArgumentException). One that
     * Android will not show (the owner has not allowed notifications) is not an error:
     * nothing appears, and GET /notify/status says why.
     */
    private Notice show(String id, String channel, String title, String text, String linkUri) {
        Notice notice = Notice.of(id, channel, title, text, linkUri, installKey());
        NoticeSink s = sink();
        if (s != null) s.post(notice);
        return notice;
    }

    @Override public void cancel(String id) {
        NoticeSink s = sink();
        if (s != null && id != null) s.cancel(Notice.androidId(id));
    }

    @Override public String installKey() { return keys().current; }

    /** The keys, read from the stored state (never replaced here) before start() has run. */
    private LinkKey.Rotation keys() {
        LinkKey.Rotation k = keys;
        if (k == null) {
            synchronized (this) {
                if (keys == null) keys = LinkKey.load(keyFile(), clock.getAsLong());
                k = keys;
            }
        }
        return k;
    }

    private File keyFile() { return new File(PayloadState.dir(core.shell().payloadDir()), "link-key"); }

    /** Whether the link carries the key in force, or within a day of its replacement the one before it. */
    private boolean keyed(DeepLink link) {
        LinkKey.Rotation k = keys();
        if (link.presentsKey(k.current)) return true;
        return k.previousHonoured(clock.getAsLong()) && link.presentsKey(k.previous);
    }

    Outcome handle(String uri) {
        try {
            DeepLink link;
            try {
                link = DeepLink.parse(uri, webOrigins());
            } catch (IllegalArgumentException malformed) {
                return refuse(400, "bad_link", malformed.getMessage(), "That link cannot be opened here");
            }
            boolean keyed = keyed(link);
            if (link.needsKey() && !keyed) {
                return refuse(403, "forbidden", "a " + link.kind + " link without this install's key",
                        "That link has expired. Try it again from the app.");
            }
            LinkHandler owner = null;
            for (LinkHandler h : core.services().all(LinkHandler.class)) {
                if (link.kind.equals(h.kind())) { owner = h; break; }
            }
            if (owner == null) return new Outcome(200, LinkEffect.toast("Not available on this device"));
            try {
                JSONObject effect = owner.handle(link.arg, link.handlerQuery(), keyed);
                return new Outcome(200, effect == null ? LinkEffect.none() : effect);
            } catch (IllegalArgumentException unknown) {
                // The handler's reason is its own fixed text about its own configuration.
                return refuse(400, "bad_link", "a " + link.kind + " link was not accepted", "That link cannot be opened here");
            } catch (Exception broke) {
                core.shell().note("LINK", "a " + link.kind + " link failed: " + broke.getClass().getSimpleName());
                return new Outcome(500, LinkEffect.refused("failed", "That did not work"));
            }
        } catch (Exception e) {
            return new Outcome(500, failedEffect());
        }
    }

    private static JSONObject failedEffect() {
        try { return LinkEffect.refused("failed", "That did not work"); }
        catch (Exception e) { return new JSONObject(); }
    }

    /** The reason is fixed text from this capability or the parser; the link itself is never logged. */
    private Outcome refuse(int status, String code, String reason, String shown) throws Exception {
        String line = refusals.line(reason, System.currentTimeMillis());
        if (line != null) {
            core.shell().note("LINK", line);
            core.log().add("link " + line);
        }
        return new Outcome(status, LinkEffect.refused(code, shown));
    }

    private Set<String> webOrigins() {
        Set<String> out = new LinkedHashSet<>(Origins.list((String) core.settings().get(ORIGINS)));
        try {
            out.add(backend.baseUrl());
        } catch (IllegalStateException notConfigured) {
            // No backend, so no site of its own to accept links for.
        }
        return out;
    }
}
