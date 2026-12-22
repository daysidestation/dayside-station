package dev.daysidestation.dayside.shellkit;

import static org.junit.Assert.*;

import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.List;

import org.json.JSONArray;
import org.json.JSONObject;
import org.junit.Test;

public class RelationsTest {
    /** An item of {@code kind} whose collection and parent words are given, with its tree, credits and source ("" or null: none). */
    private static Relations item(String kind, String collection, String parent, String tree, String credits, String source) throws Exception {
        JSONObject terms = new JSONObject().put("kind", kind).put("collection", collection).put("collections", collection + "s").put("parent", parent);
        return MediaFacts.of(new JSONObject().put("terms", terms).put("relations", block(tree, credits, source))).relations();
    }

    private static JSONObject block(String tree, String credits, String source) throws Exception {
        JSONObject r = new JSONObject().put("tree", new JSONArray(tree)).put("credits", new JSONArray(credits));
        if (source != null) r.put("source", new JSONObject(source));
        return r;
    }

    private static Relations track(String tree, String credits, String source) throws Exception { return item("music", "album", "album", tree, credits, source); }

    /** Each as "label|id|page". */
    private static List<String> goTo(Relations r) {
        List<String> out = new ArrayList<>();
        for (Relations.Target t : r.goTo()) out.add(t.label + "|" + t.id + "|" + t.page);
        return out;
    }

    private static final String ALBUM = "{'role':'parent','kind':'album','id':'plex:100','title':'Relaxing Piano'}";
    private static final String ARTIST = "{'role':'grandparent','kind':'artist','id':'plex:99','title':'A Label'}";
    private static final String SEASON = "{'role':'parent','kind':'season','id':'plex:20','title':'One'}";
    private static final String SHOW = "{'role':'grandparent','kind':'show','id':'plex:2','title':'A Show'}";

    /** One row for each kind home sends: its words, its tree and credits, then its person line and its "Go to". */
    @Test public void everyKind() throws Exception {
        String ada = "{'role':'maker','label':'Author','name':'Ada Quill'}";
        Object[][] table = {
                { "track", "music", "album", "album", ALBUM + "," + ARTIST, "{'role':'maker','label':'Artist','name':'Ada Quill'},{'role':'composer','label':'Composer','name':'Orin Vale'}",
                        "Ada Quill", "View album|plex:100|album", "View artist|plex:99|artist", "Composer: Orin Vale||" },
                { "episode", "show", "show", "season", SEASON + "," + SHOW, "", "", "View season|plex:20|season", "View show|plex:2|show" },
                { "lesson", "course", "course", "course", SEASON + "," + SHOW, "", "", "View course|plex:20|season", "View show|plex:2|show" },
                { "season", "show", "season", "season", "{'role':'parent','kind':'show','id':'plex:2','title':'A Show'}", "", "", "View show|plex:2|show" },
                { "album", "music", "album", "album", "{'role':'parent','kind':'artist','id':'plex:99','title':'Ada Quill'}", "", "", "View artist|plex:99|artist" },
                { "audiobook part", "book", "book", "book", ALBUM + "," + ARTIST, ada, "Ada Quill", "View book|plex:100|book", "View A Label|plex:99|author" },
                { "talk", "talks", "series", "series", ALBUM + "," + ARTIST, "", "", "View series|plex:100|series", "View A Label|plex:99|speaker" },
                { "part of a series", "book", "book", "book", "{'role':'parent','kind':'book','id':'abs:book-1','title':'A Book'},{'role':'grandparent','kind':'series','title':'A Series'}",
                        ada + ",{'role':'narrator','label':'Narrator','name':'Mara Fenwick'}", "Ada Quill", "View book|abs:book-1|book", "Narrator: Mara Fenwick||" },
                { "poem", "poems", "poem collection", "poem collection", "{'role':'parent','kind':'collection','id':'readalong:verse/lamps','title':'Lamps'}",
                        "{'role':'maker','label':'Poet','name':'Ada Quill'},{'role':'owner','label':'Editor','name':'Mara Fenwick'}",
                        "Ada Quill", "View poem collection|readalong:verse/lamps|series", "Editor: Mara Fenwick||" },
                { "scripture", "scripture", "book", "book", "{'role':'parent','kind':'collection','title':'A Volume'}", "", "" },
                { "hymn", "hymns", "hymnbook", "hymnbook", "{'role':'parent','kind':'collection','id':'singalong:old','title':'Old Hymns'}",
                        "{'role':'maker','label':'Composer','name':'Orin Vale'},{'role':'author','label':'Author','name':'Ada Quill'}",
                        "Orin Vale", "View hymnbook|singalong:old|album", "Author: Ada Quill||" },
                { "song", "songs", "songbook", "songbook", "{'role':'parent','kind':'collection','id':'singalong:new','title':'New Songs'}", "", "", "View songbook|singalong:new|album" },
        };
        for (Object[] row : table) {
            Relations r = item((String) row[1], (String) row[2], (String) row[3], "[" + row[4] + "]", "[" + row[5] + "]", null);
            assertEquals(row[0] + ": person", row[6], r.personLine());
            assertEquals(row[0] + ": go to", Arrays.asList(row).subList(7, row.length), goTo(r));
            assertTrue((String) row[0], r.known());
        }
    }

