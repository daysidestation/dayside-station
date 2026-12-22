package dev.daysidestation.dayside.cap.mediaservice;

import static org.junit.Assert.*;

import org.json.JSONObject;
import org.junit.Test;

/** The playback settings layer's routes as the phone reads and writes them (playback-quality.md, "Playback context"). */
public class PlaybackSettingsApiTest {
    /** An answer in the route's shape: a course episode, no person memory, a capped quality. */
    static final String ANSWER = "{\"context\":{\"collectionKey\":\"plex:500\",\"contentClass\":\"spoken\","
            + "\"intent\":\"default\",\"libraryId\":\"plex/17_lectures\",\"resolved\":true,\"intentKnown\":true},"
            + "\"settings\":{\"playbackRate\":{\"value\":1.5,\"source\":\"personClass\"},"
            + "\"quality\":{\"value\":\"480\",\"source\":\"class\",\"requested\":\"auto\",\"capped\":true},"
            + "\"autoAdjust\":{\"value\":\"down\",\"source\":\"class\"}}}";

    @Test public void anAnswerIsReadIntoItsRateQualityAndContext() throws Exception {
        PlaybackSettingsApi.Resolved r = PlaybackSettingsApi.parse(new JSONObject(ANSWER));
        assertEquals(1.5f, r.rate, 0);
        assertEquals("personClass", r.rateSource);
        assertEquals("480", r.quality);
        assertEquals("class", r.qualitySource);
        assertTrue(r.capped);
        assertEquals("plex:500", r.collectionKey);
        assertEquals("spoken", r.contentClass);
        assertEquals("default", r.intent);
        assertTrue(r.resolved);
        assertFalse(PlaybackSettingsApi.parse(new JSONObject(ANSWER.replace("\"resolved\":true", "\"resolved\":false"))).resolved);
    }

    /** Task 6's shape: a 1080 episode asked for at 720, with its announced options. */
    static final String WITH_OPTIONS = "{\"context\":{\"collectionKey\":\"plex:500\",\"contentClass\":\"spoken\",\"intent\":\"default\",\"resolved\":true},"
            + "\"settings\":{\"playbackRate\":{\"value\":1,\"source\":\"class\"},"
            + "\"quality\":{\"value\":\"720\",\"source\":\"ceiling\",\"requested\":\"auto\",\"capped\":true,\"best\":\"1080\",\"fitted\":false},"
            + "\"autoAdjust\":{\"value\":\"both\",\"source\":\"collection\"}},"
            + "\"options\":[{\"id\":\"auto\"},{\"id\":\"1080\",\"format\":\"hls\"},{\"id\":\"720\",\"format\":\"hls\"},"
            + "{\"id\":\"480\",\"format\":\"dash\"},{\"id\":\"audio\",\"format\":\"hls\"},{\"id\":\"\"}]}";

    @Test public void anAnswerCarriesAutoAdjustOptionsAndTheFit() throws Exception {
        PlaybackSettingsApi.Resolved r = PlaybackSettingsApi.parse(new JSONObject(WITH_OPTIONS));
        assertEquals("both", r.autoAdjust);
        assertEquals("collection", r.autoAdjustSource);
        assertEquals(java.util.Arrays.asList("auto", "1080", "720", "480", "audio"), r.options);
        assertEquals("dash", r.formats.get("480"));
        assertEquals("1080", r.best);
        assertEquals("auto", r.requested);
        assertFalse(r.fitted);
        JSONObject flat = r.toJson();
        assertEquals("both", flat.getString("autoAdjust"));
        assertEquals("collection", flat.getString("autoAdjustSource"));
        assertEquals(5, flat.getJSONArray("options").length());
        assertEquals("hls", flat.getJSONObject("formats").getString("720"));
        assertEquals("1080", flat.getString("best"));
        assertEquals("auto", flat.getString("requested"));
        assertFalse(flat.getBoolean("fitted"));
    }

    @Test public void aMissingAutoAdjustIsDown_andNoOptionsIsAnEmptyList() throws Exception {
        PlaybackSettingsApi.Resolved r = PlaybackSettingsApi.parse(new JSONObject(ANSWER));
        assertEquals("down", r.autoAdjust);
        assertEquals("class", r.autoAdjustSource);
        PlaybackSettingsApi.Resolved bare = PlaybackSettingsApi.parse(new JSONObject(
                "{\"settings\":{\"playbackRate\":{\"value\":1,\"source\":\"class\"}}}"));
        assertEquals("down", bare.autoAdjust);
        assertEquals("", bare.autoAdjustSource);
        assertTrue(bare.options.isEmpty());
        assertEquals("", bare.best);
        assertEquals(0, bare.toJson().getJSONArray("options").length());
    }

    @Test public void anAnswerWithNoRateIsRefused() throws Exception {
        try {
            PlaybackSettingsApi.parse(new JSONObject("{\"context\":{},\"settings\":{\"playbackRate\":{\"source\":\"class\"}}}"));
            fail();
        } catch (IllegalArgumentException expected) { /* never a made-up rate */ }
        try {
            PlaybackSettingsApi.parse(new JSONObject("{\"settings\":{\"playbackRate\":{\"value\":0,\"source\":\"class\"}}}"));
            fail();
        } catch (IllegalArgumentException expected) { /* nor a rate out of range */ }
    }

