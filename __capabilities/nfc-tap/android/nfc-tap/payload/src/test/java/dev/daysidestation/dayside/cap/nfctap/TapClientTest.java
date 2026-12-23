package dev.daysidestation.dayside.cap.nfctap;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import org.json.JSONObject;
import org.junit.Test;

import java.util.ArrayList;
import java.util.List;

public class TapClientTest {
    private static final String TOKEN = "inbox-token-secret";
    private final List<String> log = new ArrayList<>();

    private TapClient client(Fakes.ScriptedHttp http) {
        return new TapClient(http, path -> "https://home.example" + path, () -> "phone", () -> TOKEN,
                () -> "2026-12-08T12:00:00-08:00", log::add);
    }

    @Test public void postsTheTapAsThisDeviceWithItsTokenAndShowsHomesCard() throws Exception {
        Fakes.ScriptedHttp http = new Fakes.ScriptedHttp().then(200,
                "{\"ok\":true,\"status\":\"triggered\",\"label\":\"TV: ambience\",\"response\":{\"attention\":\"heads-up\",\"title\":\"TV: ambience\",\"vibration\":\"tick\",\"timeoutSec\":4}}");
        TapClient.Outcome out = client(http).send("04a1b2c3d4e5f6", "tap-0001", "locked", null);
        assertEquals("triggered", out.status);
        assertEquals("TV: ambience", out.response.getString("title"));
        assertEquals("tick", out.response.getString("vibration"));
        Fakes.Call call = http.calls.get(0);
        assertEquals("https://home.example/api/v1/device/phone/nfc/taps", call.url);
        assertEquals("Bearer " + TOKEN, call.headers.get("Authorization"));
        JSONObject body = new JSONObject(call.body);
        assertEquals("tap-0001", body.getString("tapId"));
        assertEquals("04a1b2c3d4e5f6", body.getString("uid"));
        assertEquals("locked", body.getString("lockState"));
        assertEquals("2026-12-08T12:00:00-08:00", body.getString("at"));
        assertTrue(body.isNull("proof"));
    }

    @Test public void anUnknownStickersAnswerIsShownAsHomeWroteIt() throws Exception {
        Fakes.ScriptedHttp http = new Fakes.ScriptedHttp().then(200,
                "{\"ok\":false,\"status\":\"unknown\",\"response\":{\"attention\":\"heads-up\",\"title\":\"New sticker noted\"}}");
        TapClient.Outcome out = client(http).send("04999999999999", "tap-0002", "unlocked", null);
        assertEquals("unknown", out.status);
        assertEquals("New sticker noted", out.response.getString("title"));
    }

    @Test public void retriesOnceWithTheSameTapIdWhenHomeWasNotReached() throws Exception {
        Fakes.ScriptedHttp http = new Fakes.ScriptedHttp().thenUnreachable()
                .then(200, "{\"ok\":true,\"status\":\"triggered\",\"response\":{\"title\":\"Done\"}}");
        TapClient.Outcome out = client(http).send("04a1b2c3d4e5f6", "tap-0003", "unlocked", null);
        assertEquals("triggered", out.status);
        assertEquals(2, http.calls.size());
        assertEquals(http.calls.get(0).body, http.calls.get(1).body);
    }

    @Test public void twiceUnreachableIsShownAndNotTriedAThirdTime() {
        Fakes.ScriptedHttp http = new Fakes.ScriptedHttp().thenUnreachable().thenUnreachable().then(200, "{}");
        TapClient.Outcome out = client(http).send("04a1b2c3d4e5f6", "tap-0004", "unlocked", null);
        assertEquals("unreachable", out.status);
        assertEquals(2, http.calls.size());
        assertEquals("Home not reached", out.response.optString("title"));
    }

