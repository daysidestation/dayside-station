package dev.daysidestation.dayside.cap.nfctap;

import dev.daysidestation.dayside.core.ProofStatement;
import dev.daysidestation.dayside.core.spi.IdentityConfirmation;

import org.json.JSONException;
import org.json.JSONObject;

import java.util.LinkedHashMap;
import java.util.Map;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicReference;
import java.util.function.BooleanSupplier;
import java.util.function.Consumer;
import java.util.function.Supplier;

/**
 * One sticker tap from the shell's TapActivity to home and back, on the activity's thread
 * (the port `nfc`, JSON both ways):
 *
 *   {"op":"tap","uid","lockState","screen"}      -> {"ok":true,"effect":"done"|"unlock","tapId"?}
 *   {"op":"unlocked","tapId"}                    -> {"ok":true,"effect":"done"}
 *   {"op":"unlock-cancelled","tapId"}            -> {"ok":true,"effect":"done"}
 *   {"op":"manager","action":"read"|"save"|"remove"|"run","uid"?,"revision"?,"assignment"?,"confirmed"?,"lockState"}
 *                                                -> manager JSON or {"ok":false,"status"}
 *   {"op":"admin","action":"map"|"remove","uid","contentId"?,"lockState"}
 *                                                -> {"ok":true,"status","admin"?,"message"}
 *
 * On an admin phone home answers a tap `admin` for a tag that is not a sticker, and the call
 * returns {"effect":"admin","uid","admin":{state,uid,note?,mapping?}} for the shell to open the
 * admin screen (nothing is shown here). That screen asks for the "admin" op above, which posts
 * the change and signs a fingerprint's `nfc:admin` statement (the subject names the change).
 *
 * A tap is judged by the lock setting (LockPolicy); "unlock" asks the activity to dismiss
 * the lock screen and send the same tap back as unlocked. Home's answer UNLOCK_REQUIRED
 * (a sticker with `require: unlock`) does the same. A 428 is signed with the biometric key
 * through IdentityConfirmation at STRONG: the `nfc:tap` statement, subject the tapId. Home's
 * card is shown through the Renderer. The call returns once the tap is done, so a
 * fingerprint prompt always has the activity under it.
 *
 * While the person has NFC switched off in the app (setting feature.nfc.on), a tap and a
 * tap back from the lock screen are answered done with nothing sent: `nfc tap ignored:
 * switched off`. A sticker that needs a fingerprint the person switched off shows a card
 * that says where to turn it on.
 *
 * Every tap writes its lock state to the shell log ("NFC" lines): the uid's last four
 * characters, lock, screen, the setting and what was done, so a lock-screen read can be
 * told apart from one that never arrived.
 */
final class TapFlow {
    /** Shows home's card (a PhoneResponse). */
    interface Renderer {
        void show(JSONObject response);
    }

    static final String CONTEXT = "nfc:tap";
    static final String ADMIN_CONTEXT = "nfc:admin";
    static final long PROMPT_WAIT_MS = 130_000L;
    private static final int MAX_PENDING = 16;

    private final TapClient client;
    /** The person's NFC switch, read at each tap. */
    private final BooleanSupplier switchedOn;
    private final Supplier<IdentityConfirmation> identity;
    private final Supplier<String> setting;
    private final Supplier<String> deviceId;
    private final Supplier<String> newTapId;
    private final Supplier<String> signedAt;
    private final Renderer renderer;
    private final Consumer<String> log;
    /** Taps waiting on the lock screen, by tapId: the uid. */
    private final Map<String, String> waitingForUnlock = new LinkedHashMap<String, String>() {
        @Override protected boolean removeEldestEntry(Map.Entry<String, String> eldest) { return size() > MAX_PENDING; }
    };

    TapFlow(TapClient client, BooleanSupplier switchedOn, Supplier<IdentityConfirmation> identity, Supplier<String> setting, Supplier<String> deviceId,
            Supplier<String> newTapId, Supplier<String> signedAt, Renderer renderer, Consumer<String> log) {
        this.client = client;
        this.switchedOn = switchedOn;
        this.identity = identity;
        this.setting = setting;
        this.deviceId = deviceId;
        this.newTapId = newTapId;
        this.signedAt = signedAt;
        this.renderer = renderer;
        this.log = log;
    }

