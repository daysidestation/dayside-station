package dev.daysidestation.dayside.cap.nativehome;

import org.junit.Test;
import org.json.JSONObject;
import static org.junit.Assert.*;

public class EscapeClientTest {
    @Test public void unsafeDestinationsOrMissingCredentials() {
        assertFalse(new EscapeClient("http://example.org","tab","test").available());
        assertFalse(new EscapeClient("https://example.org","tab","").available());
        assertFalse(new EscapeClient("https://example.org","..","test").available());
        assertTrue(new EscapeClient("https://example.org","tab","test").available());
    }

    @Test public void onlyExplicitSuccessForThisOperation() throws Exception {
        String ok = "{\"ok\":true}";
        for (int status : new int[]{201,302,307,401,500}) {
            assertThrows(Exception.class, () -> EscapeClient.parse(status, ok));
        }
        assertThrows(Exception.class, () -> EscapeClient.parse(200, "bad"));
        assertThrows(Exception.class, () -> EscapeClient.parse(200, ok + "broken"));
        assertThrows(Exception.class, () -> EscapeClient.parse(200, "{ok:true}"));
        assertThrows(Exception.class, () -> EscapeClient.parse(200, "{'state':'approved'}"));
        JSONObject code = EscapeClient.parse(200, ok);
        JSONObject take = EscapeClient.parse(200, "{\"state\": \"approved\"}");
        assertTrue(EscapeClient.approved("code", EscapeClient.parse(200, "{\"ok\": true}")));
        assertThrows(Exception.class, () -> EscapeClient.parse(200, "{\"ok\":\ftrue}"));
        assertThrows(Exception.class, () -> EscapeClient.parse(200, "{\"state\":\f\"approved\"}"));
        assertTrue(EscapeClient.approved("code", code));
        assertTrue(EscapeClient.approved("take", take));
        assertFalse(EscapeClient.approved("cancel", code));
        assertFalse(EscapeClient.approved("code", take));
        assertFalse(EscapeClient.approved("take", code));
        assertFalse(EscapeClient.approved("code", new JSONObject().put("ok","true")));
        assertFalse(EscapeClient.approved("take", new JSONObject()));
    }
}
