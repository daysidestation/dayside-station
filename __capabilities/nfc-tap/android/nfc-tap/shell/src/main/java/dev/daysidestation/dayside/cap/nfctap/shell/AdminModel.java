package dev.daysidestation.dayside.cap.nfctap.shell;

import org.json.JSONArray;
import org.json.JSONObject;

import java.util.ArrayList;
import java.util.List;

/**
 * What the tag admin screen shows and says, as plain data (no Views): the tag's state from
 * home's answer, the rows of a search, the words of each outcome. Pure, so a JVM test pins
 * them.
 */
final class AdminModel {
    /** Search rows shown at most. */
    static final int MAX_ROWS = 20;
    /** Content sources a book sticker is mapped to (the household's books.yml convention). */
    private static final String SOURCE = "plex:";

    final String uid;
    final boolean mapped;
    /** The mapped content's title, or the tag's note, or "". */
    final String title;
    /** The mapped content id (plex:620669), or "". */
    final String contentId;
    final String credit;
    /** What the person typed for the tag, when it differs from the title. */
    final String note;
    /** The cover of the mapped content (an https URL), or "". */
    final String art;
    /** A configured trigger's action and optional target ("" for plain content). */
    final String triggerAction;
    final String target;
    final String targetName;
    final JSONObject trigger;
    final JSONArray ambienceRooms;
    final String ambienceSummary;

    final String kind;
    final boolean canMap, canRemove, canRun;
    final String personId;
    private final JSONObject detail;
    private final String revision;

    private AdminModel(JSONObject admin, String fallbackUid, String fallbackArt) {
        detail = admin;
        JSONArray rooms = admin.optJSONArray("ambienceRooms");
        ambienceRooms = rooms == null ? new JSONArray() : rooms;
        uid = admin.optString("uid", fallbackUid == null ? "" : fallbackUid);
        revision = TagManagerModel.text(admin, "revision");
        String state = admin.optString("state", "unmapped");
        kind = admin.optString("kind", "mapped".equals(state) ? "content" : state);
        JSONObject mapping = admin.optJSONObject("mapping");
        if (mapping == null) mapping = new JSONObject();
        ambienceSummary = mapping.optString("ambienceSummary");
        trigger = mapping.optJSONObject("trigger");
        triggerAction = trigger == null ? "" : trigger.optString("action", "");
        target = trigger == null ? "" : trigger.optString("target", "");
        targetName = mapping.optString("targetName", target);
        contentId = TagManagerModel.text(mapping, "contentId");
        credit = TagManagerModel.text(mapping, "credit");
        personId = TagManagerModel.text(mapping, "personId");
        boolean protectedRule = mapping.optBoolean("protected");
        boolean hasMapping = protectedRule || !contentId.isEmpty() || !personId.isEmpty() || !triggerAction.isEmpty();
        mapped = hasMapping || (admin.has("kind") && !"unmapped".equals(kind));
        boolean consistent = "content".equals(kind) ? !contentId.isEmpty() && personId.isEmpty() && trigger == null
                : "person".equals(kind) ? !personId.isEmpty() && contentId.isEmpty() && trigger == null
                : "action".equals(kind) ? !triggerAction.isEmpty() && personId.isEmpty() && contentId.isEmpty()
                : "unmapped".equals(kind) && admin.has("mapping") && admin.isNull("mapping");
        String memo = TagManagerModel.text(admin, "note").trim();
        String name = TagManagerModel.text(mapping, "title").trim();
        if (name.isEmpty()) name = TagManagerModel.text(admin, "title");
        if (name.isEmpty()) name = memo;
        if (name.isEmpty()) name = personId.isEmpty() ? contentId : personId;
        title = name.isEmpty() && mapped ? "Assigned tag" : name;
        note = memo.equals(name) ? "" : memo;
        String thumb = httpsOnly(mapping.optString("thumb", ""));
        art = thumb.isEmpty() ? httpsOnly(fallbackArt) : thumb;
        boolean editable = admin.optBoolean("editable") && !protectedRule && !revision.isEmpty()
                && !uid.isEmpty() && consistent;
        canMap = editable && admin.optBoolean("canMap");
        canRemove = editable && mapped && admin.optBoolean("canRemove");
        canRun = editable && "action".equals(kind) && !triggerAction.isEmpty();
    }

