package dev.daysidestation.dayside.cap.mediaservice;

import dev.daysidestation.dayside.core.Replies;
import dev.daysidestation.dayside.core.backend.Http;

import org.json.JSONArray;
import org.json.JSONObject;

import java.util.Iterator;
import java.util.UUID;
import java.util.function.Function;
import java.util.function.Supplier;
import java.util.regex.Pattern;

/**
 * The phone as a remote for a screen's session: which screens there are, what one is
 * playing, and one command to it. The routes are the ones the Media web app's Remote
 * uses (__docs/reference/media/media-app-technical.md §4), so a command from the phone
 * reaches the screen the same way and is attributed the same way ("Paused by Phone").
 *
 * The screen owns its session. Nothing here keeps a copy of it: every answer is what
 * the backend said just now, with its status, so the installed player shows the truth
 * (a screen that is off, a command the screen did not confirm) rather than a guess.
 *
 * A path is built only from a fixed route and a device id that matches ID; a command
 * kind or a queue op outside the fixed lists is refused before anything is sent.
 */
final class ScreenRemote {
    /** A device id as the household registry spells them: office-tv, livingroom-tv. */
    static final Pattern ID = Pattern.compile("[a-z0-9][a-z0-9-]{0,63}");
    /** A browser acting as a screen (/screen/adhoc): its persistent browser identity. */
    static final Pattern BROWSER = Pattern.compile("browser:[A-Za-z0-9_-]{4,64}");
    /** A browser screen is listed while it has reported in within this long (it announces every minute). */
    static final long BROWSER_FRESH_MS = 2 * 60_000;
    private static final Pattern TRANSPORT = Pattern.compile("play|pause|stop|seekAbs|seekRel|skipNext|skipPrev|rate");
    private static final Pattern QUEUE_OP = Pattern.compile("jump|remove|clear|reorder");
    private static final Pattern REPEAT = Pattern.compile("off|one|all");
    private static final Pattern INPUT = Pattern.compile("navigate|select|escape|home");
    /** How the picture meets the screen: fit (whole picture), zoom (fills, edges cropped), fill (stretched). */
    private static final Pattern FIT = Pattern.compile("fit|zoom|fill");
    private static final Pattern DIRECTION = Pattern.compile("up|down|left|right");
    /** The reading actions that take a {@code to}, and their choices (shared/contracts/media/reading.mjs). */
    private static final Pattern PAGE_TURN = Pattern.compile("next|prev"), PAGE_ZOOM = Pattern.compile("in|out|reset"),
            PAGE_FIT = Pattern.compile("page|width"), PAGE_LAYOUT = Pattern.compile("auto|single|double");
    /** A sound-mix channel (shared/contracts/audio-mix/channels.mjs); anything else is a bug here, not a request. */
    static final Pattern MIX_CHANNEL = Pattern.compile("master|video|music|background|effects|games|instrument|voice");
    /** A Move's one id (a UUID), on the hand-off load to the target and the pause to the source, so every surface logs it. */
    static final Pattern MOVE_ID = Pattern.compile("[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}");

    private final Http http;
    private final Function<String, String> url;
    private final Supplier<String> name;
    private final Supplier<String> commandIds;
    private Function<String, String> playingCredential = requestUrl -> "";

    private final java.util.function.LongSupplier clock;

    ScreenRemote(Http http, Function<String, String> url, Supplier<String> name) {
        this(http, url, name, () -> UUID.randomUUID().toString());
    }

    ScreenRemote(Http http, Function<String, String> url, Supplier<String> name, Supplier<String> commandIds) {
        this(http, url, name, commandIds, System::currentTimeMillis);
    }

    ScreenRemote(Http http, Function<String, String> url, Supplier<String> name, Supplier<String> commandIds,
                 java.util.function.LongSupplier clock) {
        this.http = http;
        this.url = url;
        this.name = name;
        this.commandIds = commandIds;
        this.clock = clock;
    }

    /**
     * devices.yml {@code preposition} as "in" or "on", "" when not set. A YAML 1.1 parser makes a
     * bare {@code on} the boolean true, which is "on".
     */
    static String prepositionOf(Object raw) {
        if (Boolean.TRUE.equals(raw)) return "on";
        String w = raw instanceof String ? ((String) raw).trim().toLowerCase(java.util.Locale.ROOT) : "";
        return "in".equals(w) || "on".equals(w) ? w : "";
    }

    /**
     * The screens a session can be controlled on: the registry's devices with content
     * control or a fleet flag, the same rule as the web fleet (fleet/useDevices.js).
     * Only the id, the name, the type, the short name ({@code short_name}, when set) and the
     * preposition ({@code preposition}: "in" or "on", when set) leave here;
     * the registry also holds hosts and auth refs.
     */
    JSONObject screens() throws Exception { return screens(true); }

    JSONObject screens(boolean includeMix) throws Exception {
        Http.Reply r = http.get(url.apply("/api/v1/device/config"));
        if (!r.ok()) throw new MediaApi.Refused("device config", r.status);
        JSONObject devices = new JSONObject(r.body).optJSONObject("devices");
        JSONArray items = new JSONArray();
        if (devices != null) {
            for (Iterator<String> it = devices.keys(); it.hasNext(); ) {
                String id = it.next();
                JSONObject cfg = devices.optJSONObject(id);
                if (cfg == null || !ID.matcher(id).matches()) continue;
                boolean surface = cfg.opt("content_control") instanceof JSONObject || cfg.optBoolean("fleet", false);
                if (!surface) continue;
                String label = cfg.optString("name", "");
                // The registry's device type (shield-tv, speaker, android-tablet) picks the picker's icon.
                String type = cfg.optString("type", "");
                JSONObject item = new JSONObject().put("id", id).put("name", label.isEmpty() ? id : label)
                        .put("type", type.matches("[a-z0-9-]{1,32}") ? type : "");
                // devices.yml short_name: what a chip says ("Piano" for "Piano Tablet"); left out when not set.
                String shortName = cfg.optString("short_name", "").trim();
                if (!shortName.isEmpty()) item.put("shortName", shortName);
                // devices.yml preposition, how the place is said ("in" office, "on" piano); left out when not set.
                String preposition = prepositionOf(cfg.opt("preposition"));
                if (!preposition.isEmpty()) item.put("preposition", preposition);
                items.put(item);
            }
        }
        // Home's screen list, read once: the browsers open as screens, and what home can do to each player.
        JSONArray household = householdScreens();
        addLiveBrowsers(items, household);
        addHomeControls(items, household);
        items = merged(items);
        if (includeMix) addMixAdverts(items);
        return Replies.ok().put("items", items);
    }

    /**
     * Each configured screen's sound-mix advertisement (GET /api/v1/device/<id>/mix's {@code advertisement}:
     * channels, step, locks, phoneVolume), as {@code mix}. Left out where the screen has no mix or it cannot be
     * read: the phone then keeps the volume it had, rather than guessing.
     */
    private void addMixAdverts(JSONArray items) {
        for (int i = 0; i < items.length(); i++) {
            JSONObject item = items.optJSONObject(i);
            String id = item == null ? "" : item.optString("id", "");
            if (!ID.matcher(id).matches()) continue;
            try {
                Http.Reply r = http.get(url.apply("/api/v1/device/" + id + "/mix"));
                if (!r.ok()) continue;
                JSONObject advert = parse(r.body).optJSONObject("advertisement");
                if (advert != null) item.put("mix", advert);
            } catch (Exception unreadable) {
                // The list still answers; this screen keeps its old volume path.
            }
        }
    }

