package dev.daysidestation.dayside.cap.pushreceiver;

import static org.junit.Assert.*;

import org.json.JSONObject;
import org.junit.Test;

public class WireFormatTest {
    @Test public void anAckCarriesWhatWasShownAndWhy() throws Exception {
        JSONObject a = new JSONObject(WireFormat.ack("n1", "heads-up", "full-screen", "fsi_not_granted"));
        assertEquals("push.ack", a.getString("type"));
        assertEquals("n1", a.getString("id"));
        assertEquals("heads-up", a.getString("rendered"));
        assertEquals("full-screen", a.getString("requested"));
        assertEquals("fsi_not_granted", a.getString("reason"));
        assertTrue(new JSONObject(WireFormat.ack("n1", "passive", null, null)).isNull("reason"));
    }

    @Test public void readsTheThreeFramesFromHome() throws Exception {
        WireFormat.Incoming n = WireFormat.parse(new JSONObject().put("type", "push.notification")
                .put("notification", new JSONObject().put("id", "abc-1").put("title", "T")).toString());
        assertEquals(WireFormat.NOTIFICATION, n.type);
        assertEquals("abc-1", n.key);
        assertEquals("T", n.notification.getString("title"));
        assertEquals("abc-1", WireFormat.parse("{\"type\":\"push.cancel\",\"id\":\"abc-1\"}").key);
        WireFormat.Incoming d = WireFormat.parse("{\"type\":\"push.dismiss\",\"tag\":\"approval:7\"}");
        assertEquals(WireFormat.DISMISS, d.type);
        assertEquals("approval:7", d.key);
    }

    @Test public void refusesAnythingElse() {
        assertEquals("device_lost", WireFormat.parse("{\"type\":\"push.refused\",\"code\":\"device_lost\"}").key);
        assertNull(WireFormat.parse(null));
        assertNull(WireFormat.parse("[]"));
        assertNull(WireFormat.parse("{\"type\":\"push.hello\"}"));
        assertNull(WireFormat.parse("{\"type\":\"push.notification\"}"));
        assertNull(WireFormat.parse("{\"type\":\"push.cancel\",\"id\":\"a b\"}"));
        assertNull(WireFormat.parse("{\"type\":\"push.dismiss\"}"));
        StringBuilder big = new StringBuilder("{\"type\":\"push.cancel\",\"id\":\"a\",\"x\":\"");
        while (big.length() < 70_000) big.append('x');
        assertNull(WireFormat.parse(big.append("\"}").toString()));
    }

    @Test public void pushRefusesChangedDestinationBeforeOpeningSocket() throws Exception {
        WebSocketTransport transport = new WebSocketTransport("https://home.example");
        for (String url : new String[]{"ws://home.example/ws", "wss://other.example/ws", "wss://home.example:444/ws"}) {
            try { transport.open(url, null); fail(); } catch (SecurityException expected) {}
        }
    }

    @Test public void busUrlFollowsTheBackendScheme() {
        assertEquals("wss://home.example/ws", WebSocketTransport.busUrl("https://home.example"));
        assertNull(WebSocketTransport.busUrl("http://192.0.2.20:3111"));
        assertNull(WebSocketTransport.busUrl(""));
    }

    @Test public void readsAChallengeAndRefusesAMalformedOne() {
        WireFormat.Incoming in = WireFormat.parse("{\"type\":\"push.challenge\",\"id\":\"c-AbC_1\",\"nonce\":\"bm9uY2Utbm9uY2Utbm9uY2U\",\"expiresAt\":\"x\"}");
        assertEquals(WireFormat.CHALLENGE, in.type);
        assertEquals("c-AbC_1", in.key);
        assertEquals("bm9uY2Utbm9uY2Utbm9uY2U", in.nonce);
        assertNull(WireFormat.parse("{\"type\":\"push.challenge\",\"id\":\"c-1\",\"nonce\":\"short\"}"));
        assertNull(WireFormat.parse("{\"type\":\"push.challenge\",\"id\":\"c 1\\n\",\"nonce\":\"bm9uY2Utbm9uY2Utbm9uY2U\"}"));
        assertNull(WireFormat.parse("{\"type\":\"push.challenge\",\"id\":\"c-1\",\"nonce\":\"not+base64url/at=all==\"}"));
    }

    @Test public void aHelloCarriesAProofOnlyWhenGivenOne() throws Exception {
        WireFormat.Hello h = new WireFormat.Hello("kim", "phone", "i", "t", 30, null, false, null);
        assertFalse(new JSONObject(WireFormat.hello(h)).has("proof"));
        JSONObject proof = new JSONObject().put("keyId", "device-1").put("nonceId", "c-1")
                .put("signedAt", "2026-12-08T10:00:00Z").put("signature", "sig");
        assertEquals("device-1", new JSONObject(WireFormat.hello(h, proof)).getJSONObject("proof").getString("keyId"));
    }
}
