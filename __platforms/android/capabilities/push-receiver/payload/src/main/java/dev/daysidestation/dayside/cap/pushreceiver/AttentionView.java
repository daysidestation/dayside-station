package dev.daysidestation.dayside.cap.pushreceiver;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.time.OffsetDateTime;
import java.time.format.DateTimeParseException;
import java.util.ArrayList;
import java.util.List;
import java.util.function.Function;

/**
 * Turns a push's {@code view} (NotificationView on the backend) into what the shell's
 * full-screen view draws (AttentionActivity), with every link already made into this
 * app's link and every image into an absolute address, so the view only draws. Pure.
 *
 * A view with an unknown block type or a block missing what it needs is not drawn at all:
 * the default view (title, body, the push's actions) is drawn instead. So is a push with
 * no view.
 *
 * Out (the shell's side is AttentionActivity):
 *   {"id", "key", "timeoutSec", "blocks": [
 *     {"type":"title","text"}, {"type":"body","text"}, {"type":"image","url"},
 *     {"type":"countdown","untilMs","label"}, {"type":"button","label","href","primary"},
 *     {"type":"link","label","href"},
 *     {"type":"approval","label","actionId","primary","destructive"} ],
 *    "approval": {"press": {notificationId, tag, requiresUnlock, approval}, "sheet": {…}} | absent}
 *
 * An approval push's answers (ApprovalPrompt) are approval blocks in place of its actions;
 * the shell hands a press on one to ApprovalActivity with "press" (plus the action id) and
 * "sheet" (ApprovalPrompt.sheet).
 */
final class AttentionView {
    static final int MAX_BLOCKS = 8;

    /** A page of the site → this app's link to it (with the install key); null when it cannot be made. */
    interface Links {
        String href(String deepLink);
    }

    private AttentionView() { }

    /** The producer's blocks, checked; null when the view is absent or any block is unusable. */
    static List<JSONObject> producerBlocks(JSONObject view) {
        JSONArray blocks = view == null ? null : view.optJSONArray("blocks");
        if (blocks == null || blocks.length() < 1 || blocks.length() > MAX_BLOCKS) return null;
        List<JSONObject> out = new ArrayList<>();
        int actions = 0;
        for (int i = 0; i < blocks.length(); i++) {
            JSONObject b = blocks.optJSONObject(i);
            if (b == null) return null;
            switch (b.optString("type", "")) {
                case "title":
                case "body":
                    if (text(b, "text").isEmpty()) return null;
                    break;
                case "image":
                    if (!isPath(b.optString("url", ""))) return null;
                    break;
                case "countdown":
                    if (untilMs(b.optString("until", "")) == null) return null;
                    break;
                case "actions":
                    if (++actions > 1) return null;
                    break;
                case "link":
                    if (text(b, "label").isEmpty() || !isPath(b.optString("deepLink", ""))) return null;
                    break;
                default:
                    return null;
            }
            out.add(b);
        }
        return out;
    }

