package dev.daysidestation.dayside.cap.mediaservice;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/**
 * Home's words ({@code terms}), relations and picture shape for one item, compact: a field no screen reads is
 * left out. The full form rides on every queue item, page and Continue row ({@link #KEY}); a browse row has the row
 * form, words and shape only, because a level's rows are saved on the phone by the hundred. The shell reads both
 * as {@code MediaFacts}. Pure.
 */
final class MediaBlock {
    /** The field an answer to the shell carries its block in. */
    static final String KEY = "media";
    private static final String[] TERMS = { "kind", "collection", "collections", "unit", "units", "parent", "ordinal", "next" };
    /** The most tree nodes, and the most credits, one item carries. */
    private static final int MOST = 6;

    private MediaBlock() { }

    /** Puts {@code item}'s block on {@code out}, the answer or row made from it; nothing when it has none. */
    static void onto(JSONObject item, JSONObject out) throws JSONException {
        JSONObject media = of(item);
        if (media != null) out.put(KEY, media);
    }

    /** {@link #onto} for a browse row: the row form. */
    static void rowOnto(JSONObject item, JSONObject row) throws JSONException {
        JSONObject media = asRow(of(item));
        if (media != null) row.put(KEY, media);
    }

    /** The row form of a block, as a new object ({@code block} is not changed): its words and shape, no relations. Null for a block with no words. */
    static JSONObject asRow(JSONObject block) {
        JSONObject terms = block == null ? null : block.optJSONObject("terms");
        if (terms == null) return null;
        try {
            JSONObject row = new JSONObject().put("terms", terms);
            String shape = Json.str(block, "shape");
            if (!shape.isEmpty()) row.put("shape", shape);
            return row;
        } catch (JSONException impossible) {
            return null;
        }
    }

    /** The block of any item, container or row home describes ({@code terms}, {@code relations} and {@code art} on it); null when home sent no terms, or none known here. */
    static JSONObject of(JSONObject item) {
        JSONObject terms = item == null ? null : item.optJSONObject("terms");
        if (terms == null) return null;
        try {
            JSONObject t = pick(terms, TERMS);
            if (terms.optBoolean("inOrder", false)) t.put("inOrder", true);
            if (t.length() == 0) return null;
            if (terms.optBoolean("unsure", false)) t.put("unsure", true);
            JSONObject out = new JSONObject().put("terms", t);
            JSONObject rel = item.optJSONObject("relations"), r = new JSONObject();
            if (rel != null) {
                put(r, "tree", rel.optJSONArray("tree"), "role", "kind", "id", "title");
                put(r, "credits", rel.optJSONArray("credits"), "role", "label", "name", "id");
                JSONObject source = rel.optJSONObject("source");
                if (source != null) {
                    JSONObject s = pick(source, "kind", "id", "title");
                    for (String n : new String[] { "ordinal", "count" }) if (source.optInt(n, 0) > 0) s.put(n, source.optInt(n));
                    if (s.length() > 0) r.put("source", s);
                }
            }
            if (r.length() > 0) out.put("relations", r);
            JSONObject art = item.optJSONObject("art");
            String shape = art == null ? "" : Json.str(art, "shape");
            if (!shape.isEmpty()) out.put("shape", shape);
            return out;
        } catch (JSONException unreadable) {
            return null;
        }
    }

    /** Whether a block's words are only home's default for the item, because home could not read what would name its kind. */
    static boolean unsure(JSONObject block) {
        JSONObject terms = block == null ? null : block.optJSONObject("terms");
        return terms != null && terms.optBoolean("unsure", false);
    }

    private static JSONObject pick(JSONObject from, String... keys) throws JSONException {
        JSONObject o = new JSONObject();
        for (String k : keys) { String v = Json.str(from, k); if (!v.isEmpty()) o.put(k, v); }
        return o;
    }

    private static void put(JSONObject to, String key, JSONArray from, String... keys) throws JSONException {
        JSONArray a = new JSONArray();
        for (int i = 0; from != null && i < from.length() && a.length() < MOST; i++) {
            JSONObject o = from.optJSONObject(i);
            JSONObject known = o == null ? new JSONObject() : pick(o, keys);
            // An entry with nothing known is not carried, and takes none of the places.
            if (known.length() > 0) a.put(known);
        }
        if (a.length() > 0) to.put(key, a);
    }
}
