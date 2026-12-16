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
    /** What the person typed for the tag, when it differs from the title. */
    final String note;
    /** The cover of the mapped content (an https URL), or "". */
    final String art;

    private AdminModel(String uid, boolean mapped, String title, String contentId, String note, String art) {
        this.art = art;
        this.uid = uid;
        this.mapped = mapped;
        this.title = title;
        this.contentId = contentId;
        this.note = note;
    }

    /** From home's `admin` object ({state, uid, note?, mapping?}); an unusable one reads as unmapped. */
    static AdminModel of(JSONObject admin, String fallbackUid) {
        if (admin == null) return new AdminModel(fallbackUid == null ? "" : fallbackUid, false, "", "", "", "");
        String uid = admin.optString("uid", fallbackUid == null ? "" : fallbackUid);
        JSONObject mapping = admin.optJSONObject("mapping");
        boolean mapped = "mapped".equals(admin.optString("state")) && mapping != null && !mapping.optString("contentId", "").isEmpty();
        String note = admin.isNull("note") ? "" : admin.optString("note", "").trim();
        if (!mapped) return new AdminModel(uid, false, note, "", "", "");
        String contentId = mapping.optString("contentId", "");
        String title = mapping.optString("title", "").trim();
        if (title.isEmpty()) title = note.isEmpty() ? contentId : note;
        return new AdminModel(uid, true, title, contentId, note.equals(title) ? "" : note, httpsOnly(mapping.optString("thumb", "")));
    }

    /** The same tag showing {@code cover} when home sent none (the cover of the row just picked). */
    AdminModel withArtIfNone(String cover) {
        if (!art.isEmpty() || cover == null || cover.isEmpty()) return this;
        return new AdminModel(uid, mapped, title, contentId, note, httpsOnly(cover));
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

    /** The link that opens the mapped content's page in the library, where its play button and where-it-plays chip are. */
    static String openLink(String contentId, String title) {
        try {
            return "dayside://media/open?kind=book&id=" + java.net.URLEncoder.encode(contentId, "UTF-8")
                    + "&title=" + java.net.URLEncoder.encode(title == null ? "" : title, "UTF-8");
        } catch (java.io.UnsupportedEncodingException impossible) {
            throw new IllegalStateException(impossible);
        }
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
