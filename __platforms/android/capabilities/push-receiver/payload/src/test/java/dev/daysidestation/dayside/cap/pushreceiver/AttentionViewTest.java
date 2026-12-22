package dev.daysidestation.dayside.cap.pushreceiver;

import static org.junit.Assert.*;

import org.json.JSONArray;
import org.json.JSONObject;
import org.junit.Test;

public class AttentionViewTest {
    private static final AttentionView.Links LINKS = path -> "dayside://open?path=" + path;

    private static JSONObject push(JSONObject view) throws Exception {
        JSONObject n = new JSONObject().put("id", "n1").put("title", "Your ride is here").put("body", "Blue Prius")
                .put("actions", new JSONArray()
                        .put(new JSONObject().put("id", "O").put("kind", "open").put("label", "Open map").put("deepLink", "/home"))
                        .put(new JSONObject().put("id", "X").put("kind", "open").put("label", "Later").put("deepLink", "/later")));
        if (view != null) n.put("view", view);
        return n;
    }

    private static JSONObject block(String type) throws Exception {
        return new JSONObject().put("type", type);
    }

    private static JSONArray drawn(JSONObject n) {
        return AttentionView.build(n, "push-id:n1", 120, LINKS, p -> "https://home.example" + p).optJSONArray("blocks");
    }

    @Test public void theProducersBlocksAreDrawnInOrder() throws Exception {
        JSONObject view = new JSONObject().put("blocks", new JSONArray()
                .put(block("title").put("text", "Your ride is here"))
                .put(block("image").put("url", "/api/v1/img/car.jpg"))
                .put(block("countdown").put("until", "2026-12-07T18:05:00-08:00").put("label", "Waits until"))
                .put(block("actions"))
                .put(block("link").put("label", "Call driver").put("deepLink", "/call")));
        JSONObject out = AttentionView.build(push(view), "push-id:n1", 120, LINKS, p -> "https://home.example" + p);
        assertEquals("push-id:n1", out.getString("key"));
        assertEquals(120, out.getInt("timeoutSec"));
        JSONArray b = out.getJSONArray("blocks");
        assertEquals("title", b.getJSONObject(0).getString("type"));
        assertEquals("https://home.example/api/v1/img/car.jpg", b.getJSONObject(1).getString("url"));
        assertEquals(1796695500000L, b.getJSONObject(2).getLong("untilMs"));
        assertEquals("Waits until", b.getJSONObject(2).getString("label"));
        assertEquals("Open map", b.getJSONObject(3).getString("label"));
        assertTrue(b.getJSONObject(3).getBoolean("primary"));
        assertEquals("dayside://open?path=/home", b.getJSONObject(3).getString("href"));
        assertFalse(b.getJSONObject(4).getBoolean("primary"));
        assertEquals("link", b.getJSONObject(5).getString("type"));
        assertEquals("dayside://open?path=/call", b.getJSONObject(5).getString("href"));
        assertEquals(6, b.length());
    }

    @Test public void noViewDrawsTitleBodyAndActions() throws Exception {
        JSONArray b = drawn(push(null));
        assertEquals("Your ride is here", b.getJSONObject(0).getString("text"));
        assertEquals("Blue Prius", b.getJSONObject(1).getString("text"));
        assertEquals("button", b.getJSONObject(2).getString("type"));
        assertEquals(4, b.length());
    }

    @Test public void anUnknownBlockTypeRejectsTheWholeView() throws Exception {
        JSONObject view = new JSONObject().put("blocks", new JSONArray()
                .put(block("title").put("text", "Hidden"))
                .put(block("video").put("url", "/x.mp4")));
        assertNull(AttentionView.producerBlocks(view));
        assertEquals("Your ride is here", drawn(push(view)).getJSONObject(0).getString("text"));
    }

    @Test public void aBlockMissingWhatItNeedsRejectsTheView() throws Exception {
        assertNull(AttentionView.producerBlocks(new JSONObject().put("blocks", new JSONArray().put(block("title")))));
        assertNull(AttentionView.producerBlocks(new JSONObject().put("blocks", new JSONArray().put(block("image").put("url", "https://x/y.png")))));
        assertNull(AttentionView.producerBlocks(new JSONObject().put("blocks", new JSONArray().put(block("countdown").put("until", "soon")))));
        assertNull(AttentionView.producerBlocks(new JSONObject().put("blocks", new JSONArray().put(block("countdown").put("until", "2026-12-07T18:05:00")))));
        assertNull(AttentionView.producerBlocks(new JSONObject().put("blocks", new JSONArray().put(block("link").put("label", "Go").put("deepLink", "//evil")))));
        assertNull(AttentionView.producerBlocks(new JSONObject().put("blocks", new JSONArray().put(block("actions")).put(block("actions")))));
        assertNull(AttentionView.producerBlocks(new JSONObject().put("blocks", new JSONArray())));
        JSONArray nine = new JSONArray();
        for (int i = 0; i < 9; i++) nine.put(block("title").put("text", "x"));
        assertNull(AttentionView.producerBlocks(new JSONObject().put("blocks", nine)));
    }

    @Test public void onlyOpenActionsWithAPageBecomeButtons() throws Exception {
        JSONObject n = push(null);
        n.getJSONArray("actions").put(new JSONObject().put("id", "A").put("kind", "button").put("label", "Approve"));
        JSONArray b = drawn(n);
        for (int i = 0; i < b.length(); i++) assertNotEquals("Approve", b.getJSONObject(i).optString("label"));
    }

    @Test public void aViewLevelDeepLinkIsAnOpenButton() throws Exception {
        JSONObject view = new JSONObject().put("blocks", new JSONArray().put(block("title").put("text", "Dinner"))).put("deepLink", "/home");
        JSONArray b = drawn(push(view));
        JSONObject last = b.getJSONObject(b.length() - 1);
        assertEquals("Open", last.getString("label"));
        assertEquals("dayside://open?path=/home", last.getString("href"));
    }

    @Test public void aLinkThatCannotBeMadeIsLeftOut() throws Exception {
        JSONObject view = new JSONObject().put("blocks", new JSONArray().put(block("link").put("label", "Go").put("deepLink", "/x")));
        JSONArray b = AttentionView.build(push(view), "k", 0, path -> null, p -> p).getJSONArray("blocks");
        assertEquals(0, b.length());
    }
}