    /** The port's handler. */
    String handle(String requestText) throws JSONException {
        JSONObject in = new JSONObject(requestText);
        String op = in.optString("op", "");
        if ("admin".equals(op) && !switchedOn.getAsBoolean()) {
            log.accept("nfc admin ignored: switched off");
            return new JSONObject().put("ok", true).put("status", "OFF").put("message", "NFC is switched off in the app.").toString();
        }
        if (("tap".equals(op) || "unlocked".equals(op)) && !switchedOn.getAsBoolean()) {
            take(in.optString("tapId", ""));
            log.accept("nfc tap ignored: switched off");
            return done();
        }
        switch (op) {
            case "manager": {
                if (!switchedOn.getAsBoolean()) return TapClient.failure("OFF").toString();
                TagManagerClient manager = manager(in.optString("lockState", "unknown"));
                String uid = in.isNull("uid") ? null : in.optString("uid");
                String revision = in.optString("revision", "");
                switch (in.optString("action")) {
                    case "read": return manager.read(uid).toString();
                    case "save": return manager.save(uid, revision, in.optJSONObject("assignment")).toString();
                    case "remove": return manager.remove(uid, revision).toString();
                    case "run":
                        if (Boolean.TRUE.equals(in.opt("confirmed"))) return manager.run(uid, revision).toString();
                }
                return TapClient.failure("invalid").toString();
            }
            case "tap":
                return tap(in.optString("uid", ""), in.optString("lockState", "unknown"), in.optString("screen", "unknown"));
            case "unlocked": {
                String tapId = in.optString("tapId", "");
                String uid = take(tapId);
                if (uid == null) return done();
                log.accept("tap " + TapClient.tail(uid) + " unlocked, sending");
                return send(uid, tapId, "unlocked", false);
            }
            case "admin":
                if (in.has("trigger") || in.has("personId") || in.has("revision")) return TapClient.failure("invalid").toString();
                return admin(in.optString("action", ""), in.optString("uid", ""), in.isNull("contentId") ? null : in.optString("contentId", null),
                        in.optString("lockState", "unknown"));
            case "unlock-cancelled": {
                String uid = take(in.optString("tapId", ""));
                if (uid != null) log.accept("tap " + TapClient.tail(uid) + " not sent: the lock screen stayed");
                return done();
            }
            default:
                return new JSONObject().put("ok", false).toString();
        }
    }

    private String tap(String uid, String lockState, String screen) throws JSONException {
        if (!uid.matches("[0-9a-f]{2,32}")) return new JSONObject().put("ok", false).toString();
        String whenLocked = setting.get();
        IdentityConfirmation id = identity.get();
        boolean bioReady = id != null && id.availability(IdentityConfirmation.Strength.STRONG) == IdentityConfirmation.Status.CONFIRMED;
        LockPolicy.Action action = LockPolicy.decide(whenLocked, lockState, bioReady);
        String tapId = newTapId.get();
        log.accept("tap " + TapClient.tail(uid) + " lock=" + lockState + " screen=" + screen + " whenLocked=" + whenLocked
                + " -> " + action.name().toLowerCase(java.util.Locale.ROOT));
        switch (action) {
            case UNLOCK_FIRST:
                return askUnlock(uid, tapId);
            case BIOMETRIC_FIRST: {
                IdentityConfirmation.Result r = confirm(id, CONTEXT, null, "Confirm this sticker");
                if (r == null || r.status != IdentityConfirmation.Status.CONFIRMED) {
                    log.accept("tap " + TapClient.tail(uid) + " not sent: fingerprint " + (r == null ? "timed out" : r.status));
                    show(TapClient.card("Not sent", "The fingerprint was not confirmed."));
                    return done();
                }
                return send(uid, tapId, lockState, true);
            }
            default:
                return send(uid, tapId, lockState, true);
        }
    }

    private String send(String uid, String tapId, String lockState, boolean mayAskUnlock) throws JSONException {
        TapClient.Outcome out = client.send(uid, tapId, lockState, (id, challenge) -> prove(CONTEXT, id, "Confirm this sticker", challenge));
        if ("admin".equals(out.status) && out.json != null && out.json.optJSONObject("admin") != null) {
            log.accept("tap " + TapClient.tail(uid) + " -> admin " + out.json.optJSONObject("admin").optString("state"));
            return new JSONObject().put("ok", true).put("effect", "admin").put("uid", uid)
                    .put("admin", client.withAbsoluteArt(out.json.optJSONObject("admin"))).toString();
        }
        if ("UNLOCK_REQUIRED".equals(out.status) && mayAskUnlock && !"unlocked".equals(lockState)) {
            return askUnlock(uid, tapId);
        }
        show(out.response);
        return done();
    }

