package dev.daysidestation.dayside.cap.usbkey;

import org.json.JSONObject;

import java.nio.charset.StandardCharsets;
import java.security.KeyFactory;
import java.security.Signature;
import java.security.spec.X509EncodedKeySpec;
import java.util.Base64;
import java.util.Set;

/** Verifies a DAYLIGHT.KEY envelope against trusted USB identity and household state. */
final class UsbKeyCertificate {
    static final int MAX_BYTES = 8192;

    static final class Result {
        final String reason;
        final String keyId;
        final String label;

        private Result(String reason, String keyId, String label) {
            this.reason = reason;
            this.keyId = keyId;
            this.label = label;
        }

        static Result refused(String reason) {
            return new Result(reason, null, null);
        }
    }

    private UsbKeyCertificate() { }

    static Result verify(byte[] file, String publicKey, int vendorId, int productId, String serial,
                         Set<String> revoked, long now) {
        if (serial == null || serial.isEmpty()) return Result.refused("no-permission");
        if (file == null) return Result.refused("no-file");
        if (file.length > MAX_BYTES || publicKey == null || publicKey.isEmpty()) {
            return Result.refused("signature");
        }
        try {
            JSONObject envelope = new JSONObject(new String(file, StandardCharsets.UTF_8));
            Base64.Decoder decoder = Base64.getDecoder();
            byte[] statement = decoder.decode(envelope.getString("statement"));
            byte[] signed = decoder.decode(envelope.getString("signature"));
            Signature verifier = Signature.getInstance("SHA256withECDSA");
            verifier.initVerify(KeyFactory.getInstance("EC").generatePublic(
                    new X509EncodedKeySpec(decoder.decode(publicKey))));
            verifier.update(statement);
            if (!verifier.verify(signed)) return Result.refused("signature");

            JSONObject claims = new JSONObject(new String(statement, StandardCharsets.UTF_8));
            String id = claims.getString("keyId");
            String label = claims.getString("label");
            long issued = claims.getLong("issuedAt");
            if (claims.getInt("v") != 1 || !"parent".equals(claims.getString("unlocks"))
                    || id.isEmpty() || label.isEmpty() || issued <= 0 || !claims.has("expiresAt")) {
                return Result.refused("signature");
            }
            if (vendorId != claims.getInt("vendorId") || productId != claims.getInt("productId")
                    || !serial.equals(claims.getString("serial"))) return Result.refused("mismatch");
            if (revoked.contains(id)) return Result.refused("revoked");
            if (!claims.isNull("expiresAt") && now >= claims.getLong("expiresAt")) {
                return Result.refused("expired");
            }
            return new Result(null, id, label);
        } catch (Exception invalid) {
            return Result.refused("signature");
        }
    }
}