    /**
     * A screen's sound mix as home holds it (GET /api/v1/device/<id>/mix): {status, mix?}. {@code mix} is the
     * whole view (channels with level and muted, locks, step, revision, advertisement) when status is 200; a
     * 404 is a device with no mix. Only a configured screen has one (a browser screen does not).
     */
    JSONObject mix(String device) throws Exception {
        if (device == null || !ID.matcher(device).matches()) throw new IllegalArgumentException("device");
        Http.Reply r = http.get(url.apply("/api/v1/device/" + device + "/mix"));
        JSONObject reply = Replies.ok().put("status", r.status);
        if (r.ok()) {
            JSONObject view = parse(r.body);
            if (view.optJSONObject("channels") != null) reply.put("mix", view);
        } else if (r.status != 404) {
            reply.put("code", parse(r.body).optString("code", ""));
        }
        return reply;
    }

    /** The power kinds home's screen list names (media/screens {@code power}); anything else is no power button. */
    static final Pattern POWER = Pattern.compile("device|screen");

    /** The picture controls home's screen list names ({@code controls}); anything else is not offered. */
    static final Pattern PICTURE_CONTROL = Pattern.compile("fit|fullscreen");

    /**
     * What home can do to each player, as home's own screen list says, never worked out again here:
     * {@code wakeable} (it can turn the screen on before content loads), {@code power} (what the power
     * button toggles: "device" or "screen"; left out for none) and {@code volume} (its hardware level
     * steps). Each is carried only when the list says it; all are left out when the list cannot be
     * read: the phone then calls a player that does not answer "Status unavailable", and shows no power or
     * volume buttons, rather than guessing.
     */
    private static void addHomeControls(JSONArray items, JSONArray screens) throws org.json.JSONException {
        if (screens == null) return;
        java.util.Map<String, JSONObject> said = new java.util.HashMap<>();
        for (int i = 0; i < screens.length(); i++) {
            JSONObject s = screens.optJSONObject(i);
            if (s == null) continue;
            JSONObject controls = new JSONObject();
            if (s.opt("wakeable") instanceof Boolean) controls.put("wakeable", s.getBoolean("wakeable"));
            Object power = s.opt("power");
            if (power instanceof String && POWER.matcher((String) power).matches()) controls.put("power", power);
            if (s.opt("volume") instanceof Boolean) controls.put("volume", s.getBoolean("volume"));
            // The picture controls the remote offers at its top level (fit, fullscreen); other words are dropped.
            JSONArray picture = s.optJSONArray("controls");
            if (picture != null) {
                JSONArray known = new JSONArray();
                for (int j = 0; j < picture.length(); j++) {
                    String word = picture.optString(j, "");
                    if (PICTURE_CONTROL.matcher(word).matches()) known.put(word);
                }
                controls.put("controls", known);
            }
            // What the screen's command handler said it takes (home's `capabilities`): carried as said, never made up.
            JSONObject advertised = capabilitiesOf(s.optJSONObject("capabilities"));
            if (advertised != null) controls.put("capabilities", advertised);
            // The older ids that now mean this screen, in the form the phone knows a screen by.
            JSONArray older = s.optJSONArray("aliases"), aliases = new JSONArray();
            for (int j = 0; older != null && j < older.length(); j++) {
                String was = older.optString(j, "");
                if (was.startsWith("fleet:")) was = was.substring("fleet:".length());
                if (ID.matcher(was).matches() || BROWSER.matcher(was).matches()) aliases.put(was);
            }
            if (aliases.length() > 0) controls.put("aliases", aliases);
            // A configured screen by its fleet id, a browser screen by its own ("browser:<token>").
            String id = s.optString("screenId", "");
            if (s.isNull("screenId")) id = "";
            said.put(id.isEmpty() ? s.optString("id", "") : id, controls);
        }
        for (int i = 0; i < items.length(); i++) {
            JSONObject item = items.optJSONObject(i);
            JSONObject controls = item == null ? null : said.get(item.optString("id"));
            if (controls == null) continue;
            for (java.util.Iterator<String> k = controls.keys(); k.hasNext(); ) {
                String key = k.next();
                item.put(key, controls.get(key));
            }
        }
    }

    /** The list without a row for an id that another row says it now stands for ({@code aliases}): one screen, one row. */
    private static JSONArray merged(JSONArray items) {
        java.util.Set<String> older = new java.util.HashSet<>();
        for (int i = 0; i < items.length(); i++) {
            JSONObject item = items.optJSONObject(i);
            JSONArray aliases = item.optJSONArray("aliases");
            for (int k = 0; aliases != null && k < aliases.length(); k++) {
                if (!aliases.optString(k).equals(item.optString("id"))) older.add(aliases.optString(k));
            }
        }
        JSONArray kept = new JSONArray();
        for (int i = 0; i < items.length(); i++) if (!older.contains(items.optJSONObject(i).optString("id"))) kept.put(items.optJSONObject(i));
        return kept;
    }

    /** The capability groups home's screen list names (shared/contracts/media/capabilities.mjs); others are dropped. */
    static final String[] CAPABILITY_GROUPS = { "transport", "queue", "config", "input", "load", "reading" };

    /**
     * A screen's advertised capabilities as lists of short words, or null when it said none (home's {@code null}) or
     * nothing usable: the phone then keeps its guess from the device type, never an empty set.
     */
    static JSONObject capabilitiesOf(JSONObject raw) throws org.json.JSONException {
        if (raw == null) return null;
        JSONObject out = new JSONObject();
        boolean any = false;
        for (String group : CAPABILITY_GROUPS) {
            JSONArray words = new JSONArray();
            JSONArray said = raw.optJSONArray(group);
            for (int i = 0; said != null && i < said.length(); i++) {
                Object word = said.opt(i);
                if (word instanceof String && !((String) word).isEmpty() && ((String) word).length() <= 64) words.put(word);
            }
            out.put(group, words);
            if (words.length() > 0) any = true;
        }
        return any ? out : null;
    }

    /**
     * A player's shelf, shared by every phone because home keeps it: its pins (household favourites
     * scoped to it) and what was played on it, grouped by show / album / film, newest first.
     * {pinned:[{id, kind, title, thumbnail, type}], played:[{id, kind, title, thumbnail, type, lastContentId}]}.
     * A side that cannot be read is empty; the other still answers.
     */
    JSONObject shelf(String device, int limit) throws Exception {
        String id = checked(device);
        int max = Math.max(1, Math.min(48, limit));
        JSONArray pinned = new JSONArray(), played = new JSONArray();
        Http.Reply p = http.get(url.apply("/api/v1/media/household/favourites?deviceId=" + id));
        if (p.ok()) pinned = new JSONObject(p.body).optJSONArray("items");
        Http.Reply h = http.get(url.apply("/api/v1/media/screens/" + id + "/played-here?limit=" + max));
        if (h.ok()) played = new JSONObject(h.body).optJSONArray("items");
        return Replies.ok().put("pinned", pinned == null ? new JSONArray() : pinned).put("played", played == null ? new JSONArray() : played);
    }

    /** Pins an item to a player, or takes the pin off (the household's own favourite is never touched). */
    JSONObject pin(String device, JSONObject item, boolean on) throws Exception {
        String id = checked(device), contentId = item == null ? "" : item.optString("id", "");
        if (contentId.isEmpty() || contentId.length() > 200) throw new IllegalArgumentException("id");
        Http.Reply r;
        if (on) {
            JSONObject body = new JSONObject().put("id", contentId).put("deviceId", id)
                    .put("kind", "collection".equals(item.optString("kind")) ? "collection" : "item");
            for (String k : new String[] { "title", "thumbnail", "type" }) {
                String v = item.optString(k, "");
                if (!v.isEmpty() && v.length() <= 500) body.put(k, v);
            }
            r = http.postJson(url.apply("/api/v1/media/household/favourites"), body.toString());
        } else {
            r = http.delete(url.apply("/api/v1/media/household/favourites?deviceId=" + id
                    + "&id=" + java.net.URLEncoder.encode(contentId, "UTF-8")));
        }
        if (!r.ok()) throw new MediaApi.Refused("pin", r.status);
        return Replies.ok().put("pinned", on);
    }

