package dev.daysidestation.dayside.cap.mediaservice;

import static org.junit.Assert.*;

import org.json.JSONArray;
import org.json.JSONObject;
import org.junit.Test;

public class DocumentPagesTest {
    private static JSONObject page(String url) throws Exception { return new JSONObject().put("url", url).put("thumbnail", url + "?w=300").put("width", 3200).put("height", 4134).put("description", "x"); }

    @Test public void aMagazineGivesItsPagesAndArticles() throws Exception {
        JSONObject out = DocumentPages.of(new JSONObject().put("title", "Winter 2022").put("series", "The Review").put("readingDirection", "ltr")
                .put("pages", new JSONArray().put(page("/api/v1/p/1"))).put("contents", new JSONArray().put(new JSONObject().put("title", "Wolves").put("page", 1))), p -> "https://home.example" + p);
        assertEquals("The Review, Winter 2022", out.getString("title"));
        JSONObject first = out.getJSONArray("pages").getJSONObject(0);
        assertEquals("https://home.example/api/v1/p/1?w=300", first.getString("thumbnail"));
        assertEquals(4, first.length());
        assertEquals("Wolves", out.getJSONArray("contents").getJSONObject(0).getString("title"));
    }

    @Test public void aPageFromElsewhereIsNoPage() throws Exception {
        for (String bad : new String[] { "https://other.example/1", "//other.example/1", "" })
            assertEquals(0, DocumentPages.of(new JSONObject().put("pages", new JSONArray().put(page(bad))), p -> "https://home.example" + p).getJSONArray("pages").length());
    }

    @Test public void onlyAContentIdIsAskedFor() throws Exception {
        try { DocumentPages.read(null, p -> p, "komga:../x"); fail(); } catch (IllegalArgumentException expected) { }
    }
}
