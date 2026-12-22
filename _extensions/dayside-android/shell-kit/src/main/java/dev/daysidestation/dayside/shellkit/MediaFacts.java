package dev.daysidestation.dayside.shellkit;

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
    public String encode() { return this == NONE ? "" : block.toString(); }

    /** "square", "landscape", "tall", "vertical", or "" when home did not say. */
    public String shape() { return block.optString("shape", ""); }

    /** What the item and its collection are called, and the kind home resolved; {@link Lexicon#DEFAULT} when home did not say. */
    public Lexicon.Words words() { return Lexicon.of(terms()); }

    JSONObject terms() { return block.optJSONObject("terms"); }

    JSONObject relationsJson() { return block.optJSONObject("relations"); }
}