    /** Turns a player on (GET /api/v1/device/<id>/on: home runs its power control). {ok, status}. */
    JSONObject wake(String device) throws Exception {
        Http.Reply r = http.get(url.apply("/api/v1/device/" + checked(device) + "/on"));
        return Replies.ok().put("woken", r.ok()).put("status", r.status);
    }

    /**
     * The power button: home turns the player on when it is off and off when it is on, decided there
     * from the player's real state, never here. {@code how} is the screen list's {@code power}:
     * "device" is its power control (GET /api/v1/device/<id>/toggle, a TV), "screen" the Dayside app's
     * own display (GET /api/v1/device/<id>/screen/toggle, a tablet). {accepted, status, on?, code?, error?}:
     * {@code on} is the state home turned it to, when it said. Sent once; a timeout is said, not retried.
     */
    JSONObject power(String device, String how) throws Exception {
        if (how == null || !POWER.matcher(how).matches()) throw new IllegalArgumentException("power");
        String path = "/api/v1/device/" + checked(device) + ("screen".equals(how) ? "/screen/toggle" : "/toggle");
        Http.Reply r;
        try {
            r = http.get(url.apply(path));
        } catch (java.net.SocketTimeoutException sentNoAnswer) {
            return Replies.ok().put("status", 0).put("accepted", false).put("code", "no_answer").put("error", "");
        }
        JSONObject answer = parse(r.body);
        // /toggle answers the on/off result with its action; /screen/toggle {screenOn, result}.
        JSONObject inner = answer.optJSONObject("result");
        boolean ok = r.ok() && answer.optBoolean("ok", true) && (inner == null || inner.optBoolean("ok", true));
        JSONObject reply = Replies.ok().put("status", r.status).put("accepted", ok);
        String action = answer.optString("action", "");
        if (action.equals("on") || action.equals("off")) reply.put("on", action.equals("on"));
        else if (answer.opt("screenOn") instanceof Boolean) reply.put("on", answer.getBoolean("screenOn"));
        if (!ok) {
            reply.put("code", answer.optString("code", ""));
            String error = answer.optString("error", inner == null ? "" : inner.optString("error", ""));
            reply.put("error", capped(error));
        }
        return reply;
    }

    /**
     * Vol + / Vol − on a screen whose hardware level home steps (the screen list's {@code volume}): one
     * step from the level the screen reports, under its cap (GET /api/v1/device/<id>/volume/+ or /-).
     * {accepted, status, level?, error?}: {@code level} is the 0-100 level it was set to.
     */
    JSONObject volumeStep(String device, boolean up) throws Exception {
        String path = "/api/v1/device/" + checked(device) + "/volume/" + (up ? "+" : "-");
        Http.Reply r;
        try {
            r = http.get(url.apply(path));
        } catch (java.net.SocketTimeoutException sentNoAnswer) {
            return Replies.ok().put("status", 0).put("accepted", false).put("code", "no_answer").put("error", "");
        }
        JSONObject answer = parse(r.body);
        boolean ok = r.ok() && answer.optBoolean("ok", false);
        JSONObject reply = Replies.ok().put("status", r.status).put("accepted", ok);
        if (ok && answer.has("level") && !Double.isNaN(answer.optDouble("level", Double.NaN))) {
            reply.put("level", (int) Math.max(0, Math.min(100, Math.round(answer.getDouble("level")))));
        }
        if (!ok) reply.put("error", capped(answer.optString("error", "")));
        return reply;
    }

    /**
     * The household's own hardware and services (not screens or speakers) and their state,
     * as the backend's fleet status gives it: {members:[{id, name, kind, state, lastSeenAt,
     * detail, keepalive}]}. The phone's Devices tab (Other) shows it.
     */
    JSONObject fleet() throws Exception {
        Http.Reply r = http.get(url.apply("/api/v1/fleet/status"));
        if (!r.ok()) throw new MediaApi.Refused("fleet status", r.status);
        JSONObject body = new JSONObject(r.body);
        return Replies.ok().put("members", body.optJSONArray("members") == null ? new JSONArray() : body.getJSONArray("members"))
                .put("watchingSince", body.optString("watchingSince", ""));
    }

    /**
     * One fleet member's drill-down (GET /api/v1/fleet/<id>?q=&hours=): its row, what it is
     * ({label, value} pairs) and its newest log events, narrowed by the words in {@code q}.
     */
    JSONObject fleetMember(String id, String q, int hours) throws Exception {
        if (id == null || !id.matches("[A-Za-z0-9_.-]{1,64}")) return Replies.err("bad_id");
        String path = "/api/v1/fleet/" + id + "?hours=" + Math.max(1, Math.min(168, hours))
                + (q == null || q.trim().isEmpty() ? "" : "&q=" + java.net.URLEncoder.encode(q.trim(), "UTF-8"));
        Http.Reply r = http.get(url.apply(path));
        if (!r.ok()) throw new MediaApi.Refused("fleet member", r.status);
        JSONObject body = new JSONObject(r.body);
        return Replies.ok().put("member", body.optJSONObject("member"))
                .put("info", body.optJSONArray("info") == null ? new JSONArray() : body.getJSONArray("info"))
                .put("logs", body.optJSONObject("logs") == null ? new JSONObject() : body.getJSONObject("logs"));
    }

    /**
     * The screen list without this device itself: a phone that is a Play-on target for the
     * web (its own inbox) is never offered to itself, as a target or as a remote.
     */
    static JSONObject without(JSONObject reply, String... self) throws Exception {
        JSONArray items = reply.optJSONArray("items"), kept = new JSONArray();
        java.util.Set<String> mine = new java.util.HashSet<>(java.util.Arrays.asList(self));
        for (int i = 0; items != null && i < items.length(); i++) {
            JSONObject s = items.optJSONObject(i);
            if (s != null && !mine.contains(s.optString("id"))) kept.put(s);
        }
        return reply.put("items", kept);
    }

    /**
     * Browsers open as a screen right now (/screen/adhoc, e.g. Charades on a laptop),
     * from the household screen list: a browser screen seen within BROWSER_FRESH_MS, or
     * reported online. Type "browser". When the list cannot be read the configured
     * screens still answer.
     */
    /** Home's screen list (GET /api/v1/media/screens), or null when it cannot be read. */
    private JSONArray householdScreens() {
        try {
            Http.Reply r = http.get(url.apply("/api/v1/media/screens"));
            return r.ok() ? new JSONObject(r.body).optJSONArray("screens") : null;
        } catch (Exception listUnavailable) {
            return null;
        }
    }

    private void addLiveBrowsers(JSONArray items, JSONArray screens) {
        if (screens == null) return;
        try {
            long now = clock.getAsLong();
            for (int i = 0; screens != null && i < screens.length(); i++) {
                JSONObject sc = screens.optJSONObject(i);
                if (sc == null) continue;
                String id = sc.optString("id", "");
                if (!BROWSER.matcher(id).matches()) continue;
                boolean live = sc.optBoolean("online", false) || recent(sc.optString("lastSeen", ""), now);
                if (!live) continue;
                String label = sc.optString("name", "").trim();
                items.put(new JSONObject().put("id", id).put("name", label.isEmpty() ? "Browser" : label).put("type", "browser"));
            }
        } catch (Exception listUnavailable) {
            // The configured screens are still the answer.
        }
    }