    /** The shell's view for this push. */
    static JSONObject build(JSONObject n, String key, int timeoutSec, Links links, Function<String, String> absoluteUrl) {
        try {
            JSONArray out = new JSONArray();
            List<JSONObject> blocks = producerBlocks(n.optJSONObject("view"));
            if (blocks == null) {
                if (!n.optString("title", "").isEmpty()) out.put(new JSONObject().put("type", "title").put("text", clip(n.optString("title"), 120)));
                if (!n.optString("body", "").isEmpty()) out.put(new JSONObject().put("type", "body").put("text", clip(n.optString("body"), 1000)));
                actions(n, links, out);
            } else {
                for (JSONObject b : blocks) {
                    String type = b.optString("type");
                    switch (type) {
                        case "title":
                        case "body":
                            out.put(new JSONObject().put("type", type).put("text", text(b, "text")));
                            break;
                        case "image": {
                            String url = absoluteUrl.apply(b.optString("url"));
                            if (url != null) out.put(new JSONObject().put("type", "image").put("url", url));
                            break;
                        }
                        case "countdown":
                            out.put(new JSONObject().put("type", "countdown")
                                    .put("untilMs", untilMs(b.optString("until")))
                                    .put("label", label(b)));
                            break;
                        case "actions":
                            actions(n, links, out);
                            break;
                        case "link": {
                            String href = links.href(b.optString("deepLink"));
                            if (href != null) out.put(new JSONObject().put("type", "link").put("label", text(b, "label")).put("href", href));
                            break;
                        }
                        default:
                    }
                }
                JSONObject view = n.optJSONObject("view");
                String open = view == null ? "" : view.optString("deepLink", "");
                if (isPath(open)) {
                    String href = links.href(open);
                    if (href != null) out.put(new JSONObject().put("type", "button").put("label", "Open").put("href", href).put("primary", true));
                }
            }
            ApprovalPrompt approval = ApprovalPrompt.of(n);
            if (approval != null && !hasApprovalBlock(out) && n.optJSONArray("actions") != null) {
                // A producer view without an actions block still gets the answers.
                approvalActions(approval, n.optJSONArray("actions"), out);
            }
            JSONObject built = new JSONObject().put("id", n.optString("id", "")).put("key", key).put("timeoutSec", timeoutSec).put("blocks", out);
            if (approval != null) {
                JSONObject press = approval.press(n, null);
                built.put("approval", new JSONObject().put("press", press).put("sheet", approval.sheet()));
            }
            return built;
        } catch (JSONException impossible) {
            throw new IllegalStateException(impossible);
        }
    }

    /** The push's open actions as buttons, the first one primary; an approval push's answers as approval blocks. */
    private static void actions(JSONObject n, Links links, JSONArray out) throws JSONException {
        JSONArray actions = n.optJSONArray("actions");
        if (actions == null) return;
        ApprovalPrompt approval = ApprovalPrompt.of(n);
        if (approval != null) {
            approvalActions(approval, actions, out);
            return;
        }
        boolean first = true;
        for (int i = 0; i < actions.length(); i++) {
            JSONObject a = actions.optJSONObject(i);
            if (a == null || !"open".equals(a.optString("kind")) || !isPath(a.optString("deepLink", ""))) continue;
            String href = links.href(a.optString("deepLink"));
            String label = text(a, "label");
            if (href == null || label.isEmpty()) continue;
            out.put(new JSONObject().put("type", "button").put("label", label).put("href", href).put("primary", first));
            first = false;
        }
    }

    private static boolean hasApprovalBlock(JSONArray out) {
        for (int i = 0; i < out.length(); i++) {
            JSONObject b = out.optJSONObject(i);
            if (b != null && "approval".equals(b.optString("type"))) return true;
        }
        return false;
    }

    /** This request's button and reply actions, in the push's order, the first one primary. */
    private static void approvalActions(ApprovalPrompt approval, JSONArray actions, JSONArray out) throws JSONException {
        String prefix = approval.actionPrefix();
        boolean first = true;
        for (int i = 0; i < actions.length(); i++) {
            JSONObject a = actions.optJSONObject(i);
            if (a == null) continue;
            String id = a.optString("id", "");
            String kind = a.optString("kind");
            String label = text(a, "label");
            if (!id.startsWith(prefix) || !("button".equals(kind) || "reply".equals(kind)) || label.isEmpty()) continue;
            out.put(new JSONObject().put("type", "approval").put("label", clip(label, 40)).put("actionId", id)
                    .put("primary", first).put("destructive", a.optBoolean("destructive", false)));
            first = false;
        }
    }

    /** Milliseconds since the epoch of an ISO time with its offset; null for anything else. */
    static Long untilMs(String iso) {
        if (iso == null || iso.isEmpty()) return null;
        try {
            return OffsetDateTime.parse(iso).toInstant().toEpochMilli();
        } catch (DateTimeParseException notIso) {
            return null;
        }
    }

    private static Object label(JSONObject b) {
        String l = text(b, "label");
        return l.isEmpty() ? JSONObject.NULL : l;
    }

    private static String text(JSONObject b, String key) {
        Object v = b.opt(key);
        return v instanceof String ? ((String) v).trim() : "";
    }

    static boolean isPath(String s) {
        return s != null && s.startsWith("/") && !s.startsWith("//");
    }

    private static String clip(String s, int max) {
        return s.length() > max ? s.substring(0, max) : s;
    }
}
