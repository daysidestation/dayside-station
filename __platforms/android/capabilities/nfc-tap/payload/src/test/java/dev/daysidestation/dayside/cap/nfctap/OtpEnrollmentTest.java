package dev.daysidestation.dayside.cap.nfctap;

import org.json.JSONObject;
import org.json.JSONArray;
import org.junit.Test;
import java.time.Instant;
import java.util.*;
import java.io.IOException;
import static org.junit.Assert.*;

public class OtpEnrollmentTest {
    private static final String SEED = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
    private final List<String> calls = new ArrayList<>();
    private boolean present = true, failWrite, mismatch, loseReply, loseCard, uncertain, lostIssue, invalidSettings, expired;
    private String subject, written;
    private boolean active = true, cancelDuringProof, cancelDuringIssue;
    private final CardProgrammer.Session card = new CardProgrammer.Session() {
        public String model() { return "Test"; }
        public boolean present() { return present; }
        public void close() { present = false; }
        public void write(char[] key, String algorithm, int digits, int period) throws IOException {
            assertEquals("SHA1", algorithm);
            assertEquals(6, digits);
            assertEquals(30, period);
            if (failWrite) throw new IOException();
            written = new String(key);
        }
    };

    private OtpEnrollment.Reply post(JSONObject body) throws Exception {
        String op = body.getString("op");
        calls.add(op);
        JSONObject ok = new JSONObject().put("ok", true);
        String expiry = Instant.now().plusSeconds(expired ? -1 : 120).toString();
        if (op.equals("options")) ok.put("owners", new JSONArray().put(new JSONObject().put("type","role").put("id","parent")));
        if (op.equals("issue")) {
            String expected = "issue:role:parent:" + UUID.fromString(body.getString("requestId"));
            if (!body.has("proof")) return new OtpEnrollment.Reply(428, new JSONObject().put("ok",false)
                    .put("code","CONFIRMATION_REQUIRED").put("context","otp:enroll").put("subject",mismatch ? "other" : expected)
                    .put("challenge",new JSONObject().put("id","id").put("nonce","nonce").put("expiresAt",expiry)));
            assertEquals(expected, subject);
            if (lostIssue) throw new IOException();
            if (loseCard) present = false;
            if (cancelDuringIssue) active = false;
            ok.put("enrollmentId",UUID.randomUUID().toString()).put("secret",SEED).put("algorithm","SHA1")
                    .put("digits",invalidSettings ? 8 : 6).put("period",30).put("expiresAt",expiry);
        }
        if (op.equals("confirm")) {
            if (loseReply) throw new IOException();
            if (uncertain) return new OtpEnrollment.Reply(500,new JSONObject().put("code","COMMIT_UNCERTAIN"));
            if (!body.getString("code").equals("012345")) return new OtpEnrollment.Reply(422,
                    new JSONObject().put("ok",false).put("code","WRONG_CODE").put("attemptsRemaining",2));
        }
        return new OtpEnrollment.Reply(200,ok);
    }

    private final OtpEnrollment flow = new OtpEnrollment(this::post, (context, value, reason, challenge) -> {
        assertEquals("otp:enroll",context);
        subject = value;
        if (cancelDuringProof) active = false;
        return new JSONObject().put("signature","signed");
    }, () -> active, tag -> card);

    @Test public void unsupportedNeverContactsHome() throws Exception {
        OtpEnrollment unsupported = new OtpEnrollment(this::post,null,()->true,new ProtectimusSlimMiniProgrammer());
        assertTrue(unsupported.supportStatus().contains("Protectimus Slim MINI"));
        assertNull(unsupported.scan(null));
        assertTrue(calls.isEmpty());
    }

    @Test public void exactProgramAndConfirmation() throws Exception {
        assertEquals("Test", flow.scan(null));
        assertEquals("role · parent",flow.owners().get(0));
        flow.program(0);
        assertEquals(SEED,written);
        assertEquals(2,flow.confirm("000000"));
        assertEquals(0,flow.confirm("012345"));
        assertEquals(Arrays.asList("options","issue","issue","confirm","confirm"),calls);
    }

    private void programFails() throws Exception {
        flow.scan(null);
        flow.owners();
        assertThrows(Exception.class, () -> flow.program(0));
        assertNull(written);
    }
    @Test public void cancelDuringProofStopsBeforeSeedRequest() throws Exception {
        cancelDuringProof = true;
        programFails();
        assertEquals(Arrays.asList("options","issue"),calls);
    }
    @Test public void cancelDuringIssueDiscardsReturnedSeedAndCancels() throws Exception {
        cancelDuringIssue = true;
        programFails();
        assertEquals(Arrays.asList("options","issue","issue","cancel"),calls);
    }
    @Test public void lostIssueIsNeverRetried() throws Exception {
        lostIssue = true;
        programFails();
        assertThrows(Exception.class, () -> flow.program(0));
        assertEquals(Arrays.asList("options","issue","issue"),calls);
    }
    @Test public void invalidParametersCancelBeforeWriting() throws Exception {
        invalidSettings = true;
        programFails();
        assertTrue(calls.contains("cancel"));
    }
    @Test public void expiredChallengeNeverSigned() throws Exception {
        expired = true;
        programFails();
        assertNull(subject);
        assertEquals(Arrays.asList("options","issue"),calls);
    }
    @Test public void lostSessionCancels() throws Exception {
        loseCard = true;
        programFails();
        assertEquals(Arrays.asList("options","issue","issue","cancel"),calls);
    }
    @Test public void failedWriteCancels() throws Exception {
        failWrite = true;
        programFails();
        assertTrue(calls.contains("cancel"));
    }
    @Test public void wrongSubjectNeverSigned() throws Exception {
        mismatch = true;
        programFails();
        assertNull(subject);
        assertEquals(Arrays.asList("options","issue"),calls);
    }
    @Test public void cancelledCannotConfirm() throws Exception {
        flow.scan(null);
        flow.owners();
        flow.program(0);
        flow.cancel();
        assertThrows(Exception.class, () -> flow.confirm("012345"));
        assertTrue(calls.contains("cancel"));
        assertFalse(calls.contains("confirm"));
    }
    private void ambiguous() throws Exception {
        flow.scan(null);
        flow.owners();
        flow.program(0);
        assertEquals(-1,flow.confirm("012345"));
        assertThrows(Exception.class, () -> flow.confirm("012345"));
        assertEquals(1, Collections.frequency(calls,"confirm"));
    }
    @Test public void lostConfirmation() throws Exception { loseReply = true; ambiguous(); }
    @Test public void uncertainCommit() throws Exception { uncertain = true; ambiguous(); }
}
