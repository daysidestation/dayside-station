package dev.daysidestation.dayside.cap.nfctap;
import static org.junit.Assert.*;
import org.junit.Test;
import org.json.JSONObject;
import org.json.JSONArray;
import java.util.Arrays;
import java.util.List;
import java.time.Instant;
import java.io.IOException;

public class CardAssignmentsTest {
    private final String revision = new String(new char[43]).replace('\0','x');
    private boolean mismatch, signed, committed;
    private final List<String> users = Arrays.asList("user:sam", "user:alex");
    private OtpEnrollment.Reply post(JSONObject request) throws Exception {
        JSONObject body = new JSONObject().put("ok",true);
        if ("assignments".equals(request.getString("op"))) {
            JSONArray options = new JSONArray();
            for (String name : Arrays.asList("sam","alex","kelly")) options.put(new JSONObject().put("type","user").put("id",name));
            options.put(new JSONObject().put("type","role").put("id","coach"));
            body.put("owners",options).put("cards",new JSONArray().put(new JSONObject().put("id","personal-card")
                .put("revision",revision).put("owners",new JSONArray().put(options.get(2)))));
            return new OtpEnrollment.Reply(200,body);
        }
        assertEquals("assign",request.getString("op"));
        assertEquals("personal-card",request.getString("cardId"));
        assertEquals(revision,request.getString("revision"));
        assertFalse(request.has("secret"));
        if (request.has("proof")) {
            assertTrue(signed);
            committed=true;
            return new OtpEnrollment.Reply(200,body);
        }
        String subject="assign:"+request.getString("requestId")+":w2znOw9CI9fx6F2hccELSV-ChMplnxpUSbWD1UHERXo";
        return new OtpEnrollment.Reply(428,body.put("ok",false).put("code","CONFIRMATION_REQUIRED")
            .put("context","otp:assign").put("subject",mismatch?"other":subject).put("challenge",new JSONObject()
                .put("id","id").put("nonce","nonce").put("expiresAt",Instant.now().plusSeconds(30).toString())));
    }
    private final CardAssignments client = new CardAssignments(this::post,(ctx,sub,why,challenge)->{
        assertEquals("otp:assign",ctx);
        signed=true;
        return new JSONObject().put("signature","test");
    },()->true);
    @Test public void changesOnePersonToTwoWithBoundProof() throws Exception {
        client.load();
        assertEquals(Arrays.asList("user:kelly"),client.current("personal-card"));
        client.save("personal-card",users);
        assertTrue(committed);
    }
    @Test public void wontSignSubstitutionOrMixedScope() throws Exception {
        client.load();
        assertThrows(IOException.class,()->client.save("personal-card",Arrays.asList("role:coach","user:alex")));
        assertThrows(IOException.class,()->client.save("personal-card",Arrays.asList("user:alex","user:alex")));
        assertThrows(IOException.class,()->client.save("personal-card",Arrays.asList("user:unknown")));
        mismatch=true;
        assertThrows(IOException.class,()->client.save("personal-card",users));
        assertFalse(signed);
        assertFalse(committed);
    }
}
