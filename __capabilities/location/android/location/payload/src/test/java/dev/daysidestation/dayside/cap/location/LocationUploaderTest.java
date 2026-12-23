package dev.daysidestation.dayside.cap.location;

import static org.junit.Assert.*;

import dev.daysidestation.dayside.core.CoreRuntime;
import dev.daysidestation.dayside.core.backend.Backend;
import dev.daysidestation.dayside.core.backend.Http;
import dev.daysidestation.dayside.core.testing.TestCore;

import org.json.JSONObject;
import org.junit.Rule;
import org.junit.Test;
import org.junit.rules.TemporaryFolder;

import java.net.SocketTimeoutException;
import java.util.Collections;
import java.util.HashMap;
import java.util.Map;

/** Spec item 13: the outcome of each answer of POST /points. */
public class LocationUploaderTest {
    @Rule public TemporaryFolder tmp = new TemporaryFolder();

    private Backend backend() throws Exception {
        CoreRuntime core = TestCore.create(tmp.newFolder());
        Backend b = Backend.from(core.settings(), "phone", false);
        core.settings().set(Backend.USER, "kim");
        core.settings().set(Backend.BASE_URL, "https://home.example");
        return b;
    }

    private LocationQueue.Batch batch() throws Exception {
        LocationQueue q = new LocationQueue(tmp.newFolder(), LocationQueueTest.INSTALL);
        q.add(LocationQueueTest.fixes(LocationQueueTest.T0, 2, 1000), LocationQueueTest.T0);
        q.close();
        return q.next();
    }

    private static Http.Reply reply(int status, String body) { return new Http.Reply(status, body); }

    @Test public void theRequestCarriesTheTokenTheUserAndTheBatchWithoutQueueFields() throws Exception {
        FakeHttp http = new FakeHttp().post(200, "{\"ok\":true,\"batchId\":\"x\",\"stored\":true,\"duplicate\":false}");
        LocationUploader up = new LocationUploader(backend(), http, () -> "tok-123");
        LocationQueue.Batch b = batch();
        LocationUploader.Result r = up.send(b, "dayside-phone", new JSONObject().put("profile", "balanced"));
        assertEquals(LocationUploader.Outcome.DONE, r.outcome);
        FakeHttp.Call call = http.posts().get(0);
        assertEquals("https://home.example/api/v1/location/points?user=kim", call.url);
        assertEquals("Bearer tok-123", call.headers.get("Authorization"));
        JSONObject sent = new JSONObject(call.body);
        assertEquals(b.batchId, sent.getString("batchId"));
        assertEquals("dayside-phone", sent.getString("deviceId"));
        assertEquals(2, sent.getJSONArray("points").length());
        assertFalse(sent.getJSONArray("points").getJSONObject(0).has("atMs"));
        assertTrue(sent.getJSONArray("points").getJSONObject(0).isNull("altitudeM"));
    }

    @Test public void nothingIsSentWithoutAUserADeviceTokenOrASite() throws Exception {
        FakeHttp http = new FakeHttp();
        assertEquals(LocationUploader.Outcome.BLOCKED, new LocationUploader(backend(), http, () -> "").send(batch(), "d", new JSONObject()).outcome);
        CoreRuntime core = TestCore.create(tmp.newFolder());
        Backend noUser = Backend.from(core.settings(), "phone", false);
        assertEquals(LocationUploader.Outcome.BLOCKED, new LocationUploader(noUser, http, () -> "t").send(batch(), "d", new JSONObject()).outcome);
        assertTrue(http.calls.isEmpty());
    }

    @Test public void eachAnswerHasItsOutcome() throws Exception {
        assertEquals(LocationUploader.Outcome.DONE, LocationUploader.outcome(reply(200, "{\"ok\":true,\"batchId\":\"b\",\"duplicate\":true}")).outcome);
        assertEquals(LocationUploader.Outcome.PARK, LocationUploader.outcome(reply(400, "{\"ok\":false,\"error\":\"invalid_batch\"}")).outcome);
        assertEquals(LocationUploader.Outcome.SPLIT, LocationUploader.outcome(reply(413, "{\"ok\":false,\"error\":\"too_large\"}")).outcome);
        LocationUploader.Result some = LocationUploader.outcome(reply(422,
                "{\"ok\":false,\"error\":\"invalid_batch\",\"stored\":true,\"rejected\":[{\"id\":\"p-1\",\"reason\":\"invalid_time\"},{\"id\":null,\"reason\":\"invalid_id\"}]}"));
        assertEquals(LocationUploader.Outcome.PARK_SOME, some.outcome);
        assertEquals(Collections.singleton("p-1"), some.refused);
        LocationUploader.Result auth = LocationUploader.outcome(reply(401, "{\"ok\":false,\"error\":\"device_token_invalid\"}"));
        assertEquals(LocationUploader.Outcome.HOLD_AUTH, auth.outcome);
        assertEquals(5 * 60_000L, auth.waitMs);
        assertEquals(LocationUploader.Outcome.NOT_ALLOWED, LocationUploader.outcome(reply(403, "{\"ok\":false,\"error\":\"device_not_allowed\"}")).outcome);
        LocationUploader.Result unconfigured = LocationUploader.outcome(reply(503,
                "{\"ok\":false,\"error\":\"store_unconfigured\",\"retryAfterSeconds\":3600}"));
        assertEquals(LocationUploader.Outcome.WAIT, unconfigured.outcome);
        assertEquals(3_600_000L, unconfigured.waitMs);
        Map<String, String> headers = new HashMap<>();
        headers.put("Retry-After", "120");
        assertEquals(120_000L, LocationUploader.outcome(new Http.Reply(503, "", headers)).waitMs);
        // Not the API's own words: a proxy's page, a sign-in redirect, a bare 401.
        assertEquals(LocationUploader.Outcome.RETRY, LocationUploader.outcome(reply(502, "<html>")).outcome);
        assertEquals(LocationUploader.Outcome.RETRY, LocationUploader.outcome(reply(401, "{\"error\":\"Authentication required\"}")).outcome);
        assertEquals(LocationUploader.Outcome.RETRY, LocationUploader.outcome(reply(400, "<html>")).outcome);
    }

    @Test public void noConnectionAndATimeoutAreRetried() throws Exception {
        FakeHttp http = new FakeHttp().postFails(new SocketTimeoutException()).postFails(new java.io.IOException("down"));
        LocationUploader up = new LocationUploader(backend(), http, () -> "t");
        LocationQueue.Batch b = batch();
        assertEquals(LocationUploader.Outcome.RETRY, up.send(b, "d", new JSONObject()).outcome);
        assertEquals(LocationUploader.Outcome.RETRY, up.send(b, "d", new JSONObject()).outcome);
    }
}
