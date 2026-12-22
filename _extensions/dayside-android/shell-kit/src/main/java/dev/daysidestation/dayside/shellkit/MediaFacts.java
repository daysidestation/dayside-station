package dev.daysidestation.dayside.shellkit;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/**
 * What home said an item is: its words, relations and picture shape. The reader of the block the payload's
 * {@code MediaBlock} writes (a track's "media"). Pure.
 */
public final class MediaFacts {
    /** The media item extra that carries it, as {@link ShowContext#EXTRA} carries the show. */
    public static final String EXTRA = "mediaFacts";
    public static final MediaFacts NONE = new MediaFacts(new JSONObject());

    private final JSONObject block;
    private Relations relations;
    private String encoded;
    private MediaFacts(JSONObject block) { this.block = block; }

    /** NONE for a missing or empty block. */
    public static MediaFacts of(JSONObject block) { return block == null || block.length() == 0 ? NONE : new MediaFacts(block); }

    /** The extra back to facts; NONE for "", null or anything unreadable. */
    public static MediaFacts decode(String text) {
        if (text == null || text.isEmpty()) return NONE;
        try {
            return of(new JSONObject(text));
        } catch (JSONException broken) {
            return NONE;
        }
    }

    /** As the extra: "" for NONE. */
    public String encode() {
        if (this == NONE) return "";
        String text = encoded;
        if (text == null) encoded = text = block.toString();
        return text;
    }

    /** "square", "landscape", "tall", "vertical", or "" when home did not say. */
    public String shape() { return block.optString("shape", ""); }

    /** What the item and its collection are called, and the kind home resolved; {@link Lexicon#DEFAULT} when home did not say. */
    public Lexicon.Words words() { return Lexicon.of(terms()); }

    /** Whether home said any words for it: without them {@link #words} is {@link Lexicon#DEFAULT}. */
    public boolean hasWords() { return terms() != null; }

    /** Home said words for it and could not read what would name its kind ({@link Lexicon.Words#unsure}). */
    public boolean unsure() { return hasWords() && terms().optBoolean("unsure", false); }

    /** Home said words for it, and was sure of them. */
    public boolean sure() { return hasWords() && !unsure(); }

    /** This, to be saved: words home was not sure of are left out, the rest is kept. */
    public MediaFacts withoutUnsureWords() {
        if (!unsure()) return this;
        try {
            JSONObject rest = new JSONObject(block.toString());
            rest.remove("terms");
            return of(rest);
        } catch (JSONException impossible) {
            return this;
        }
    }

    /** What is known after home answers {@code later}: that, unless it has no words, or unsure ones where these are sure. */
    public MediaFacts or(MediaFacts later) {
        return !later.hasWords() || later.unsure() && sure() ? this : later;
    }

    /**
     * What an item knows after a list's copy of it said {@code listed}: that; where these words are sure and those are
     * not, only the source it was started from is taken. This itself when that says nothing new.
     */
    public MediaFacts learned(MediaFacts listed) {
        if (listed == NONE) return this;
        if (!(sure() && listed.unsure())) return listed;
        JSONObject theirs = listed.relationsJson(), source = theirs == null ? null : theirs.optJSONObject("source");
        JSONObject ours = relationsJson(), had = ours == null ? null : ours.optJSONObject("source");
        if (source == null || had != null && had.toString().equals(source.toString())) return this;
        try {
            JSONObject with = new JSONObject(block.toString()), relations = with.optJSONObject("relations");
            if (relations == null) with.put("relations", relations = new JSONObject());
            relations.put("source", new JSONObject(source.toString()));
            return of(with);
        } catch (JSONException impossible) {
            return this;
        }
    }

    /** What it is part of, who made it and where it was started from; {@link Relations#NONE} when home did not say. Read once. */
    public Relations relations() {
        if (relations == null) relations = Relations.of(this);
        return relations;
    }

    /** The id of the container the item is directly in (its season, album or songbook), or "" when home named none. */
    public String parentId() {
        JSONObject parent = parent();
        return parent == null || parent.isNull("id") ? "" : parent.optString("id", "");
    }

    /** The kind of the container it is directly in ("season", "show", "album"), or "" when home named none. */
    public String parentKind() {
        JSONObject parent = parent();
        return parent == null || parent.isNull("kind") ? "" : parent.optString("kind", "");
    }

    /**
     * What the container the item is directly in is called, from the item's own terms: its collection and units
     * ("album" of tracks). A season is the exception: an item's collection names its show, and its {@code parent}
     * word the season ("season", or "course"), whose plural home does not send; it is formed as home forms it. With
     * no parent in its tree (a row has no tree) the {@code parent} word is all that says what it is in.
     * No place: that is the item's.
     */
    public Lexicon.Words parentWords() { return parentFacts().words(); }

    /** {@link #parentWords} as a block of the container's own, to travel to its page; NONE when home said no words. */
    public MediaFacts parentFacts() {
        JSONObject terms = terms(), parent = parent();
        if (terms == null) return NONE;
        try {
            JSONObject of = new JSONObject(terms.toString());
            of.remove("ordinal");
            Object word = terms.opt("parent");
            if ((parent == null || "season".equals(parent.optString("kind"))) && word instanceof String && !((String) word).isEmpty()
                    && !word.equals(terms.opt("collection"))) {
                of.put("collection", word).put("collections", word + "s");
            }
            return of(new JSONObject().put("terms", of));
        } catch (JSONException impossible) {
            return NONE;
        }
    }

    /** The nearest entry of the item's tree (role "parent"), or null. */
    private JSONObject parent() {
        JSONObject relations = relationsJson();
        JSONArray tree = relations == null ? null : relations.optJSONArray("tree");
        for (int i = 0; tree != null && i < tree.length(); i++) {
            JSONObject node = tree.optJSONObject(i);
            if (node != null && "parent".equals(node.optString("role"))) return node;
        }
        return null;
    }

    JSONObject terms() { return block.optJSONObject("terms"); }

    JSONObject relationsJson() { return block.optJSONObject("relations"); }
}
