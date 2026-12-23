package dev.daysidestation.dayside.cap.pushreceiver;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.util.ArrayList;
import java.util.Collections;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Set;
import java.util.regex.Pattern;

/**
 * The {@code approval} block of an approval push (the approvals capability on the backend,
 * spec 8.4), checked. Pure. An approval push whose block does not check out is shown as an
 * ordinary push without its buttons: nothing on this phone can answer it then.
 *
 *   {"requestId":"apr-…","tier":"low"|"high","nonceId":"c-…","nonce":"<base64url>",
 *    "requiresUnlock":true,"defaultTerms":{"minutes":15},
 *    "presets":[{"id":"15m","label":"15 min","terms":{…}}],
 *    "custom":["minutes","until","scope"],"minutes":{"min":5,"max":60}|null,
 *    "item":{"contentId":"…","label":"…"}|null,"denyMessage":"off"|"optional"|"required",
 *    "expiresAt":"ISO-8601"}
 */
final class ApprovalPrompt {
    static final String CATEGORY = "approval";
    static final String TIER_LOW = "low";
    static final String TIER_HIGH = "high";
    static final String DENY_OFF = "off";
    static final String DENY_OPTIONAL = "optional";
    static final String DENY_REQUIRED = "required";
    static final int MAX_PRESETS = 3;

    private static final Pattern REQUEST_ID = Pattern.compile("apr-[A-Za-z0-9_-]{4,64}");
    private static final Pattern NONCE_ID = Pattern.compile("[A-Za-z0-9_-]{1,64}");
    private static final Pattern NONCE = Pattern.compile("[A-Za-z0-9_-]{16,128}");
    private static final Pattern PRESET_ID = Pattern.compile("[A-Za-z0-9-]{1,32}");
    private static final Set<String> CUSTOM = Collections.unmodifiableSet(new LinkedHashSet<>(java.util.Arrays.asList("minutes", "until", "scope")));

    static final class Preset {
        final String id;
        final String label;
        final JSONObject terms;

        Preset(String id, String label, JSONObject terms) {
            this.id = id;
            this.label = label;
            this.terms = terms;
        }
    }

    final JSONObject raw;
    final String requestId;
    final String tier;
    final String nonceId;
    final String nonce;
    final boolean requiresUnlock;
    final JSONObject defaultTerms;
    final List<Preset> presets;
    final Set<String> custom;
    final int minMinutes;
    final int maxMinutes;
    /** {contentId, label}, or null. */
    final JSONObject item;
    final String denyMessage;
    final String expiresAt;

    private ApprovalPrompt(JSONObject raw, String requestId, String tier, String nonceId, String nonce, boolean requiresUnlock,
                           JSONObject defaultTerms, List<Preset> presets, Set<String> custom, int minMinutes, int maxMinutes,
                           JSONObject item, String denyMessage, String expiresAt) {
        this.raw = raw;
        this.requestId = requestId;
        this.tier = tier;
        this.nonceId = nonceId;
        this.nonce = nonce;
        this.requiresUnlock = requiresUnlock;
        this.defaultTerms = defaultTerms;
        this.presets = presets;
        this.custom = custom;
        this.minMinutes = minMinutes;
        this.maxMinutes = maxMinutes;
        this.item = item;
        this.denyMessage = denyMessage;
        this.expiresAt = expiresAt;
    }

    boolean high() { return TIER_HIGH.equals(tier); }

    /** The notification's approval block, or null when it is not an approval push or the block is malformed. */
    static ApprovalPrompt of(JSONObject notification) {
        if (notification == null || !CATEGORY.equals(notification.optString("category"))) return null;
        return parse(notification.optJSONObject("approval"));
    }

