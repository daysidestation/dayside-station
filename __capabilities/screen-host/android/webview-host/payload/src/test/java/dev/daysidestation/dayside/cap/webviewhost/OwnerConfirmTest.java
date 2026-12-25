package dev.daysidestation.dayside.cap.webviewhost;

import static org.junit.Assert.*;

import dev.daysidestation.dayside.core.ProofStatement;
import dev.daysidestation.dayside.core.spi.IdentityConfirmation;
import java.util.ArrayList;
import java.util.List;
import java.util.function.Consumer;
import org.json.JSONObject;
import org.junit.Test;

/** Admin's lock as the page asks for it. */
public class OwnerConfirmTest {
    private static final String AT = "2026-12-24T10:00:00-07:00";
    private static final String ASK = "{\"deviceId\":\"phone\",\"context\":\"admin:unlock\",\"subject\":\"sid-1\","
            + "\"title\":\"Approve this\",\"challenge\":{\"id\":\"c-1\",\"nonce\":\"n-1\",\"expiresAt\":\"2026-12-24T17:02:00Z\"}}";

    private final List<JSONObject> answers = new ArrayList<>();
    private boolean ready = true, showing = true;
    private final Key key = new Key();
    private final OwnerConfirm confirm = new OwnerConfirm(() -> "phone", () -> key, () -> AT, new OwnerConfirm.Page() {
        @Override public boolean ready() { return ready; }
        @Override public boolean showing(String token) { return showing && "tok".equals(token); }
        @Override public void answer(JSONObject detail) { answers.add(detail); }
    });

    private static final class Key implements IdentityConfirmation {
        String unavailable;
        Request request;
        Consumer<Result> done;
        @Override public Status availability(Strength s) { return unavailable == null ? Status.CONFIRMED : Status.UNAVAILABLE; }
        @Override public String unavailableReason(Strength s) { return unavailable; }
        @Override public String keyId(Strength s) { return s == Strength.UNLOCK ? "unlock-1" : "other"; }
        @Override public void confirm(Request r, Consumer<Result> d) { request = r; done = d; }
    }

    private static IdentityConfirmation.Result result(IdentityConfirmation.Status s, String signature) {
        return IdentityConfirmation.Result.of(s, "unlock-1", signature, null);
    }

    @Test public void theOwnerConfirmsAndThePageGetsTheProof() throws Exception {
        assertTrue(confirm.ask("tok", ASK));
        assertEquals(IdentityConfirmation.Strength.UNLOCK, key.request.strength);
        assertEquals(ProofStatement.build("phone", "unlock-1", "admin:unlock", "sid-1", ProofStatement.emptyDigest(), "n-1", AT),
                key.request.statement);
        assertEquals("the page's own words are not shown", "", key.request.reason);
        key.done.accept(result(IdentityConfirmation.Status.CONFIRMED, "c2ln"));
        assertEquals("sid-1", answers.get(0).getString("subject"));
        JSONObject proof = answers.get(0).getJSONObject("proof");
        assertEquals("unlock-1", proof.getString("keyId"));
        assertEquals("c-1", proof.getString("nonceId"));
        assertEquals(AT, proof.getString("signedAt"));
        assertEquals("c2ln", proof.getString("signature"));
    }

    @Test public void nothingButAdminOnThisDeviceIsAskedFor() {
        for (String bad : new String[] { "", "[]", "{}", ASK.replace("admin:unlock", "approval:decide"),
                ASK.replace("\"phone\"", "\"tablet\""), ASK.replace("sid-1", ""), ASK.replace("\"nonce\"", "\"other\"") }) {
            assertFalse(bad, confirm.ask("tok", bad));
        }
        assertNull(key.request);
        assertTrue(answers.isEmpty());
    }

    @Test public void aLockedPhoneOrAnotherAppInFrontIsRefused() {
        ready = false;
        assertFalse(confirm.ask("tok", ASK));
        assertNull(key.request);
    }

    @Test public void onePromptAtATime() {
        assertTrue(confirm.ask("tok", ASK));
        assertFalse(confirm.ask("tok", ASK));
        key.done.accept(result(IdentityConfirmation.Status.CANCELLED, null));
        assertEquals("cancelled", answers.get(0).optString("reason"));
        assertTrue("free again after the answer", confirm.ask("tok", ASK));
    }

    @Test public void aPageThatIsGoneGetsNoSignature() {
        confirm.ask("tok", ASK);
        showing = false;
        key.done.accept(result(IdentityConfirmation.Status.CONFIRMED, "c2ln"));
        assertTrue(answers.isEmpty());
    }

    @Test public void eachReasonThePageCanGet() {
        String[][] cases = { { IdentityConfirmation.NONE_ENROLLED, "no_lock" }, { IdentityConfirmation.NO_HARDWARE, "no_lock" },
                { IdentityConfirmation.KEY_NOT_ACTIVE, "not_ready" }, { IdentityConfirmation.KEY_INVALIDATED, "not_ready" } };
        for (String[] c : cases) {
            answers.clear();
            key.unavailable = c[0];
            assertTrue(confirm.ask("tok", ASK));
            assertEquals(c[0], c[1], answers.get(0).optString("reason"));
        }
        key.unavailable = null;
        answers.clear();
        confirm.ask("tok", ASK);
        key.done.accept(result(IdentityConfirmation.Status.FAILED, null));
        assertEquals("failed", answers.get(0).optString("reason"));
    }
}