    /** One change to a tag's mapping, asked by the admin screen (which is on screen, so the phone is unlocked). */
    private String admin(String action, String uid, String contentId, String lockState) throws JSONException {
        if (!uid.matches("[0-9a-f]{2,32}") || !("map".equals(action) || "remove".equals(action))
                || ("map".equals(action) && (contentId == null || contentId.isEmpty()))) {
            return new JSONObject().put("ok", false).toString();
        }
        String requestId = newTapId.get();
        String subject = action + ":" + uid + ":" + ("map".equals(action) ? contentId.trim() : "-") + ":" + requestId;
        log.accept("admin " + action + " " + TapClient.tail(uid) + " lock=" + lockState);
        TapClient.Outcome out = client.admin(action, uid, "map".equals(action) ? contentId.trim() : null, requestId, lockState,
                (rid, challenge) -> prove(ADMIN_CONTEXT, subject, "Confirm this change", challenge));
        JSONObject answer = new JSONObject().put("ok", true).put("status", out.status)
                .put("message", out.response == null ? "" : out.response.optString("title", ""));
        if (out.json != null && out.json.optJSONObject("admin") != null) answer.put("admin", client.withAbsoluteArt(out.json.optJSONObject("admin")));
        return answer.toString();
    }

    TagManagerClient manager(String lockState) {
        return new TagManagerClient(client, newTapId, lockState,
                (subject, challenge) -> prove(ADMIN_CONTEXT, subject, "Confirm this change", challenge),
                (subject, challenge) -> prove(CONTEXT, subject, "Run this trigger", challenge));
    }

    private String askUnlock(String uid, String tapId) throws JSONException {
        synchronized (waitingForUnlock) { waitingForUnlock.put(tapId, uid); }
        return new JSONObject().put("ok", true).put("effect", "unlock").put("tapId", tapId).toString();
    }

    private String take(String tapId) {
        synchronized (waitingForUnlock) { return waitingForUnlock.remove(tapId); }
    }

    /** TapClient.Prover: the statement for this context and subject signed with the biometric key, or null. */
    JSONObject prove(String context, String subject, String reason, JSONObject challenge) {
        IdentityConfirmation id = identity.get();
        if (id == null) {
            log.accept("a sticker needs a fingerprint and this app has no biometric capability");
            return null;
        }
        String keyId = id.keyId(IdentityConfirmation.Strength.STRONG);
        if (keyId == null || id.availability(IdentityConfirmation.Strength.STRONG) != IdentityConfirmation.Status.CONFIRMED) {
            String why = id.unavailableReason(IdentityConfirmation.Strength.STRONG);
            log.accept("a sticker needs a fingerprint: " + why);
            return IdentityConfirmation.SWITCHED_OFF.equals(why) ? TapClient.declined(IdentityConfirmation.SWITCHED_OFF_TEXT + ".") : null;
        }
        String at = signedAt.get();
        String statement = ProofStatement.build(deviceId.get(), keyId, context, subject, ProofStatement.emptyDigest(),
                challenge.optString("nonce"), at);
        IdentityConfirmation.Result r = confirm(id, context, statement, reason);
        if (r != null && IdentityConfirmation.SWITCHED_OFF.equals(r.unavailableReason)) {
            return TapClient.declined(IdentityConfirmation.SWITCHED_OFF_TEXT + ".");
        }
        if (r == null || r.status != IdentityConfirmation.Status.CONFIRMED || r.signature == null) return null;
        try {
            return new JSONObject()
                    .put("keyId", r.keyId)
                    .put("nonceId", challenge.optString("id"))
                    .put("signedAt", at)
                    .put("signature", r.signature);
        } catch (JSONException impossible) {
            throw new IllegalStateException(impossible);
        }
    }

    /** A STRONG confirmation, waited for here: the prompt answers on another thread. Null when it never did. */
    private IdentityConfirmation.Result confirm(IdentityConfirmation id, String context, String statement, String reason) {
        if (id == null) return null;
        IdentityConfirmation.Request req = new IdentityConfirmation.Request();
        req.strength = IdentityConfirmation.Strength.STRONG;
        req.context = context;
        req.reason = reason;
        req.statement = statement;
        AtomicReference<IdentityConfirmation.Result> out = new AtomicReference<>();
        CountDownLatch answered = new CountDownLatch(1);
        id.confirm(req, r -> {
            out.set(r);
            answered.countDown();
        });
        try {
            answered.await(PROMPT_WAIT_MS, TimeUnit.MILLISECONDS);
        } catch (InterruptedException stopped) {
            Thread.currentThread().interrupt();
        }
        return out.get();
    }

    private void show(JSONObject response) {
        try {
            renderer.show(response);
        } catch (RuntimeException failed) {
            log.accept("tap card not shown: " + failed.getClass().getSimpleName());
        }
    }

    private static String done() throws JSONException {
        return new JSONObject().put("ok", true).put("effect", "done").toString();
    }
}