    @Test public void theFlatReplyCarriesEveryField() throws Exception {
        JSONObject flat = PlaybackSettingsApi.parse(new JSONObject(ANSWER)).toJson();
        assertEquals(1.5, flat.getDouble("rate"), 0);
        assertEquals("personClass", flat.getString("rateSource"));
        assertEquals("plex:500", flat.getString("collectionKey"));
        assertEquals("spoken", flat.getString("contentClass"));
        assertTrue(flat.getBoolean("capped"));
        assertTrue(flat.getBoolean("resolved"));
    }

    @Test public void aChoiceBodyWithOnlyARateHasNoQualityKey() throws Exception {
        JSONObject body = PlaybackSettingsApi.choiceBody("plex:501", null, null, "collection", 1.5f, null);
        assertEquals("plex:501", body.getString("contentId"));
        assertEquals("collection", body.getString("scope"));
        assertEquals(1.5, body.getJSONObject("choice").getDouble("playbackRate"), 0);
        assertFalse(body.getJSONObject("choice").has("quality"));
        assertFalse(body.has("intent"));
        assertFalse(body.has("listId"));
    }

    @Test public void aChoiceBodyKeepsTheFieldsGiven() throws Exception {
        JSONObject body = PlaybackSettingsApi.choiceBody("plex:501", "drive", "talks", "class", null, "240");
        assertEquals("drive", body.getString("intent"));
        assertEquals("talks", body.getString("listId"));
        assertEquals("240", body.getJSONObject("choice").getString("quality"));
        assertFalse(body.getJSONObject("choice").has("playbackRate"));
    }

    @Test public void aChoiceWithNothingChosenIsRefused() {
        try { PlaybackSettingsApi.choiceBody("plex:501", null, null, "collection", null, null); fail(); }
        catch (IllegalArgumentException expected) { }
        try { PlaybackSettingsApi.choiceBody("not an id", null, null, "collection", 1f, null); fail(); }
        catch (IllegalArgumentException expected) { }
        try { PlaybackSettingsApi.choiceBody("plex:501", null, null, "everything", 1f, null); fail(); }
        catch (IllegalArgumentException expected) { }
    }

    @Test public void theQueryEncodesEachValueAndNamesTheNetwork() {
        assertEquals("/api/v1/playback-settings?contentId=plex%3A501&network=metered&listId=a%20b",
                PlaybackSettingsApi.query("plex:501", null, PlaybackSettingsApi.network(true), "a b"));
        assertEquals("/api/v1/playback-settings?contentId=plex%3A501&intent=drive&network=unmetered",
                PlaybackSettingsApi.query("plex:501", "drive", PlaybackSettingsApi.network(false), ""));
    }

    @Test public void aStepBodyCarriesTheEvidenceAsMeasured() throws Exception {
        JSONObject evidence = new JSONObject().put("atMs", 5000).put("playbackRate", 2.0).put("stalls", new org.json.JSONArray());
        JSONObject body = PlaybackSettingsApi.stepBody("plex:501", "both", "auto", "1080", evidence, new org.json.JSONArray().put(new JSONObject().put("atMs", 1000)));
        assertEquals("plex:501", body.getString("contentId"));
        assertEquals("both", body.getString("autoAdjust"));
        assertEquals("auto", body.getString("resolved"));
        assertEquals("1080", body.getString("current"));
        assertEquals(2.0, body.getJSONObject("evidence").getDouble("playbackRate"), 0);
        assertEquals(1, body.getJSONArray("steps").length());
        assertEquals("anything else is down", "down", PlaybackSettingsApi.stepBody("plex:501", "sometimes", null, "720", evidence, null).getString("autoAdjust"));
        try { PlaybackSettingsApi.stepBody("plex:501", "down", null, "", evidence, null); fail(); } catch (IllegalArgumentException expected) { }
        try { PlaybackSettingsApi.stepBody("../x", "down", null, "720", evidence, null); fail(); } catch (IllegalArgumentException expected) { }
        try { PlaybackSettingsApi.stepBody("plex:501", "down", null, "720", null, null); fail(); } catch (IllegalArgumentException expected) { }
    }

    @Test public void aStepAnswerIsReadIntoTheFlatReply() throws Exception {
        JSONObject step = PlaybackSettingsApi.stepReply(new JSONObject("{\"action\":\"step\",\"to\":\"720\",\"direction\":\"down\",\"reason\":\"stalls\"}"));
        assertEquals("step", step.getString("action"));
        assertEquals("720", step.getString("to"));
        assertEquals("down", step.getString("direction"));
        JSONObject hold = PlaybackSettingsApi.stepReply(new JSONObject("{\"action\":\"hold\",\"reason\":\"dwell\",\"retryInMs\":4000}"));
        assertEquals("hold", hold.getString("action"));
        assertEquals(4000, hold.getLong("retryInMs"));
        assertFalse(hold.has("to"));
        assertEquals("a step with no rung is a hold", "hold",
                PlaybackSettingsApi.stepReply(new JSONObject("{\"action\":\"step\",\"direction\":\"down\"}")).getString("action"));
    }
}
