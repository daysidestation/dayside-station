package dev.daysidestation.dayside.cap.mediaservice.shell;

import static org.junit.Assert.*;

import android.content.SharedPreferences;

import org.json.JSONObject;
import org.junit.Test;

import java.lang.reflect.Proxy;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.Paths;
import java.util.HashMap;
import java.util.Map;

public class LevelFactsTest {
    private final Map<String, String> kept = new HashMap<>();
    private final SharedPreferences prefs = (SharedPreferences) Proxy.newProxyInstance(getClass().getClassLoader(), new Class<?>[] { SharedPreferences.class },
            (p, m, a) -> { assertEquals("getString", m.getName()); return kept.getOrDefault((String) a[0], (String) a[1]); });
    private final SharedPreferences.Editor editor = (SharedPreferences.Editor) Proxy.newProxyInstance(getClass().getClassLoader(),
            new Class<?>[] { SharedPreferences.Editor.class },
            (p, m, a) -> { assertEquals("putString", m.getName()); kept.put((String) a[0], (String) a[1]); return p; });

    private static JSONObject answer(String collection) throws Exception {
        return new JSONObject().put("ok", true).put("media", new JSONObject().put("terms", new JSONObject().put("collection", collection)));
    }

    @Test public void eachLevelsBlockIsKeptUnderItsOwnPage() throws Exception {
        LevelFacts.keep(editor, "c:plex:1", answer("album"));
        LevelFacts.keep(editor, "c:plex:2", answer("playlist"));
        assertEquals("album", LevelFacts.saved(prefs, "c:plex:1").words().collection);
        assertEquals("playlist", LevelFacts.saved(prefs, "c:plex:2").words().collection);
        assertFalse("a page with none saved has none, whatever was shown before it", LevelFacts.saved(prefs, "c:plex:3").hasWords());
        assertFalse(LevelFacts.saved(prefs, null).hasWords());
    }

    /** A page's words do not change with an answer that says none (an older home, one that could not describe it). */
    @Test public void anAnswerWithoutWordsLeavesTheSavedOnes() throws Exception {
        LevelFacts.keep(editor, "c:plex:1", answer("album"));
        LevelFacts.keep(editor, "c:plex:1", new JSONObject().put("ok", true));
        LevelFacts.keep(editor, "c:plex:1", new JSONObject().put("media", "x"));
        assertEquals("album", LevelFacts.saved(prefs, "c:plex:1").words().collection);
        LevelFacts.keep(editor, "c:plex:1", answer("record"));
        assertEquals("record", LevelFacts.saved(prefs, "c:plex:1").words().collection);
    }

    /** Before the page's own answer: what was last saved for it, then the row it was opened from, if the row is this page's. */
    @Test public void theSavedWordsBeforeTheRows() throws Exception {
        dev.daysidestation.dayside.shellkit.MediaFacts row = LevelFacts.of(answer("playlist"));
        assertSame(row, LevelFacts.before(prefs, "c:plex:1", row, "c:plex:1"));
        assertFalse("another page's row", LevelFacts.before(prefs, "c:plex:2", row, "c:plex:1").hasWords());
        LevelFacts.keep(editor, "c:plex:1", answer("album"));
        assertEquals("album", LevelFacts.before(prefs, "c:plex:1", row, "c:plex:1").words().collection);
        assertFalse(LevelFacts.before(prefs, null, row, "").hasWords());
    }

    private static JSONObject unsure(String collection) throws Exception {
        JSONObject a = answer(collection);
        a.getJSONObject("media").getJSONObject("terms").put("unsure", true);
        return a;
    }

    /** Words home is not sure of are said for this visit when nothing better is known, and never kept. */
    @Test public void unsureWordsAreNeverSaved() throws Exception {
        LevelFacts.keep(editor, "c:plex:1", unsure("season"));
        assertTrue("nothing was saved, and nothing is", kept.isEmpty());
        assertEquals("season", LevelFacts.before(prefs, "c:plex:1", LevelFacts.of(unsure("season")), "c:plex:1").words().collection);
        LevelFacts.keep(editor, "c:plex:1", answer("course"));
        LevelFacts.keep(editor, "c:plex:1", unsure("season"));
        LevelFacts.answered(editor, "c:plex:1", unsure("season"), null);
        LevelFacts.answered(editor, "c:plex:1", unsure("season").put("items", new org.json.JSONArray()), "rows");
        assertEquals("course", LevelFacts.saved(prefs, "c:plex:1").words().collection);
        assertEquals("the rows are kept as ever", "[]", kept.get("rows"));
    }

    private static String browse() throws Exception {
        Path p = Paths.get("src/main/java/dev/daysidestation/dayside/cap/mediaservice/shell/BrowseActivity.java");
        return new String(Files.readAllBytes(p), StandardCharsets.UTF_8);
    }

    /** A video level's rows are never kept, but what it is called is, on every answer of its own. */
    @Test public void anAnswersWordsAreSavedWhetherOrNotItsRowsAre() throws Exception {
        LevelFacts.answered(editor, "c:plex:1", answer("season"), null);
        assertEquals("season", LevelFacts.saved(prefs, "c:plex:1").words().collection);
        assertEquals("only the words", 1, kept.size());
        LevelFacts.answered(editor, "c:plex:1", answer("course"), null);
        assertEquals("the newest", "course", LevelFacts.saved(prefs, "c:plex:1").words().collection);
        LevelFacts.answered(editor, "c:plex:2", answer("album").put("items", new org.json.JSONArray().put(1)), "rows");
        assertEquals("[1]", kept.get("rows"));
        LevelFacts.answered(editor, "c:plex:2", new JSONObject().put("ok", true), "rows");
        assertEquals("[]", kept.get("rows"));
        assertEquals("album", LevelFacts.saved(prefs, "c:plex:2").words().collection);
    }

    /** Where home's rows are saved for a page, its block is saved with them: the page itself, a neighbour, a warmed shelf. */
    @Test public void theBlockIsSavedWhereverTheRowsAre() throws Exception {
        String src = browse();
        assertTrue(src.contains("if (!offline) LevelFacts.answered(prefs().edit(), parent, answer, keptLevel() ? cacheKey() : null).apply();"));
        assertTrue(src.contains("LevelFacts.keep(prefs().edit(), e.id, a).putString(key,"));
        assertTrue(src.contains("LevelFacts.keep(kept.edit(), ask[2], a).putString(cacheKeyOf(\"level\", ask[2]),"));
    }

    /** buildPage runs on every page change (opened, swiped, another panel), before anything is drawn. */
    @Test public void aPageChangeReplacesTheLastPagesBlock() throws Exception {
        String src = browse();
        int from = src.indexOf("private void buildPage() {"), to = src.indexOf("private void startLevel() {");
        String build = src.substring(from, to);
        int reset = build.indexOf("levelMedia = LevelFacts.before(prefs(), parent, rowMedia, rowMediaFor);");
        assertTrue(reset > 0 && reset < build.indexOf("headerBox = new LinearLayout(this);"));
    }
}