    private static boolean recent(String iso, long now) {
        if (iso == null || iso.isEmpty()) return false;
        try {
            long at = java.time.OffsetDateTime.parse(iso).toInstant().toEpochMilli();
            return now - at <= BROWSER_FRESH_MS && at - now <= BROWSER_FRESH_MS;
        } catch (Exception notIso) {
            return false;
        }
    }

    /**
     * The players playing now (GET /api/v1/device/playing): {ok, devices:[id…]}, from home's cache
     * of each player's last state in one call, for the Devices tab's count. A home without the
     * call (404, 501) answers an empty list.
     */
    JSONObject playing() throws Exception {
        JSONArray ids = null;
        Exception legacyFailure = null;
        try {
            String requestUrl = url.apply("/api/v1/device/playing");
            String credential = playingCredential.apply(requestUrl);
            Http.Reply r = credential == null || credential.isEmpty() ? http.get(requestUrl)
                    : http.get(requestUrl, java.util.Collections.singletonMap("Authorization", "Bearer " + credential));
            if (!r.ok() && r.status != 404 && r.status != 501) throw new MediaApi.Refused("playing", r.status);
            if (r.ok()) ids = parse(r.body).optJSONArray("devices");
        } catch (Exception unavailable) {
            legacyFailure = unavailable;
        }
        JSONObject reply = Replies.ok().put("devices", ids == null ? new JSONArray() : ids);
        try {
            Http.Reply fleet = activityRead("", "/activities?version=1");
            if (fleet.ok()) {
                JSONArray pages = new JSONObject(fleet.body).getJSONArray("devices");
                JSONObject labels = new JSONObject(), cards = new JSONObject();
                for (int i = 0; i < pages.length(); i++) {
                    JSONObject page = pages.optJSONObject(i);
                    if (page == null || !(page.opt("deviceId") instanceof String)) continue;
                    String id = page.getString("deviceId");
                    DeviceActivities doing = DeviceActivities.read(page);
                    String label = doing.summary();
                    if (label.isEmpty() || id.equals(self.get()) || id.equals(activityDevice.get())
                            || !(ID.matcher(id).matches() || BROWSER.matcher(id).matches())) continue;
                    labels.put(id,label);
                    JSONObject card = doing.card();
                    if (card == null) continue;
                    String shown = picture(card.optString("picture"));
                    if (shown == null) card.remove("picture"); else card.put("picture",shown);
                    cards.put(id,card);
                }
                reply.put("activities",labels).put("cards",cards);
            }
        } catch (Exception unavailable) { /* Legacy badge remains available. */ }
        if (legacyFailure != null && !reply.has("activities")) throw legacyFailure;
        return reply;
    }

    /** This phone as home's fleet names it, left out of what the other devices are doing. */
    private Supplier<String> activityDevice = () -> null;

    ScreenRemote withActivities(Supplier<String> device) {
        activityDevice = device;
        return this;
    }

    /** Which sign-in a read of an address goes out with (OwnerCookie). */
    private Function<String, Integer> signIn = address -> 0;

    ScreenRemote withSignIn(Function<String, Integer> mark) {
        signIn = mark;
        return this;
    }

    /** Home's own 403: a bare "Forbidden", or a code of its own. A page from something between here and home is not one. */
    static boolean forbidden(Http.Reply reply) {
        return reply.status == 403 && ("Forbidden".equals(reply.body == null ? "" : reply.body.trim())
                || !PlayInbox.reasonOf(reply.body).isEmpty());
    }

    /** A device nobody asked about for this long was left. Coming back to it asks home once more. */
    static final long LEFT_MS = 60_000;

    /** Home's no to this person about one device ("" is the whole list), and when it was last wanted. */
    private static final class Denied {
        final int as;
        volatile long wantedAt;
        Denied(int as, long wantedAt) {
            this.as = as;
            this.wantedAt = wantedAt;
        }
    }

    private final java.util.Map<String, Denied> denied = new java.util.concurrent.ConcurrentHashMap<>();

    /**
     * Read as the phone's owner: a request with no Authorization of its own carries their session (BackendHttp).
     * Home's 403 belongs to that person and that device, so it stands without asking again until the sign-in
     * changes, or the person comes back after {@link #LEFT_MS}.
     */
    private Http.Reply activityRead(String device, String path) throws Exception {
        String address = url.apply("/api/v1/device" + path);
        int as = signIn.apply(address);
        long now = clock.getAsLong();
        Denied no = denied.get(device);
        if (no != null && no.as == as && now - no.wantedAt < LEFT_MS) {
            no.wantedAt = now;
            return new Http.Reply(403, "Forbidden");
        }
        Http.Reply reply = http.get(address);
        if (forbidden(reply)) denied.put(device, new Denied(as, clock.getAsLong()));
        else denied.remove(device);
        return reply;
    }

    JSONObject detail(String device) throws Exception {
        DeviceActivities result = activities(device);
        if (result == null) return Replies.ok();
        long now = clock.getAsLong();
        return Replies.ok().put("lines",result.lines(now)).put("expiresAt",result.measurementsExpireAt(now));
    }

    /** Everything one device says it is doing, all its pages at one revision; null when it could not be read. */
    private DeviceActivities activities(String device) throws Exception {
        try {
            Read read = read(device, null);
            return read == null ? null : read.doing;
        } catch (MediaApi.Refused no) {
            return null;
        }
    }

    /** One device's activities and the revision they are of. */
    private static final class Read {
        final long revision;
        final DeviceActivities doing;
        Read(long revision, DeviceActivities doing) {
            this.revision = revision;
            this.doing = doing;
        }
    }

    /**
     * The same after {@code last}: home answers when its revision changes, or after five seconds with the same one,
     * which is {@code last} again. Null when it could not be read; home saying no (401, 403, 404) is thrown.
     */
    private Read read(String device, Read last) throws Exception {
        String path = "/" + checked(device) + "/activities?version=1";
        for (int attempt = 0; attempt < 2; attempt++) {
            Http.Reply summary = activityRead(device, path + (last == null || attempt > 0 ? "" : "&since=" + last.revision));
            refuse(summary.status);
            if (!summary.ok()) break;
            long revision = new JSONObject(summary.body).getLong("revision");
            if (last != null && revision == last.revision) return last;
            JSONArray rows = new JSONArray();
            String cursor = "";
            java.util.Set<String> seen = new java.util.HashSet<>();
            while (seen.add(cursor)) {
                // The first page says which revision it is of, so a screen that changes all the time is read in one try.
                Http.Reply answer = activityRead(device, path + "&view=detail"
                        + (cursor.isEmpty() ? "" : "&revision=" + revision + "&cursor=" + ContentPath.encode(cursor)));
                if (answer.status == 409) break;
                refuse(answer.status);
                if (!answer.ok()) return null;
                JSONObject page = new JSONObject(answer.body);
                if (cursor.isEmpty()) revision = page.getLong("revision");
                if (page.getLong("revision") != revision || !device.equals(page.getString("deviceId"))
                        || page.getInt("version") != 1) return null;
                JSONArray next = page.getJSONArray("activities");
                for (int i = 0; i < next.length(); i++) rows.put(next.opt(i));
                cursor = page.optString("cursor","");
                if (cursor.isEmpty()) return new Read(revision, DeviceActivities.read(page.put("activities",rows)));
            }
        }
        return null;
    }

    /** This phone may not read it, or there is no such device: an answer, where a lost read is none. */
    private static void refuse(int status) throws MediaApi.Refused {
        if (status == 401 || status == 403 || status == 404) throw new MediaApi.Refused("activities", status);
    }

