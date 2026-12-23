package dev.daysidestation.dayside.cap.pushreceiver;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

import dev.daysidestation.dayside.core.spi.IdentityConfirmation;

import org.json.JSONObject;
import org.junit.Test;

import java.nio.charset.StandardCharsets;
import java.security.KeyPair;
import java.security.KeyPairGenerator;
import java.security.Signature;
import java.security.spec.ECGenParameterSpec;
import java.util.ArrayList;
import java.util.Base64;
import java.util.List;
import java.util.function.Consumer;

public class HelloProverTest {
    private static final String NONCE = "bm9uY2Utbm9uY2Utbm9uY2Utbm9uY2U";
    private static final String AT = "2026-12-08T10:00:00-08:00";

    /** A device key in memory that signs whatever it is asked, at DEVICE strength. */
    static final class SoftwareKey implements IdentityConfirmation {
        final KeyPair pair;
        final List<Request> asked = new ArrayList<>();
        String keyId = "device-1";
        Status answer = Status.CONFIRMED;

        SoftwareKey() throws Exception {
            KeyPairGenerator g = KeyPairGenerator.getInstance("EC");
            g.initialize(new ECGenParameterSpec("secp256r1"));
            pair = g.generateKeyPair();
        }

        @Override public void confirm(Request request, Consumer<Result> done) {
            asked.add(request);
            if (answer != Status.CONFIRMED) {
                done.accept(Result.of(answer, null, null, KEY_NOT_ACTIVE));
                return;
            }
            try {
                Signature s = Signature.getInstance("SHA256withECDSA");
                s.initSign(pair.getPrivate());
                s.update(request.statement.getBytes(StandardCharsets.UTF_8));
                done.accept(Result.of(Status.CONFIRMED, keyId, Base64.getUrlEncoder().withoutPadding().encodeToString(s.sign()), null));
            } catch (Exception e) {
                throw new IllegalStateException(e);
            }
        }

        @Override public Status availability(Strength strength) { return Status.CONFIRMED; }
        @Override public String unavailableReason(Strength strength) { return null; }
        @Override public String keyId(Strength strength) { return keyId; }
    }

    @Test public void signsThePushHelloStatementWithTheDeviceKey() throws Exception {
        SoftwareKey key = new SoftwareKey();
        JSONObject proof = new HelloProver(() -> key, () -> AT).prove("phone", "c-abc", NONCE);

        assertEquals("device-1", proof.getString("keyId"));
        assertEquals("c-abc", proof.getString("nonceId"));
        assertEquals(AT, proof.getString("signedAt"));
        IdentityConfirmation.Request r = key.asked.get(0);
        assertEquals(IdentityConfirmation.Strength.DEVICE, r.strength);
        String expected = String.join("\n", "dayside-proof/v1", "phone", "device-1", "push:hello", "c-abc",
                "RBNvo1WzZ4oRRq0W9-hknpT7T8If536DEMBg9hyq_4o", NONCE, AT);
        assertEquals(expected, r.statement);

        Signature v = Signature.getInstance("SHA256withECDSA");
        v.initVerify(key.pair.getPublic());
        v.update(expected.getBytes(StandardCharsets.UTF_8));
        assertTrue(v.verify(Base64.getUrlDecoder().decode(proof.getString("signature"))));
    }

    @Test public void noProviderNoKeyOrARefusalGivesNoProof() throws Exception {
        assertNull(new HelloProver(() -> null, () -> AT).prove("phone", "c-1", NONCE));
        SoftwareKey key = new SoftwareKey();
        key.keyId = null;
        assertNull(new HelloProver(() -> key, () -> AT).prove("phone", "c-1", NONCE));
        SoftwareKey refusing = new SoftwareKey();
        refusing.answer = IdentityConfirmation.Status.UNAVAILABLE;
        assertNull(new HelloProver(() -> refusing, () -> AT).prove("phone", "c-1", NONCE));
    }
}