    static AdminModel fromDetail(JSONObject detail) {
        return new AdminModel(detail, "", "");
    }

    static AdminModel of(JSONObject admin, String fallbackUid) {
        return new AdminModel(admin == null ? new JSONObject() : admin, fallbackUid, "");
    }

    AdminModel withArtIfNone(String cover) {
        return art.isEmpty() ? new AdminModel(detail, uid, cover) : this;
    }

    JSONObject command(String action, JSONObject assignment, boolean confirmed) throws org.json.JSONException {
        if (!confirmed) return null;
        JSONObject request = new JSONObject().put("op", "manager").put("uid", uid)
                .put("revision", revision).put("action", action);
        if ("run".equals(action) && canRun) return request.put("confirmed", true);
        if ("save".equals(action) && canMap && assignment != null) return request.put("assignment", assignment);
        if ("remove".equals(action) && canRemove) return request;
        return null;
    }

    /** A household member this tag can be given to. The id is shown only to tell two of the same name apart. */
    static final class Person {
        final String id, name, note, art;
        Person(String id, String name, String note, String art) { this.id = id; this.name = name; this.note = note; this.art = art; }
    }

    List<Person> people() {
        JSONArray rows = detail.optJSONArray("people");
        java.util.Map<String, Integer> named = new java.util.HashMap<>();
        for (int i = 0; rows != null && i < rows.length(); i++) named.merge(personName(rows.optJSONObject(i)), 1, Integer::sum);
        List<Person> people = new ArrayList<>();
        for (int i = 0; rows != null && i < rows.length(); i++) {
            JSONObject row = rows.optJSONObject(i);
            if (row == null) continue;
            String id = TagManagerModel.text(row, "id"), name = personName(row);
            if (!id.isEmpty()) people.add(new Person(id, name, named.get(name) > 1 ? id : "", TagManagerModel.text(row, "thumb")));
        }
        return people;
    }

    private static String personName(JSONObject row) {
        if (row == null) return "";
        String name = TagManagerModel.text(row, "name");
        return name.isEmpty() ? TagManagerModel.text(row, "id") : name;
    }

    String readerEffects() {
        JSONArray actions = detail.optJSONArray("readerActions");
        List<String> lines = new ArrayList<>();
        for (int i = 0; actions != null && i < actions.length(); i++) {
            JSONObject row = actions.optJSONObject(i);
            if (row != null) lines.add(row.optString("reader") + " · " + row.optString("action").replace('_',' ').replace('-',' '));
        }
        return lines.isEmpty() ? "No reader actions configured" : String.join("\n", lines);
    }

    String effects() {
        if (!mapped) return "Unassigned";
        if (!personId.isEmpty()) return "Identify " + title + " (" + personId + ")\n" + readerEffects();
        if (!contentId.isEmpty()) return "Play " + title + (credit.isEmpty() ? "" : " · " + credit) + " (" + contentId + ")";
        if ("ambience".equals(triggerAction)) return ambienceSummary.isEmpty()
                ? new AmbienceDraft(ambienceRooms, trigger).summary() : ambienceSummary;
        return trigger == null ? "Protected trigger" : TagAssignmentEditor.summary(trigger);
    }

    List<String> history() {
        JSONArray events = detail.optJSONArray("history");
        List<String> rows = new ArrayList<>();
        java.text.DateFormat local = java.text.DateFormat.getDateTimeInstance(
                java.text.DateFormat.MEDIUM, java.text.DateFormat.SHORT);
        for (int i = 0; events != null && i < events.length(); i++) {
            JSONObject event = events.optJSONObject(i);
            if (event == null) continue;
            String type = event.optString("kind");
            for (int j = 0; j < TagManagerModel.KINDS.length; j++)
                if (type.equals(TagManagerModel.KINDS[j])) type = TagManagerModel.LABELS.get(j);
            rows.add(local.format(new java.util.Date(event.optLong("atMs"))) + " · " + event.optString("reader")
                    + "\n" + type + " · " + event.optString("outcome").replace('_',' '));
        }
        return rows;
    }

