package dev.daysidestation.dayside.cap.pushreceiver;

import dev.daysidestation.dayside.core.ProofStatement;
import dev.daysidestation.dayside.core.spi.IdentityConfirmation;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.util.ArrayList;
import java.util.Iterator;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/**
 * Which decision a press on an approval push makes, and the exact bytes it signs and sends.
 * Pure. The backend's side is RespondToNotificationAction with the approvals' handler: it
 * rebuilds the same statement from the body and checks the terms against the request type.
 *
 *   APPROVAL_<rid>_APPROVE   approve, terms = defaultTerms
 *   APPROVAL_<rid>_P_<id>    approve, terms = that preset's terms, as sent
 *   APPROVAL_<rid>_TERMS     approve, terms from the terms sheet: {"minutes":N} or
 *                            {"until":"end_of_day"}, plus {"scope":item} when offered
 *   APPROVAL_<rid>_DENY      deny, terms null, the typed message (trimmed, at most 200
 *                            characters; required or never sent, per denyMessage)
 *
 * An approval of a high-tier request is always signed with the biometric key: the device key
 * never grants it. A deny is a dismissal and grants nothing, so it is signed with the device key
 * on any tier (no fingerprint prompt); home asks no more of it.
 */
final class ApprovalDecision {
    static final String CONTEXT = "approval:decide";
    static final String END_OF_DAY = "end_of_day";
    static final int MAX_MESSAGE = 200;
    static final String APPROVE = "approve";
    static final String DENY = "deny";

    /** Local refusals: nothing is signed or sent. */
    static final String WRONG_REQUEST = "WRONG_REQUEST";
    static final String UNKNOWN_ACTION = "UNKNOWN_ACTION";
    static final String TERMS_INVALID = "TERMS_INVALID";
    static final String MESSAGE_REQUIRED = "MESSAGE_REQUIRED";
    static final String MESSAGE_TOO_LONG = "MESSAGE_TOO_LONG";

    final String decision;
    /** A JSON object as ProofStatement reads it (Map / List / String / Boolean / Integer), or null. */
    final Map<String, Object> terms;
    final String message;
    /** Null when the choice is good; else one of the refusals above. */
    final String refusal;

    private ApprovalDecision(String decision, Map<String, Object> terms, String message, String refusal) {
        this.decision = decision;
        this.terms = terms;
        this.message = message;
        this.refusal = refusal;
    }

    private static ApprovalDecision refused(String code) { return new ApprovalDecision(null, null, null, code); }

    boolean ok() { return refusal == null; }

    /**
     * The key a decision needs: a deny is always the device key (no prompt); an approval of a
     * high-tier request is STRONG (a fingerprint per decision), of a low one the device key.
     */
    static IdentityConfirmation.Strength strength(ApprovalPrompt prompt, String decision) {
        if (DENY.equals(decision)) return IdentityConfirmation.Strength.DEVICE;
        return prompt.high() ? IdentityConfirmation.Strength.STRONG : IdentityConfirmation.Strength.DEVICE;
    }

    /**
     * @param choice the terms sheet's answer for _TERMS: {"minutes":N} or {"until":"end_of_day"}, and "scope": true
     * @param reply  the typed message for _DENY, or null
     */
    static ApprovalDecision choose(ApprovalPrompt prompt, String actionId, JSONObject choice, String reply) {
        String prefix = prompt.actionPrefix();
        if (actionId == null || !actionId.startsWith("APPROVAL_")) return refused(UNKNOWN_ACTION);
        if (!actionId.startsWith(prefix)) return refused(WRONG_REQUEST);
        String rest = actionId.substring(prefix.length());
        switch (rest) {
            case "APPROVE":
                return approve(prompt.defaultTerms);
            case "TERMS":
                return custom(prompt, choice);
            case "DENY":
                return deny(prompt, reply);
            default:
                if (!rest.startsWith("P_")) return refused(UNKNOWN_ACTION);
                ApprovalPrompt.Preset preset = prompt.preset(rest.substring(2));
                return preset == null ? refused(UNKNOWN_ACTION) : approve(preset.terms);
        }
    }

    private static ApprovalDecision approve(JSONObject terms) {
        Map<String, Object> t = toMap(terms);
        return t == null ? refused(TERMS_INVALID) : new ApprovalDecision(APPROVE, t, null, null);
    }

