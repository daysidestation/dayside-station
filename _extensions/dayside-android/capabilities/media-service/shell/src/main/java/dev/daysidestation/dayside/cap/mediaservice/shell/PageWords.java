package dev.daysidestation.dayside.cap.mediaservice.shell;

import dev.daysidestation.dayside.shellkit.Lexicon;
import dev.daysidestation.dayside.shellkit.MediaFacts;

import org.json.JSONObject;

/**
 * What a page is called, by what home said of it: the page's about or its level's own block, else what the item
 * a Continue card armed it with says of the container it is directly in, else {@link Lexicon#DEFAULT}. At every step
 * words home was not sure of lose to words it was, however old those are. Pure.
 */
final class PageWords {
    private PageWords() { }

    /**
     * @param own         what home said of the page itself ({@link #own})
     * @param armed       whether the page shown is the one the card armed (a swipe leaves it)
     * @param item        what home said of the armed item: the item's own words, never the page's as they are
     * @param itemContent the card's content id
     * @param page        the page's content id
     */
    static Lexicon.Words of(MediaFacts own, boolean armed, MediaFacts item, String itemContent, String page) {
        MediaFacts holds = armed && item != null && directlyIn(item, itemContent, page) ? item.parentFacts() : MediaFacts.NONE;
        return holds.or(own).words();
    }

    /**
     * What home said of the page itself, NONE before it said anything: its about, else its level's block. An answer
     * from this visit ({@code aboutNow}, {@code levelNow}) goes before one kept from an earlier visit.
     */
    static MediaFacts own(JSONObject about, boolean aboutNow, MediaFacts level, boolean levelNow) {
        MediaFacts ofAbout = ofAbout(about);
        MediaFacts ofLevel = level == null ? MediaFacts.NONE : level;
        if (!ofAbout.hasWords()) return ofLevel;
        if (ofLevel.hasWords() && ofAbout.unsure() != ofLevel.unsure()) return ofAbout.unsure() ? ofLevel : ofAbout;
        return levelNow && !aboutNow && ofLevel.hasWords() ? ofLevel : ofAbout;
    }

    /** The about after home answers {@code answer} over {@code known} (null for none): the answer, with the words {@code known} was sure of where it is not. */
    static JSONObject aboutAfter(JSONObject known, JSONObject answer) {
        MediaFacts had = ofAbout(known);
        return had.sure() && ofAbout(answer).unsure() ? withMedia(answer, known.optJSONObject("media")) : answer;
    }

    /** {@code about} as it is saved for a later visit: without words home was not sure of. */
    static JSONObject aboutToSave(JSONObject about) { return ofAbout(about).unsure() ? withMedia(about, null) : about; }

    /** Whether the about's words are ones home was not sure of. */
    static boolean unsure(JSONObject about) { return ofAbout(about).unsure(); }

    private static MediaFacts ofAbout(JSONObject about) { return about == null ? MediaFacts.NONE : MediaFacts.of(about.optJSONObject("media")); }

    /** A copy of {@code about} with {@code media} for its block (null for none). */
    private static JSONObject withMedia(JSONObject about, JSONObject media) {
        try {
            JSONObject copy = new JSONObject(about.toString());
            copy.remove("media");
            return media == null ? copy : copy.put("media", media);
        } catch (org.json.JSONException impossible) {
            return about;
        }
    }

    /** What {@code item}'s words say of the container it is directly in, for that container's page; NONE when it is in another. */
    static MediaFacts container(MediaFacts item, String containerId) {
        if (item == null || !(item.parentId().isEmpty() || item.parentId().equals(containerId))) return MediaFacts.NONE;
        return item.parentFacts();
    }

    /**
     * The noun of what the page is in, for its way up ("Up to season"): the nearest entry of its tree, by the word its
     * own terms have for it ("course") where that entry is a season, else by the entry's kind ("show"). "" when home named none.
     */
    static String parentNoun(MediaFacts page) {
        String kind = page.parentKind();
        return "season".equals(kind) ? page.parentWords().collection : kind;
    }

    /**
     * Whether the page is the container the armed item is directly in: its tree says so. A show, an artist and a
     * playlist hold an item at a distance, and the item's words name none of them. No tree names a text library page
     * ({@code text:}), so there the card says it: a text card's content id is the book, conference or collection its
     * part is in.
     */
    private static boolean directlyIn(MediaFacts item, String itemContent, String page) {
        if (page == null || page.isEmpty()) return false;
        return page.equals(item.parentId()) || (TextEdition.isText("c:" + page) && TextEdition.strip(page).equals(TextEdition.strip(itemContent)));
    }
}