    /**
     * What a screen's remote knows of its activities beside its session: which document is open, and what may be done.
     * An answer stands this long after the first lost read (no answer, or a 5xx), so one does not take the remote's
     * face away; a refusal ends it at once. After either the next read waits {@link #UNREAD_MS}.
     */
    static final long KEPT_MS = 15_000, UNREAD_MS = 10_000;

    private static final class Followed {
        final Read read;
        /** When {@code read} was read, or the first loss since. */
        final long at, nextAt;
        final boolean lost;
        Followed(Read read, long at, long nextAt, boolean lost) {
            this.read = read;
            this.at = at;
            this.nextAt = nextAt;
            this.lost = lost;
        }
    }

    private final java.util.Map<String, Followed> followed = new java.util.concurrent.ConcurrentHashMap<>();
    private final java.util.Set<String> following = java.util.concurrent.ConcurrentHashMap.newKeySet();
    private java.util.concurrent.Executor aside = task -> {
        Thread t = new Thread(task, "activity-follow");
        t.setDaemon(true);
        t.start();
    };

    ScreenRemote withAside(java.util.concurrent.Executor runner) {
        aside = runner;
        return this;
    }

    /**
     * Puts the open document (its {@code reading}: only the activities say it) and the {@code actions} of what plays on the snapshot. The remote
     * reads its session every second, and each read keeps one wait for the next change going beside it, so a page
     * turned on the screen shows here at once. The session never waits for it.
     */
    private void addActivities(String device, JSONObject snapshot) throws Exception {
        Followed known = followed.get(device);
        long now = clock.getAsLong();
        boolean fresh = known != null && known.read != null && now - known.at < KEPT_MS;
        if ((known == null || now >= known.nextAt) && following.add(device)) {
            // After a pause (the remote was closed) nothing is waited for: what is on now is read at once.
            Read last = fresh ? known.read : null;
            aside.execute(() -> {
                try {
                    Read read = null, kept = last;
                    try { read = read(device, last); }
                    catch (MediaApi.Refused no) { kept = null; }
                    catch (Exception unread) { /* asked again below; what was known stands for a while */ }
                    long at = clock.getAsLong();
                    followed.put(device, read != null ? new Followed(read, at, at, false)
                            : new Followed(kept, known != null && known.lost ? known.at : at, at + UNREAD_MS, true));
                } finally {
                    following.remove(device);
                }
            });
        }
        if (!fresh) return;
        JSONObject document = known.read.doing.document();
        if (document != null) {
            snapshot.put("reading", document);
            // Its cover, where the item's picture is drawn from. The session's own is the library's small one.
            JSONObject item = snapshot.optJSONObject("currentItem");
            String cover = picture(document.optString("cover", ""));
            document.remove("cover");
            if (item == null) {
                // No player holds it: its title and picture all the same, with nothing of a player's to press.
                item = new JSONObject().put("contentId", document.getString("contentId")).put("title", document.optString("title"));
                snapshot.put("currentItem", item).put("actions", new JSONArray());
            }
            if (cover != null && document.optString("contentId").equals(item.optString("contentId"))) item.put("thumbnail", cover);
        }
        JSONArray playback = known.read.doing.playbackActions(snapshot.optString("sessionId", ""));
        if (playback != null) snapshot.put("actions", playback);
        else if (document != null && snapshot.optJSONObject("currentItem") != null && document.optString("contentId")
                .equals(snapshot.optJSONObject("currentItem").optString("contentId"))) {
            // The session's own item is the open document: nothing of a player's to press.
            snapshot.put("actions", new JSONArray());
        }
    }

    private DeviceActivities doingOn(String device) {
        Followed known = followed.get(device);
        return known == null || known.read == null || clock.getAsLong() - known.at >= KEPT_MS ? null : known.read.doing;
    }

    /** The screens of a device with several, in one line, from the last read {@link #addActivities} may still use. */
    private String screensOf(String device) {
        DeviceActivities doing = doingOn(device);
        return doing == null || doing.stale ? "" : doing.screens;
    }

    /**
     * What the screen is doing now. status is the backend's: 200 with a snapshot (also for a document open with
     * nothing playing), 204 idle, 503 off (the last snapshot it sent, and when), 404 not heard from since the
     * backend started.
     */
    JSONObject session(String device) throws Exception {
        Http.Reply r = http.get(url.apply(base(device) + "?view=remote"));
        JSONObject reply = Replies.ok().put("status", r.status);
        if (r.status == 200) {
            JSONObject snapshot = forShell(new JSONObject(r.body));
            addActivities(device, snapshot);
            reply.put("snapshot", snapshot);
        } else if (r.status == 204) {
            // Nothing plays, and a document may still be open: only the activities say so.
            JSONObject snapshot = new JSONObject().put("state", "idle");
            addActivities(device, snapshot);
            if (snapshot.has("reading")) reply.put("status", 200).put("snapshot", snapshot);
        } else if (r.status == 503 && parse(r.body).optBoolean("offline", false)) {
            JSONObject off = parse(r.body);
            if (off.optJSONObject("lastKnown") != null) reply.put("snapshot", forShell(off.getJSONObject("lastKnown")));
            reply.put("lastSeenAt", off.optString("lastSeenAt", ""));
        } else if (r.status >= 500) {
            // The backend failed (or its sessions are not set up: a 503 without "offline").
            // Not the screen being off: the installed player keeps its last answer for a while.
            // `backendStatus` keeps the raw answer, and `restarting` marks the proxy's 502/503/504 a deploy
            // restart gives, so the log can tell "backend restarting" from a server error.
            reply.put("status", 500);
            reply.put("backendStatus", r.status);
            if (r.status == 502 || r.status == 503 || r.status == 504) reply.put("restarting", true);
        } else if (r.status != 404) {
            throw new MediaApi.Refused("device session", r.status);
        }
        String screens = r.status == 200 || r.status == 204 ? screensOf(device) : "";
        if (!screens.isEmpty()) reply.put("screens", screens);
        DeviceActivities doing = r.status == 200 || r.status == 204 ? doingOn(device) : null;
        // Nothing of a player's, and still in use: a lesson at the piano, a workout. In the words of the device's card.
        String open = doing == null || doing.stale || reply.has("snapshot") ? "" : doing.summary();
        if (!open.isEmpty()) reply.put("doing", open);
        JSONObject controls = doing == null ? null : doing.controls();
        if (controls != null) reply.put("controls", controls);
        return reply;
    }