    private static ApprovalDecision custom(ApprovalPrompt prompt, JSONObject choice) {
        if (choice == null || prompt.custom.isEmpty()) return refused(TERMS_INVALID);
        Map<String, Object> terms = new LinkedHashMap<>();
        boolean hasMinutes = choice.has("minutes") && !choice.isNull("minutes");
        boolean hasUntil = choice.has("until") && !choice.isNull("until");
        if (hasMinutes == hasUntil) return refused(TERMS_INVALID);
        if (hasMinutes) {
            Object m = choice.opt("minutes");
            if (!prompt.custom.contains("minutes") || !(m instanceof Integer)) return refused(TERMS_INVALID);
            int minutes = (Integer) m;
            if (minutes < prompt.minMinutes || minutes > prompt.maxMinutes) return refused(TERMS_INVALID);
            terms.put("minutes", minutes);
        } else {
            if (!prompt.custom.contains("until") || !END_OF_DAY.equals(choice.opt("until"))) return refused(TERMS_INVALID);
            terms.put("until", END_OF_DAY);
        }
        if (choice.optBoolean("scope", false)) {
            if (!prompt.custom.contains("scope") || prompt.item == null) return refused(TERMS_INVALID);
            Map<String, Object> scope = new LinkedHashMap<>();
            scope.put("contentId", prompt.item.optString("contentId"));
            scope.put("label", prompt.item.optString("label").trim());
            terms.put("scope", scope);
        }
        return new ApprovalDecision(APPROVE, terms, null, null);
    }

    private static ApprovalDecision deny(ApprovalPrompt prompt, String reply) {
        String message = reply == null ? "" : reply.trim();
        if (ApprovalPrompt.DENY_OFF.equals(prompt.denyMessage)) return new ApprovalDecision(DENY, null, null, null);
        if (message.length() > MAX_MESSAGE) return refused(MESSAGE_TOO_LONG);
        if (message.isEmpty()) {
            return ApprovalPrompt.DENY_REQUIRED.equals(prompt.denyMessage)
                    ? refused(MESSAGE_REQUIRED) : new ApprovalDecision(DENY, null, null, null);
        }
        return new ApprovalDecision(DENY, null, message, null);
    }

    /** The statement this decision signs. */
    String statement(String deviceId, String keyId, ApprovalPrompt prompt, String signedAt) {
        return ProofStatement.build(deviceId, keyId, CONTEXT, prompt.requestId,
                ProofStatement.digest(decision, terms, message), prompt.nonce, signedAt);
    }

    /** The decision as the body carries it: {decision, terms, message}, absent ones null. */
    JSONObject decisionJson() {
        try {
            return new JSONObject()
                    .put("decision", decision)
                    .put("terms", terms == null ? JSONObject.NULL : toJson(terms))
                    .put("message", message == null ? JSONObject.NULL : message);
        } catch (JSONException impossible) {
            throw new IllegalStateException(impossible);
        }
    }

    /** POST /api/v1/notifications/actions: exactly these keys (the backend refuses any other). */
    JSONObject body(String notificationId, String actionId, String deviceId, JSONObject proof) {
        try {
            return new JSONObject()
                    .put("notificationId", notificationId)
                    .put("actionId", actionId)
                    .put("deviceId", deviceId)
                    .put("decision", decisionJson())
                    .put("proof", proof);
        } catch (JSONException impossible) {
            throw new IllegalStateException(impossible);
        }
    }

    /** A JSON object as canonical JSON reads it; null when it holds something it cannot (a fraction). */
    static Map<String, Object> toMap(JSONObject o) {
        if (o == null) return null;
        Map<String, Object> out = new LinkedHashMap<>();
        Iterator<String> keys = o.keys();
        while (keys.hasNext()) {
            String k = keys.next();
            Object v = value(o.opt(k));
            if (v == INVALID) return null;
            out.put(k, v);
        }
        return out;
    }

    private static final Object INVALID = new Object();

    private static Object value(Object v) {
        if (v == null || v == JSONObject.NULL) return null;
        if (v instanceof String || v instanceof Boolean || v instanceof Integer || v instanceof Long) return v;
        if (v instanceof JSONObject) {
            Map<String, Object> m = toMap((JSONObject) v);
            return m == null ? INVALID : m;
        }
        if (v instanceof JSONArray) {
            JSONArray a = (JSONArray) v;
            List<Object> out = new ArrayList<>();
            for (int i = 0; i < a.length(); i++) {
                Object item = value(a.opt(i));
                if (item == INVALID) return INVALID;
                out.add(item);
            }
            return out;
        }
        return INVALID;
    }

    @SuppressWarnings("unchecked")
    private static Object toJson(Object v) throws JSONException {
        if (v == null) return JSONObject.NULL;
        if (v instanceof Map) {
            JSONObject o = new JSONObject();
            for (Map.Entry<String, Object> e : ((Map<String, Object>) v).entrySet()) o.put(e.getKey(), toJson(e.getValue()));
            return o;
        }
        if (v instanceof List) {
            JSONArray a = new JSONArray();
            for (Object item : (List<Object>) v) a.put(toJson(item));
            return a;
        }
        return v;
    }
}
