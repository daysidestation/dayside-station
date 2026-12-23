package dev.daysidestation.dayside.cap.usbkey;

import org.json.JSONObject;
import org.junit.Test;

import java.nio.charset.StandardCharsets;
import java.security.KeyPair;
import java.security.KeyPairGenerator;
import java.security.Signature;
import java.security.spec.ECGenParameterSpec;
import java.util.Base64;
import java.util.Set;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertNull;

public class UsbKeyCertificateTest {
    @Test public void onlyTheSignedDriveCanUnlockAndRevocationStillApplies() throws Exception {
        KeyPairGenerator keys = KeyPairGenerator.getInstance("EC");
        keys.initialize(new ECGenParameterSpec("secp256r1"));
        KeyPair household = keys.generateKeyPair();
        JSONObject claims = new JSONObject().put("v", 1).put("keyId", "key-1")
                .put("vendorId", 23).put("productId", 42).put("serial", "stick-1")
                .put("issuedAt", 1000).put("expiresAt", 3000)
                .put("label", "Household key").put("unlocks", "parent");
        byte[] statement = bytes(claims);
        Signature signer = Signature.getInstance("SHA256withECDSA");
        signer.initSign(household.getPrivate());
        signer.update(statement);
        Base64.Encoder encoder = Base64.getEncoder();
        JSONObject envelope = new JSONObject().put("statement", encoder.encodeToString(statement))
                .put("signature", encoder.encodeToString(signer.sign()));
        byte[] file = bytes(envelope);
        String publicKey = encoder.encodeToString(household.getPublic().getEncoded());

        UsbKeyCertificate.Result accepted =
                UsbKeyCertificate.verify(file, publicKey, 23, 42, "stick-1", Set.of(), 2000);
        assertNull(accepted.reason);
        assertEquals("key-1", accepted.keyId);
        assertEquals("Household key", accepted.label);
        assertEquals("mismatch", UsbKeyCertificate.verify(file, publicKey, 23, 42, "stick-2", Set.of(), 2000).reason);
        assertEquals("revoked", UsbKeyCertificate.verify(file, publicKey, 23, 42, "stick-1", Set.of("key-1"), 2000).reason);
        assertEquals("expired", UsbKeyCertificate.verify(file, publicKey, 23, 42, "stick-1", Set.of(), 3000).reason);
        assertEquals("no-file", UsbKeyCertificate.verify(null, publicKey, 23, 42, "stick-1", Set.of(), 2000).reason);

        claims.put("serial", "stick-2");
        envelope.put("statement", encoder.encodeToString(bytes(claims)));
        assertEquals("signature",
                UsbKeyCertificate.verify(bytes(envelope), publicKey, 23, 42, "stick-2", Set.of(), 2000).reason);
    }

    private static byte[] bytes(JSONObject json) {
        return json.toString().getBytes(StandardCharsets.UTF_8);
    }
}