    /**
     * One command. The backend answers when the screen has acked it (200), or says it
     * is off or a duplicate (409), or that the screen refused or did not answer in 5 s
     * (502). Each is handed back with the backend's code, never retried here: a retry
     * would be a second command.
     */
    JSONObject command(JSONObject request) throws Exception {
        String device = request.optString("device", "");
        String kind = request.optString("command", "");
        String commandId = commandIds.get();
        if (kind.equals("load") && request.has("speakerDispatchId")) {
            // The shell remembers this attempt before sending it, including across rotation.
            commandId = request.optString("speakerDispatchId", "");
            if (!device.startsWith("speaker-") || !MOVE_ID.matcher(commandId).matches())
                throw new IllegalArgumentException("speakerDispatchId");
        }
        JSONObject body = new JSONObject().put("commandId", commandId);
        String path;
        boolean put = false;
        if (kind.equals("load")) return load(device, request, commandId);
        switch (kind) {
            case "transport": {
                String action = request.optString("action", "");
                if (!TRANSPORT.matcher(action).matches()) throw new IllegalArgumentException("transport action");
                body.put("action", action);
                if (action.startsWith("seek")) body.put("value", finite(request, "value"));
                // Playback speed: 0.5 to 3 in steps of 0.05 (the phone's scale, SpeedScale; the screen takes 0.25 to 4 and home's
                // settings 0.5 to 3); anything else is a bug here, not a request. Phone 386: this said 2.0.
                if (action.equals("rate")) {
                    double rate = finite(request, "value");
                    if (rate < 0.5 || rate > 3.0 || Math.abs(rate * 20 - Math.round(rate * 20)) > 1e-6) throw new IllegalArgumentException("rate");
                    body.put("value", rate);
                }
                // Play anyway: a play may ask home to lift the workout's lock. The screen lifts it only for a fingerprint at its own reader.
                String override = request.optString("override", "");
                if (!override.isEmpty()) {
                    if (!action.equals("play") || !override.equals("governance")) throw new IllegalArgumentException("override");
                    body.put("override", override);
                }
                path = "/transport";
                body.put("origin", origin());
                // A Move's pause of its source: its id and where it goes (shared/contracts/media/move.mjs).
                for (java.util.Map.Entry<String, String> k : moveKeys(request, "moveTo", "moveToName").entrySet()) body.put(k.getKey(), k.getValue());
                break;
            }
            case "queue": {
                // queueOp, not op: op is the port's own key ("screen-command").
                String op = request.optString("queueOp", "");
                if (!QUEUE_OP.matcher(op).matches()) throw new IllegalArgumentException("queue op");
                if (op.equals("jump") || op.equals("remove")) {
                    String item = request.optString("queueItemId", "");
                    if (item.isEmpty() || item.length() > 128) throw new IllegalArgumentException("queueItemId");
                    body.put("queueItemId", item);
                } else if (op.equals("reorder")) {
                    // The whole new order by queueItemId: the router takes ids, not indices.
                    JSONArray order = request.getJSONArray("items");
                    JSONArray ids = new JSONArray();
                    for (int i = 0; i < order.length(); i++) {
                        String id = order.getString(i);
                        if (id.isEmpty() || id.length() > 128) throw new IllegalArgumentException("queueItemId");
                        ids.put(id);
                    }
                    if (ids.length() == 0 || ids.length() > 500) throw new IllegalArgumentException("items");
                    body.put("items", ids);
                }
                path = "/queue/" + op;
                body.put("origin", origin());
                break;
            }
            case "shuffle":
                body.put("enabled", request.getBoolean("enabled"));
                path = "/shuffle";
                put = true;
                break;
            case "repeat": {
                String mode = request.optString("mode", "");
                if (!REPEAT.matcher(mode).matches()) throw new IllegalArgumentException("repeat mode");
                body.put("mode", mode);
                path = "/repeat";
                put = true;
                break;
            }
            case "fit": {
                String mode = request.optString("mode", "");
                if (!FIT.matcher(mode).matches()) throw new IllegalArgumentException("fit mode");
                body.put("mode", mode);
                path = "/fit";
                put = true;
                break;
            }
            case "fullscreen":
                // The screen player's own fullscreen (home's fullscreen setting), on a screen that says it takes it.
                body.put("on", request.getBoolean("on"));
                path = "/fullscreen";
                put = true;
                break;
            case "volume": {
                int level = request.getInt("level");
                if (level < 0 || level > 100) throw new IllegalArgumentException("volume level");
                body.put("level", level);
                path = "/volume";
                put = true;
                break;
            }
            case "mix": {
                // One change to one channel of the screen's sound mix (audio-mix §6b): a step (+1 / -1 on the
                // screen's grid), or a level (0-100), and/or a mute toggle. The screen applies it and acks.
                String channel = request.optString("channel", "");
                if (!MIX_CHANNEL.matcher(channel).matches()) throw new IllegalArgumentException("mix channel");
                body.put("channel", channel);
                boolean any = false;
                if (request.has("step")) {
                    int step = request.getInt("step");
                    if (step != 1 && step != -1) throw new IllegalArgumentException("mix step");
                    body.put("step", step);
                    any = true;
                } else if (request.has("level")) {
                    int level = request.getInt("level");
                    if (level < 0 || level > 100) throw new IllegalArgumentException("mix level");
                    body.put("level", level);
                    any = true;
                }
                if (request.optBoolean("toggleMute", false)) {
                    body.put("toggleMute", true);
                    any = true;
                }
                if (!any) throw new IllegalArgumentException("mix value");
                path = "/mix";
                put = true;
                break;
            }
            case "input": {
                // A D-pad press for a screen: up, down, left, right, OK, Back, and Home (Stop and go home sends it).
                String action = request.optString("action", "");
                if (!INPUT.matcher(action).matches()) throw new IllegalArgumentException("input action");
                body.put("action", action);
                if (action.equals("navigate")) {
                    String direction = request.optString("direction", "");
                    if (!DIRECTION.matcher(direction).matches()) throw new IllegalArgumentException("direction");
                    body.put("direction", direction);
                }
                body.put("origin", origin());
                path = "/input";
                break;
            }
            case "reading": {
                // One change to the document open on the screen, its params flat in the body.
                String action = request.optString("action", "");
                body.put("action", action);
                switch (action) {
                    case "turn": body.put("to", choice(request, "to", PAGE_TURN)); break;
                    case "zoom": body.put("to", choice(request, "to", PAGE_ZOOM)); break;
                    case "fit": body.put("to", choice(request, "to", PAGE_FIT)); break;
                    case "layout": body.put("to", choice(request, "to", PAGE_LAYOUT)); break;
                    case "pan": body.put("direction", choice(request, "direction", DIRECTION)); break;
                    case "goTo": {
                        int page = pageNumber(request.opt("page"));
                        if (page < 1) throw new IllegalArgumentException("page");
                        body.put("page", page);
                        break;
                    }
                    case "view": {
                        // The exact part of the open pages to show (reading.mjs): held inside what the contract takes.
                        int page = pageNumber(request.opt("page"));
                        if (page < 1) throw new IllegalArgumentException("page");
                        body.put("page", page).put("zoom", between(request, "zoom", 1, 4)).put("x", between(request, "x", 0, 1)).put("y", between(request, "y", 0, 1));
                        break;
                    }
                    case "close": break;
                    default: throw new IllegalArgumentException("reading action");
                }
                path = "/reading";
                break;
            }
            case "activity": {
                // One of the controls the app on the screen offers (its activity's `controls`), as it named it.
                for (String key : new String[] { "activityId", "action" }) {
                    String value = request.optString(key, "");
                    if (value.isEmpty()) throw new IllegalArgumentException(key);
                    body.put(key, value);
                }
                if (request.optBoolean("confirmed", false)) body.put("confirmed", true);
                body.put("origin", origin());
                path = "/activity-control";
                break;
            }
            default:
                throw new IllegalArgumentException("command");
        }
        boolean onDevice = kind.equals("input") || kind.equals("reading") || kind.equals("activity");
        String target = url.apply((onDevice ? "/api/v1/device/" + checked(device) : base(device)) + path);
        Http.Reply r;
        try {
            r = put ? http.putJson(target, body.toString()) : http.postJson(target, body.toString());
        } catch (java.net.SocketTimeoutException sentNoAnswer) {
            // Written and not answered in time: the screen may still do it. Said so, not retried.
            return Replies.ok().put("status", 0).put("commandId", commandId).put("accepted", false)
                    .put("code", "no_answer").put("error", "");
        }
        JSONObject answer = parse(r.body);
        JSONObject reply = Replies.ok().put("status", r.status).put("commandId", commandId).put("accepted", r.ok());
        // A mix change answers what it landed on ({channel, level, muted, revision}), so the phone can say it.
        if (r.ok() && kind.equals("mix") && answer.optJSONObject("appliedAs") != null) reply.put("appliedAs", answer.getJSONObject("appliedAs"));
        // What the screen says of a control it did ("The save is still on that screen…").
        if (r.ok() && kind.equals("activity") && !answer.optString("note", "").isEmpty()) reply.put("note", capped(answer.getString("note")));
        if (!r.ok()) {
            reply.put("code", answer.optString("code", ""));
            reply.put("error", capped(answer.optString("error", "")));
            words(answer, reply);
        }
        return reply;
    }