    /** A kind that is no word on any screen is never said: the thing's own title is. */
    @Test public void aRawKindIsNeverShown() throws Exception {
        assertEquals(Collections.singletonList("View Lake Day|immich:7|event"),
                goTo(item("unknown", "collection", "", "[{'role':'parent','kind':'event','id':'immich:7','title':'Lake Day'}]", "[]", null)));
        Relations wordless = MediaFacts.of(new JSONObject().put("relations",
                block("[{'role':'parent','kind':'collection','id':'x:7','title':'Lamps'}]", "[]", null))).relations();
        assertEquals(Collections.singletonList("View Lamps|x:7|collection"), goTo(wordless));
        assertEquals("an album in a library home has no words for", Collections.singletonList("View album|plex:100|album"),
                goTo(item("unknown", "collection", "", "[" + ALBUM + "]", "[]", null)));
        assertEquals("a season home gave no word for", Collections.singletonList("View season|plex:20|season"), goTo(item("show", "show", "", "[" + SEASON + "]", "[]", null)));
    }

    @Test public void aPlaceIsOfferedOnce() throws Exception {
        Relations r = track("[" + ALBUM + "," + ARTIST + "]", "[{'role':'maker','label':'Artist','name':'A Label','id':'plex:99'},{'role':'owner','label':'Album artist','name':'A Label','id':'plex:99'}]", null);
        assertEquals(Arrays.asList("View album|plex:100|album", "View artist|plex:99|artist"), goTo(r));
        assertEquals("plex:99", r.people().get(0).id);
        assertEquals("the maker's page is the artist's", "artist", r.people().get(0).page);
        assertTrue(r.goTo().get(0).parent);
        assertFalse("an artist holds a track at a distance", r.goTo().get(1).parent);
    }

    @Test public void eachMakerIsAPersonAndAnIdThatIsNoPageIsNone() throws Exception {
        Relations r = track("[]", "[{'role':'maker','label':'Artist','name':'Ada Quill'},{'role':'maker','label':'Artist','name':'Mara Fenwick','id':'a-photo-id'},"
                + "{'role':'maker','label':'Artist','name':'ada quill'},{'role':'maker','label':'Artist'}]", null);
        assertEquals("Ada Quill & Mara Fenwick", r.personLine());
        assertEquals("", r.people().get(1).id);
        assertEquals(Collections.emptyList(), goTo(r));
    }

    @Test public void theSourceIsSaidOnlyWhenItIsNotTheParent() throws Exception {
        String tree = "[" + ALBUM + "]";
        Relations r = track(tree, "[]", "{'kind':'playlist','id':'plex:9','title':'Sunday Piano','ordinal':3,'count':40}");
        assertEquals("From Sunday Piano \u00B7 3 of 40", r.sourceLine());
        assertEquals("plex:9", r.source().id);
        assertEquals("playlist", r.source().page);
        assertEquals("From Sunday Piano", track(tree, "[]", "{'kind':'playlist','id':'plex:9','title':'Sunday Piano','ordinal':3}").sourceLine());
        for (String none : new String[] { "{'kind':'album','id':'plex:100','title':'Relaxing Piano','ordinal':3,'count':12}",
                "{'id':'plex:9'}", "{'title':'Sunday Piano'}" }) {
            assertEquals(none, "", track(tree, "[]", none).sourceLine());
            assertNull(none, track(tree, "[]", none).source());
        }
    }