    static String httpsOnly(String url) {
        return url != null && url.startsWith("https://") ? url : "";
    }

    /** "…e5f6": the last four characters, enough to tell stickers apart on a table, no more. */
    String tail() {
        return uid.length() <= 4 ? uid : "…" + uid.substring(uid.length() - 4);
    }

    /** One search row: what to show and what to map. */
    static final class Row {
        final String contentId;
        final String title;
        final String subtitle;
        /** The cover (an https URL), or "". */
        final String art;

        Row(String contentId, String title, String subtitle, String art) {
            this.art = art;
            this.contentId = contentId;
            this.title = title;
            this.subtitle = subtitle;
        }
    }

    /**
     * The media service's search answer ({items:[{id, title, subtitle?, browsable}]}) as the rows a
     * book can be mapped to: a container of the household's library (a book or an album), by its
     * content id. A track, a text row, another source and a repeat are left out.
     */
    static List<Row> rows(JSONObject answer) {
        List<Row> out = new ArrayList<>();
        JSONArray items = answer == null ? null : answer.optJSONArray("items");
        java.util.Set<String> seen = new java.util.HashSet<>();
        for (int i = 0; items != null && i < items.length() && out.size() < MAX_ROWS; i++) {
            JSONObject item = items.optJSONObject(i);
            if (item == null) continue;
            String id = contentIdOfContainer(item.optString("id", ""));
            String title = item.optString("title", "").trim();
            if (id == null || title.isEmpty() || !seen.add(id)) continue;
            out.add(new Row(id, title, item.optString("subtitle", "").trim(), httpsOnly(item.optString("artUrl", ""))));
        }
        return out;
    }

    /**
     * The second line of a result row: its subtitle, and its content id where another row has the
     * same title (two editions of a book), so the two can be told apart. "" when neither applies.
     */
    static String supporting(Row row, List<Row> all) {
        int same = 0;
        for (Row other : all) if (other.title.equalsIgnoreCase(row.title)) same++;
        if (same < 2) return row.subtitle;
        return row.subtitle.isEmpty() ? row.contentId : row.subtitle + " \u00b7 " + row.contentId;
    }

    /** "c:plex:620681" -> "plex:620681"; anything that is not a library container (c:, plex) -> null. */
    static String contentIdOfContainer(String mediaId) {
        if (mediaId == null || !mediaId.startsWith("c:")) return null;
        String id = mediaId.substring(2);
        if (id.indexOf('|') >= 0 || !id.startsWith(SOURCE)) return null;
        String local = id.substring(SOURCE.length());
        if (local.isEmpty() || local.length() > 62 || !local.matches("[A-Za-z0-9_-]+")) return null;
        return id;
    }

    /** The id the media service plays for a mapped content id: its library container ("plex:620681" -> "c:plex:620681"). */
    static String playId(String contentId) {
        return contentId == null || contentId.isEmpty() ? "" : "c:" + contentId;
    }

    /** What to say when a change did not happen; null when it did, or when the screen already shows the result. */
    static String problem(String status, String message) {
        if (status == null) return "Could not change the tag.";
        switch (status) {
            case "mapped":
            case "removed":
                return null;
            case "OFF": return "NFC is switched off in the app.";
            case "STICKER_TAG": return "This is a sticker. Stickers are changed at home.";
            case "UNKNOWN_TAG": return "Home has not seen this tag.";
            case "NOT_ADMIN": return "This phone is not set up to change tags.";
            case "UNLOCK_REQUIRED": return "Unlock the phone to change tags.";
            case "unreachable": return "Home not reached. Nothing was changed.";
            case "not_confirmed": return "Not confirmed. Nothing was changed.";
            default:
                return message == null || message.isEmpty() ? "Could not change the tag." : message;
        }
    }
}