    /** The request's moveId ("" for none); anything but a lower-case UUID is a bug here, not a request. */
    static String moveId(JSONObject request) {
        String id = request.optString("moveId", "");
        if (id.isEmpty()) return "";
        if (!MOVE_ID.matcher(id).matches()) throw new IllegalArgumentException("moveId");
        return id;
    }

    /** move.mjs's NAME_MAX: a device id or a display name longer than this is dropped. */
    static final int MOVE_NAME_MAX = 80;
    /** An item's title on a Move's load: at most this long, cut, never refused. */
    static final int MOVE_TITLE_MAX = 200;
    /** A thumbnail is a path on home ("/api/v1/…"), at most this long. */
    static final int MOVE_THUMB_MAX = 500;

    /** This phone as a Move's source: its device id (null: not known), set by the capability. */
    private Supplier<String> self = () -> null;

    /** Only fleet discovery's playing request carries this provisioned credential. */
    ScreenRemote withPlayingCredential(Function<String, String> credential) {
        playingCredential = credential;
        return this;
    }

    ScreenRemote withSelf(Supplier<String> deviceId) {
        self = deviceId == null ? () -> null : deviceId;
        return this;
    }

    /**
     * A Move's keys of a request, in order, validated (shared/contracts/media/move.mjs, pickMoveParams): no moveId,
     * none at all; a malformed moveId is refused (a bug here); any other key that is not usable is dropped alone, as
     * the contract drops it, and the command still runs. {@code moveFrom} / {@code moveFromName} left out are this
     * phone (its device id and the name a screen's notes use). Keys: moveFrom and moveTo (a device id), moveFromName
     * and moveToName (at most 80 characters, no control characters), title (cut at 200), thumbnail (a path on home,
     * or home's own URL made a path; anything else is dropped: a local file or another host never leaves).
     */
    java.util.LinkedHashMap<String, String> moveKeys(JSONObject request, String... keys) {
        java.util.LinkedHashMap<String, String> out = new java.util.LinkedHashMap<>();
        String id = moveId(request);
        if (id.isEmpty()) return out;
        out.put("moveId", id);
        for (String key : keys) {
            String v = request.optString(key, "").trim();
            if (v.isEmpty() && key.equals("moveFrom")) v = nz(self.get()).trim();
            if (v.isEmpty() && key.equals("moveFromName") && !request.has("moveFrom")) v = nz(name.get()).trim();
            String ok;
            switch (key) {
                case "moveFrom": case "moveTo":
                    ok = v.length() <= MOVE_NAME_MAX && (ID.matcher(v).matches() || BROWSER.matcher(v).matches()) ? v : "";
                    break;
                case "moveFromName": case "moveToName":
                    ok = v.length() <= MOVE_NAME_MAX && plain(v) ? v : "";
                    break;
                case "title":
                    ok = plain(v) ? (v.length() > MOVE_TITLE_MAX ? v.substring(0, MOVE_TITLE_MAX).trim() : v) : "";
                    break;
                case "thumbnail":
                    ok = homePath(v);
                    break;
                default:
                    throw new IllegalArgumentException(key);
            }
            if (!ok.isEmpty()) out.put(key, ok);
        }
        return out;
    }

    /** No control characters (a name or title goes on a card as text). */
    private static boolean plain(String v) {
        for (int i = 0; i < v.length(); i++) if (Character.isISOControl(v.charAt(i))) return false;
        return true;
    }

    /** A thumbnail as a path on home: "/api/v1/…", or home's own URL with its origin cut; "" for anything else. */
    private String homePath(String v) {
        if (v.isEmpty()) return "";
        String root;
        try { root = url.apply("/"); } catch (RuntimeException noBackend) { root = null; }
        if (root != null && root.endsWith("/") && root.length() > 1 && v.startsWith(root)) v = v.substring(root.length() - 1);
        if (!v.startsWith("/api/") || v.length() > MOVE_THUMB_MAX) return "";
        for (int i = 0; i < v.length(); i++) {
            char c = v.charAt(i);
            if (c <= ' ' || c == '#' || c == '\\' || c > '~') return "";
        }
        return v;
    }

    private static String nz(String s) { return s == null ? "" : s; }

    /** A content id the load route takes: a source, a colon, then the source's own id. */
    static final Pattern CONTENT = Pattern.compile("[a-z][a-z0-9_-]{0,31}:[^\\s?&#]{1,200}");

    /**
     * Starts something on a screen, as the web's Play on does: GET /device/<id>/load with
     * play (one item) or queue (a list), never both. A Media press is not replayed later
     * behind the person's back, so the backend's deferred retry is turned off. Waking a
     * screen can take a while; no answer in time is said, not retried.
     */
    private JSONObject load(String device, JSONObject request, String commandId) throws Exception {
        String play = request.optString("play", ""), queue = request.optString("queue", "");
        if (play.isEmpty() == queue.isEmpty()) throw new IllegalArgumentException("play or queue");
        String content = play.isEmpty() ? queue : play;
        if (!CONTENT.matcher(content).matches()) throw new IllegalArgumentException("content");
        StringBuilder q = new StringBuilder(play.isEmpty() ? "queue=" : "play=")
                .append(java.net.URLEncoder.encode(content, "UTF-8"))
                .append("&dispatchId=").append(java.net.URLEncoder.encode(commandId, "UTF-8"))
                .append("&deferredRetry=0");
        if (request.optBoolean("shuffle", false)) q.append("&shuffle=1");
        // "Replace it?": ask home to say what the screen is showing, once, instead of replacing it unasked; replaceOk is the yes.
        if (request.optBoolean("askIfBusy", false)) {
            q.append("&ifBusy=ask");
            if (request.optBoolean("replaceOk", false)) q.append("&replaceOk=1");
        }
        // A list handed off mid-way: the item to start it at (the screen asks /queue with start=).
        String startItem = request.optString("startItem", "");
        if (!queue.isEmpty() && !startItem.isEmpty()) {
            if (!CONTENT.matcher(startItem).matches()) throw new IllegalArgumentException("startItem");
            q.append("&startItem=").append(java.net.URLEncoder.encode(startItem, "UTF-8"));
        }
        // A hand-off's place in that item (or the one item) and the phone's speed: the screen starts there.
        if (request.has("startSeconds")) q.append("&startSeconds=").append(number(request, "startSeconds", 0, 1_000_000));
        // The settings layer's range, as the shell sends it (ScreenCommands.screenSpeed).
        if (request.has("playbackRate")) q.append("&playbackRate=").append(number(request, "playbackRate", 0.5, 3.0));
        // A paused phone: the screen holds the item paused there.
        if (request.optBoolean("paused", false)) q.append("&paused=1");
        // What a Move carries beside the place: the screen's volume it was heard at (0 to 100) and how the picture
        // fit that screen, so it sounds and looks the same where it lands.
        if (request.has("masterVolume")) q.append("&masterVolume=").append(Math.round(Double.parseDouble(number(request, "masterVolume", 0, 100))));
        String fit = request.optString("fit", "");
        if (!fit.isEmpty()) {
            if (!FIT.matcher(fit).matches()) throw new IllegalArgumentException("fit");
            q.append("&fit=").append(fit);
        }
        // A Move replaces the target's queue: the screen's play-now with clearRest drops what it had (its Player reads
        // the item's queue from /queue and replaces its own), never puts the moved item in front of it.
        if (request.optBoolean("replace", false)) q.append("&clearRest=true");
        // A Move's id: the target's screen logs the same id as this phone and the source (the backend passes it on).
        // With its source and the item's title and picture, so the target's card has them at once (move.mjs).
        for (java.util.Map.Entry<String, String> k : moveKeys(request, "moveFrom", "moveFromName", "title", "thumbnail").entrySet())
            q.append('&').append(k.getKey()).append('=').append(java.net.URLEncoder.encode(k.getValue(), "UTF-8"));
        Http.Reply r;
        try {
            r = http.get(url.apply("/api/v1/device/" + checked(device) + "/load?" + q));
        } catch (java.net.SocketTimeoutException sentNoAnswer) {
            return Replies.ok().put("status", 0).put("commandId", commandId).put("accepted", false)
                    .put("code", "no_answer").put("error", "");
        }
        JSONObject answer = parse(r.body);
        boolean ok = r.ok() && answer.optBoolean("ok", true);
        JSONObject reply = Replies.ok().put("status", r.status).put("commandId", commandId).put("accepted", ok);
        if (!ok) {
            reply.put("code", answer.optString("code", answer.optString("failedStep", "")));
            reply.put("error", capped(answer.optString("error", "")));
            words(answer, reply);
            // What a busy screen is showing (SCREEN_BUSY): its title and state, capped; never its content id.
            JSONObject showing = answer.optJSONObject("showing");
            if (showing != null) {
                reply.put("showing", new JSONObject().put("title", capped(showing.optString("title", "")))
                        .put("state", capped(showing.optString("state", ""))));
            }
        }
        return reply;
    }

