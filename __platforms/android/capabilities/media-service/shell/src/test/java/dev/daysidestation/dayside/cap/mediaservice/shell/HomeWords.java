package dev.daysidestation.dayside.cap.mediaservice.shell;

import dev.daysidestation.dayside.shellkit.MediaFacts;

import org.json.JSONException;
import org.json.JSONObject;

/** What home says of an item or a container, as its words table has it ("terms"), for the tests. */
final class HomeWords {
    private HomeWords() { }

    static final MediaFacts SHOW = facts("show", "show", "shows", "episode", "episodes", "season", false);
    static final MediaFacts SEASON = facts("show", "season", "seasons", "episode", "episodes", "season", false);
    static final MediaFacts COURSE = facts("course", "course", "courses", "lesson", "lessons", "course", true);
    /** A show of courses: what holds its courses is a collection. */
    static final MediaFacts COURSES = facts("course", "collection", "collections", "lesson", "lessons", "course", true);
    static final MediaFacts ALBUM = facts("music", "album", "albums", "track", "tracks", "album", false);
    static final MediaFacts ARTIST = facts("music", "artist", "artists", "album", "albums", "album", false);
    static final MediaFacts BOOK = facts("book", "book", "books", "chapter", "chapters", "book", true);
    static final MediaFacts AUTHOR = facts("book", "author", "authors", "book", "books", "book", true);
    static final MediaFacts TALKS = facts("talks", "series", "series", "talk", "talks", "series", true);
    static final MediaFacts SPEAKER = facts("talks", "speaker", "speakers", "series", "series", "series", true);
    static final MediaFacts POEMS = facts("poems", "poem collection", "poem collections", "poem", "poems", "poem collection", true);
    static final MediaFacts SCRIPTURE = facts("scripture", "book", "books", "chapter", "chapters", "book", true);

    static MediaFacts facts(String kind, String collection, String collections, String unit, String units, String parent, boolean inOrder) {
        try {
            return MediaFacts.of(new JSONObject().put("terms", new JSONObject().put("kind", kind).put("collection", collection)
                    .put("collections", collections).put("unit", unit).put("units", units).put("parent", parent).put("inOrder", inOrder)));
        } catch (JSONException impossible) {
            throw new AssertionError(impossible);
        }
    }

    /** As an answer's "media" block. */
    static JSONObject block(MediaFacts facts) {
        try {
            return new JSONObject(facts.encode());
        } catch (JSONException impossible) {
            throw new AssertionError(impossible);
        }
    }

}