    /** The block itself, checked; null when anything in it is off. */
    static ApprovalPrompt parse(JSONObject a) {
        if (a == null) return null;
        String requestId = a.optString("requestId", "");
        String tier = a.optString("tier", "");
        String nonceId = a.optString("nonceId", "");
        String nonce = a.optString("nonce", "");
        if (!REQUEST_ID.matcher(requestId).matches() || !NONCE_ID.matcher(nonceId).matches() || !NONCE.matcher(nonce).matches()) return null;
        if (!TIER_LOW.equals(tier) && !TIER_HIGH.equals(tier)) return null;
        JSONObject defaultTerms = a.optJSONObject("defaultTerms");
        if (defaultTerms == null) return null;

        List<Preset> presets = new ArrayList<>();
        JSONArray p = a.optJSONArray("presets");
        for (int i = 0; p != null && i < p.length(); i++) {
            JSONObject preset = p.optJSONObject(i);
            if (preset == null) return null;
            String id = preset.optString("id", "");
            String label = preset.optString("label", "").trim();
            JSONObject terms = preset.optJSONObject("terms");
            if (!PRESET_ID.matcher(id).matches() || label.isEmpty() || label.length() > 40 || terms == null) return null;
            if (presets.size() < MAX_PRESETS) presets.add(new Preset(id, label, terms));
        }

        Set<String> custom = new LinkedHashSet<>();
        JSONArray c = a.optJSONArray("custom");
        for (int i = 0; c != null && i < c.length(); i++) {
            String field = c.optString(i, "");
            if (!CUSTOM.contains(field)) return null;
            custom.add(field);
        }

        int min = 0, max = 0;
        JSONObject minutes = a.optJSONObject("minutes");
        if (minutes != null) {
            min = minutes.optInt("min", -1);
            max = minutes.optInt("max", -1);
            if (min < 1 || max < min || max > 24 * 60) return null;
        } else if (custom.contains("minutes")) {
            return null;
        }

        JSONObject item = a.optJSONObject("item");
        if (item != null && (item.optString("contentId", "").isEmpty() || item.optString("label", "").trim().isEmpty())) return null;
        if (item == null) custom.remove("scope");

        String deny = a.isNull("denyMessage") ? DENY_OPTIONAL : a.optString("denyMessage", DENY_OPTIONAL);
        if (!DENY_OFF.equals(deny) && !DENY_OPTIONAL.equals(deny) && !DENY_REQUIRED.equals(deny)) return null;

        return new ApprovalPrompt(a, requestId, tier, nonceId, nonce, a.optBoolean("requiresUnlock", true),
                defaultTerms, Collections.unmodifiableList(presets), Collections.unmodifiableSet(custom), min, max,
                item, deny, a.optString("expiresAt", ""));
    }

    /** The action id prefix every action of this request carries. */
    String actionPrefix() { return "APPROVAL_" + requestId + "_"; }

    /**
     * What the shell hands back to ApprovalPort for one action of this push (ApprovalActivity
     * adds the reply or the terms sheet's choice). Without an action id: the part every
     * action of the push shares.
     */
    JSONObject press(JSONObject notification, String actionId) {
        JSONObject p = notification.optJSONObject("presentation");
        String tag = p == null || p.isNull("tag") ? "" : p.optString("tag", "");
        try {
            JSONObject out = new JSONObject()
                    .put("notificationId", notification.optString("id"))
                    .put("tag", tag)
                    .put("requiresUnlock", requiresUnlock)
                    .put("approval", raw);
            if (actionId != null) out.put("actionId", actionId);
            return out;
        } catch (JSONException impossible) {
            throw new IllegalStateException(impossible);
        }
    }

    Preset preset(String id) {
        for (Preset p : presets) if (p.id.equals(id)) return p;
        return null;
    }

    /**
     * What the shell's terms sheet (TermsActivity) draws: the presets as buttons, a minutes
     * picker, "until" choices, the scope row, and the deny message rule. The shell only draws
     * it and hands back a choice.
     *
     *   {"requestId","presets":[{"actionId","label"}],"minutes":{"min","max","value"}|null,
     *    "until":[{"value":"end_of_day","label":"End of day"}],"scope":{"label"}|null,
     *    "denyMessage","maxMessage"}
     */
    JSONObject sheet() {
        try {
            JSONArray presetButtons = new JSONArray();
            for (Preset p : presets) presetButtons.put(new JSONObject().put("actionId", actionPrefix() + "P_" + p.id).put("label", p.label));
            Object minutes = JSONObject.NULL;
            if (custom.contains("minutes")) {
                int value = defaultTerms.optInt("minutes", minMinutes);
                value = Math.max(minMinutes, Math.min(maxMinutes, value));
                minutes = new JSONObject().put("min", minMinutes).put("max", maxMinutes).put("value", value);
            }
            JSONArray until = new JSONArray();
            if (custom.contains("until")) until.put(new JSONObject().put("value", ApprovalDecision.END_OF_DAY).put("label", "End of day"));
            Object scope = custom.contains("scope") && item != null
                    ? new JSONObject().put("label", item.optString("label").trim()) : JSONObject.NULL;
            return new JSONObject()
                    .put("requestId", requestId)
                    .put("presets", presetButtons)
                    .put("minutes", minutes)
                    .put("until", until)
                    .put("scope", scope)
                    .put("denyMessage", denyMessage)
                    .put("maxMessage", ApprovalDecision.MAX_MESSAGE);
        } catch (JSONException impossible) {
            throw new IllegalStateException(impossible);
        }
    }
}