    @Test public void a428IsSignedAndSentOnceMoreWithTheProof() throws Exception {
        Fakes.ScriptedHttp http = new Fakes.ScriptedHttp()
                .then(428, "{\"ok\":false,\"code\":\"CONFIRMATION_REQUIRED\",\"challenge\":{\"id\":\"c-1\",\"nonce\":\"bm9uY2U\",\"expiresAt\":\"x\"}}")
                .then(200, "{\"ok\":true,\"status\":\"triggered\",\"response\":{\"title\":\"Garage opening\"}}");
        List<String> asked = new ArrayList<>();
        TapClient.Outcome out = client(http).send("04000000000002", "tap-0005", "unlocked", (tapId, challenge) -> {
            asked.add(tapId + "/" + challenge.optString("id"));
            try {
                return new JSONObject().put("keyId", "bio-1").put("nonceId", "c-1").put("signedAt", "t").put("signature", "sig");
            } catch (Exception e) {
                throw new IllegalStateException(e);
            }
        });
        assertEquals("triggered", out.status);
        assertEquals(List.of("tap-0005/c-1"), asked);
        JSONObject second = new JSONObject(http.calls.get(1).body);
        assertEquals("tap-0005", second.getString("tapId"));
        assertEquals("bio-1", second.getJSONObject("proof").getString("keyId"));
    }

    @Test public void aProofIsNeverSentTwice() {
        Fakes.ScriptedHttp http = new Fakes.ScriptedHttp()
                .then(428, "{\"challenge\":{\"id\":\"c-1\",\"nonce\":\"n\"}}")
                .thenUnreachable()
                .then(200, "{}");
        TapClient.Outcome out = client(http).send("04000000000002", "tap-0006", "unlocked", (t, c) -> new JSONObject());
        assertEquals("unreachable", out.status);
        assertEquals(2, http.calls.size());
    }

    @Test public void aFingerprintNotGivenSendsNothingMore() {
        Fakes.ScriptedHttp http = new Fakes.ScriptedHttp().then(428, "{\"challenge\":{\"id\":\"c-1\",\"nonce\":\"n\"}}");
        TapClient.Outcome out = client(http).send("04000000000002", "tap-0007", "unlocked", (t, c) -> null);
        assertEquals("not_confirmed", out.status);
        assertEquals(1, http.calls.size());
    }

    @Test public void aRefusedProofIsShown() {
        Fakes.ScriptedHttp http = new Fakes.ScriptedHttp()
                .then(428, "{\"challenge\":{\"id\":\"c-1\",\"nonce\":\"n\"}}")
                .then(401, "{\"ok\":false,\"status\":\"PROOF_REFUSED\",\"code\":\"NONCE_USED\",\"response\":{\"title\":\"Fingerprint not accepted\"}}");
        TapClient.Outcome out = client(http).send("04000000000002", "tap-0008", "unlocked", (t, c) -> new JSONObject());
        assertEquals("unauthorized", out.status);
        assertEquals("Fingerprint not accepted", out.response.optString("title"));
    }

    @Test public void aWrongTokenIsShownAndTheTokenIsInNoLogLine() {
        Fakes.ScriptedHttp http = new Fakes.ScriptedHttp().then(401, "{\"code\":\"UNAUTHORIZED\"}");
        TapClient.Outcome out = client(http).send("04a1b2c3d4e5f6", "tap-0009", "unlocked", null);
        assertEquals("unauthorized", out.status);
        assertFalse(log.isEmpty());
        for (String line : log) {
            assertFalse(line, line.contains(TOKEN));
            assertFalse(line, line.contains("04a1b2c3d4e5f6"));
        }
    }

    @Test public void listAndRosterArtIsAbsolute() throws Exception {
        JSONObject result = client(new Fakes.ScriptedHttp()).withAbsoluteArt(new JSONObject("{'tags':[{'thumb':'/a'}],'people':[{'thumb':'/b'}]}"));
        assertEquals("https://home.example/a", result.getJSONArray("tags").getJSONObject(0).getString("thumb"));
        assertEquals("https://home.example/b", result.getJSONArray("people").getJSONObject(0).getString("thumb"));
    }
}