    /** A name shared by two places does not make them one: only their ids do. */
    @Test public void aSourceNamedLikeTheAlbumIsStillSaid() throws Exception {
        String tree = "[{'role':'parent','kind':'album','id':'plex:100','title':'Ada Quill'},{'role':'grandparent','kind':'artist','id':'plex:99','title':'Ada Quill'}]";
        assertEquals("a self-titled album played from its artist", "From Ada Quill \u00B7 13 of 40",
                track(tree, "[]", "{'kind':'artist','id':'plex:99','title':'Ada Quill','ordinal':13,'count':40}").sourceLine());
        assertEquals("a playlist named like the album", "From Ada Quill", track(tree, "[]", "{'kind':'playlist','id':'plex:9','title':'Ada Quill'}").sourceLine());
        assertNull(track(tree, "[]", "{'kind':'album','id':'plex:100','title':'Ada Quill'}").source());
    }

    /** A text collection has an id in home's text library and one of its own source, and one title. */
    @Test public void aTextCollectionIsOneByItsTitle() throws Exception {
        String tree = "[{'role':'parent','kind':'collection','id':'readalong:poetry/lamps','title':'Lamps'}]";
        assertNull(item("poems", "poem collection", "poem collection", tree, "[]", "{'id':'text:poem/lamps','title':'Lamps','ordinal':3,'count':9}").source());
        assertNotNull(item("poems", "poem collection", "poem collection", tree, "[]", "{'id':'text:poem/other','title':'Other'}").source());
        assertNotNull(item("poems", "poem collection", "poem collection", tree, "[]", "{'id':'plex:9','title':'Lamps'}").source());
    }

    private static String makers(String... names) {
        StringBuilder b = new StringBuilder();
        for (String n : names) b.append(b.length() == 0 ? "" : ",").append("{'role':'maker','label':'Artist','name':'").append(n).append("'}");
        return "[" + b + "]";
    }

    /** One artist whose name has a separator in it, sent as two makers with no ids. */
    @Test public void anArtistNamedWithAnAmpersandIsOne() throws Exception {
        Relations r = track("[" + ALBUM + ",{'role':'grandparent','kind':'artist','id':'plex:99','title':'Quill & Vale'}]", makers("Quill", "Vale"), null);
        assertEquals(1, r.people().size());
        assertEquals("Quill & Vale", r.personLine());
        assertEquals("plex:99", r.people().get(0).id);
        assertEquals("artist", r.people().get(0).page);
        r = track("[{'role':'grandparent','kind':'artist','id':'plex:99','title':'Quill; Vale & Fenwick'}]", makers("Quill", "Vale", "Fenwick"), null);
        assertEquals("Quill; Vale & Fenwick", r.personLine());
    }

    @Test public void aDuetIsTwoPeople() throws Exception {
        String tree = "[" + ALBUM + ",{'role':'grandparent','kind':'artist','id':'plex:99','title':'Ada Quill'}]";
        assertEquals(2, track(tree, makers("Ada Quill", "Mara Fenwick"), null).people().size());
        assertEquals("a duet on a duo's album", 2, track("[{'role':'grandparent','kind':'artist','id':'plex:99','title':'Quill & Vale'}]", makers("Quill", "Fenwick"), null).people().size());
    }

    @Test public void aMakersRowSaysTheirPart() throws Exception {
        assertEquals("Artist: Ada Quill", track("[]", makers("Ada Quill"), null).people().get(0).label);
    }

    @Test public void aSourceAloneSaysNeitherWhatItIsInNorWhoMadeIt() throws Exception {
        assertFalse(track("[]", "[]", "{'kind':'playlist','id':'plex:9','title':'Sunday Piano'}").known());
        assertSame(Relations.NONE, MediaFacts.NONE.relations());
        assertFalse(Relations.NONE.known());
        assertEquals("", Relations.NONE.personLine());
        assertEquals("A Show", item("show", "show", "season", "[" + SEASON + "," + SHOW + "]", "[]", null).showTitle());
    }
}