    /** A number on a request, inside [min, max], written plainly (978.4, 2): anything else is refused. */
    static String number(JSONObject request, String key, double min, double max) {
        Object v = request.opt(key);
        if (!(v instanceof Number)) throw new IllegalArgumentException(key);
        double d = ((Number) v).doubleValue();
        if (!Double.isFinite(d) || d < min || d > max) throw new IllegalArgumentException(key);
        return java.math.BigDecimal.valueOf(d).stripTrailingZeros().toPlainString();
    }

    /**
     * The backend's own words on a refusal: its {@code message} and, for a load, the {@code refusal} code
     * ("UNSUPPORTED" says why in a sentence; a hub speaker's refused load names its reason). Strings only,
     * capped, so a body never puts anything else on the reply.
     */
    static void words(JSONObject answer, JSONObject reply) throws Exception {
        for (String key : new String[] {"message", "refusal"}) {
            Object v = answer.opt(key);
            if (v instanceof String && !((String) v).isEmpty()) reply.put(key, capped((String) v));
        }
    }

    /** Longest backend string carried on a reply. */
    static final int WORDS_MAX = 200;

    static String capped(String s) {
        return s == null ? "" : s.length() > WORDS_MAX ? s.substring(0, WORDS_MAX) : s;
    }

    /**
     * A snapshot as the installed player reads it: its artwork, and what home says each item is ({@link #media}).
     * Its thumbnails are backend paths ("/api/v1/display/…"). They become URLs on
     * the backend's own origin here; any other value is dropped, so the installed player
     * never loads an image from somewhere a snapshot named.
     */
    private JSONObject forShell(JSONObject snapshot) throws Exception {
        JSONObject current = snapshot.optJSONObject("currentItem"), queue = snapshot.optJSONObject("queue");
        absolute(current);
        // Its relations stay as home wrote them too: the item's show and season are read there (ShowContext).
        Object relations = current == null ? null : current.opt("relations");
        media(current, false);
        if (relations != null) current.put("relations", relations);
        JSONArray items = queue == null ? null : queue.optJSONArray("items");
        int playing = queue == null ? -1 : queue.optInt("currentIndex", -1);
        for (int i = 0; items != null && i < items.length(); i++) {
            absolute(items.optJSONObject(i));
            // The row playing keeps its relations: a screen may say them there and not on its current item.
            media(items.optJSONObject(i), i != playing);
        }
        // A picture's own music: the songs Now playing goes through with Next (ScreenSnapshot.songs).
        JSONObject meta = snapshot.optJSONObject("meta"), sound = meta == null ? null : meta.optJSONObject("sound");
        JSONArray songs = sound == null ? null : sound.optJSONArray("upcoming");
        for (int i = 0; songs != null && i < songs.length(); i++) {
            absolute(songs.optJSONObject(i));
            media(songs.optJSONObject(i), true);
        }
        // A session that still says the open document is not listened to: the activities do ({@link #addActivities}).
        snapshot.remove("reading");
        return snapshot;
    }

    /** A page number as JSON carries it: a positive whole number; 0 for anything else. */
    private static int pageNumber(Object said) {
        double n = said instanceof Number ? ((Number) said).doubleValue() : 0;
        return n >= 1 && n <= Integer.MAX_VALUE && n == Math.rint(n) ? (int) n : 0;
    }

    /** A number held between two others, to three places. */
    private static double between(JSONObject request, String key, double low, double high) {
        double n = request.optDouble(key);
        if (Double.isNaN(n)) throw new IllegalArgumentException(key);
        return Math.round(Math.max(low, Math.min(high, n)) * 1000) / 1000.0;
    }

    private static String choice(JSONObject request, String key, Pattern allowed) {
        String said = request.optString(key, "");
        if (!allowed.matcher(said).matches()) throw new IllegalArgumentException(key);
        return said;
    }

    /**
     * What home says the item is, as the phone's own queue carries it ({@link MediaBlock#KEY}), in place of the
     * fields home wrote: one mapping for both players. {@code row}: the row form.
     */
    private static void media(JSONObject item, boolean row) throws Exception {
        if (item == null) return;
        JSONObject block = MediaBlock.of(item);
        for (String raw : new String[] { MediaBlock.KEY, "terms", "relations", "art" }) item.remove(raw);
        if (row) block = MediaBlock.asRow(block);
        if (block != null) item.put(MediaBlock.KEY, block);
    }

    private void absolute(JSONObject item) throws Exception {
        if (item == null || !item.has("thumbnail")) return;
        String picture = picture(item.optString("thumbnail", ""));
        if (picture != null) item.put("thumbnail", picture);
        else item.remove("thumbnail");
    }

    /** A picture's path on home as an address; null for any other value. */
    private String picture(String path) {
        return path.startsWith("/") && !path.startsWith("//") ? url.apply(path) : null;
    }

    private JSONObject origin() throws Exception {
        JSONObject origin = new JSONObject().put("kind", "device");
        String label = name.get();
        if (label != null && !label.isEmpty() && label.length() <= 80) origin.put("name", label);
        return origin;
    }

    /** The pages of the magazine open on a screen, for the phone to show them itself. */
    JSONObject documentPages(String contentId) throws Exception { return DocumentPages.read(http, url, contentId); }

    JSONObject startStatus(String device) throws Exception {
        Http.Reply r = http.get(url.apply("/api/v1/device/" + checked(device) + "/start-status"));
        return r.status == 200 ? new JSONObject(r.body) : Replies.ok();
    }

    private static String base(String device) {
        return "/api/v1/device/" + checked(device) + "/session";
    }

    /** The device as a path segment: a fleet id, or a browser screen's id with its colon encoded. */
    private static String checked(String device) {
        if (device != null && BROWSER.matcher(device).matches()) return device.replace(":", "%3A");
        if (device == null || !ID.matcher(device).matches()) throw new IllegalArgumentException("device");
        return device;
    }

    private static double finite(JSONObject request, String key) {
        double value = request.optDouble(key, Double.NaN);
        if (Double.isNaN(value) || Double.isInfinite(value)) throw new IllegalArgumentException(key);
        return value;
    }

    private static JSONObject parse(String body) {
        try { return new JSONObject(body); } catch (Exception notJson) { return new JSONObject(); }
    }
}
