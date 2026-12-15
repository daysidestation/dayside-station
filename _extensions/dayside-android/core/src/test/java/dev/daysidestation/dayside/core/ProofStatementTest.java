package dev.daysidestation.dayside.core;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertTrue;
import static org.junit.Assert.fail;

import org.json.JSONArray;
import org.json.JSONObject;
import org.junit.Test;

import java.io.File;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.security.KeyFactory;
import java.security.PublicKey;
import java.security.Signature;
import java.security.spec.X509EncodedKeySpec;
import java.util.Base64;

/** The phone's statement bytes against the fixture the backend tests too. */
public class ProofStatementTest {
    private static JSONObject fixture() throws Exception {
        // Unit tests run in the module's directory: core/ of _extensions/dayside-android.
        File f = new File("../../../shared/contracts/fixtures/proof-statement.json");
        assertTrue("fixture at " + f.getCanonicalPath(), f.isFile());
        return new JSONObject(new String(Files.readAllBytes(f.toPath()), StandardCharsets.UTF_8));
    }

    /** org.json values as plain Map / List / scalars (android.jar's org.json has no toMap). */
    private static Object plain(Object json) throws Exception {
        if (json == JSONObject.NULL) return null;
        if (json instanceof JSONObject) {
            JSONObject o = (JSONObject) json;
            java.util.Map<String, Object> map = new java.util.HashMap<>();
            java.util.Iterator<String> keys = o.keys();
            while (keys.hasNext()) {
                String k = keys.next();
                map.put(k, plain(o.get(k)));
            }
            return map;
        }
        if (json instanceof JSONArray) {
            JSONArray a = (JSONArray) json;
            java.util.List<Object> list = new java.util.ArrayList<>();
            for (int i = 0; i < a.length(); i++) list.add(plain(a.get(i)));
            return list;
        }
        return json;
    }

    @Test public void canonicalJsonMatchesTheFixture() throws Exception {
        JSONArray cases = fixture().getJSONArray("canonical");
        for (int i = 0; i < cases.length(); i++) {
            JSONObject c = cases.getJSONObject(i);
            assertEquals(c.getString("json"), ProofStatement.canonicalJson(plain(c.get("value"))));
        }
    }

    @Test public void digestsAndStatementsMatchTheFixture() throws Exception {
        JSONArray cases = fixture().getJSONArray("cases");
        for (int i = 0; i < cases.length(); i++) {
            JSONObject c = cases.getJSONObject(i);
            JSONObject in = c.getJSONObject("input");
            String digest;
            if (in.isNull("decision")) {
                digest = ProofStatement.emptyDigest();
            } else {
                JSONObject d = in.getJSONObject("decision");
                digest = ProofStatement.digest(d.optString("decision", null),
                        d.has("terms") ? plain(d.get("terms")) : null,
                        d.isNull("message") ? null : d.optString("message", null));
            }
            assertEquals(c.getString("name"), c.getString("digest"), digest);
            String statement = ProofStatement.build(in.getString("deviceId"), in.getString("keyId"), in.getString("context"),
                    in.getString("subject"), digest, in.getString("nonce"), in.getString("signedAt"));
            assertEquals(c.getString("name"), c.getString("statement"), statement);
        }
    }

    @Test public void theFixtureSignatureVerifiesHere() throws Exception {
        JSONObject f = fixture();
        JSONObject sig = f.getJSONObject("signature");
        PublicKey key = KeyFactory.getInstance("EC").generatePublic(
                new X509EncodedKeySpec(Base64.getUrlDecoder().decode(sig.getString("publicKeySpki"))));
        Signature verify = Signature.getInstance("SHA256withECDSA");
        verify.initVerify(key);
        String statement = f.getJSONArray("cases").getJSONObject(sig.getInt("statementOf")).getString("statement");
        verify.update(statement.getBytes(StandardCharsets.UTF_8));
        assertTrue(verify.verify(Base64.getUrlDecoder().decode(sig.getString("signature"))));
    }

    @Test public void refusesAFieldWithANewlineAnUnknownContextAndATimeWithoutOffset() {
        String d = ProofStatement.emptyDigest();
        try { ProofStatement.build("phone", "k", "nfc:tap", "a\nb", d, "n", "2026-12-08T10:00:00Z"); fail(); } catch (IllegalArgumentException expected) { }
        try { ProofStatement.build("phone", "k", "approve", "s", d, "n", "2026-12-08T10:00:00Z"); fail(); } catch (IllegalArgumentException expected) { }
        try { ProofStatement.build("phone", "k", "nfc:tap", "s", d, "n", "2026-12-08T10:00:00"); fail(); } catch (IllegalArgumentException expected) { }
    }

    @Test public void signedAtNowHasAnOffsetAndNoFraction() {
        String now = ProofStatement.signedAtNow();
        assertTrue(now, now.matches("\\d{4}-\\d{2}-\\d{2}T\\d{2}:\\d{2}:\\d{2}(Z|[+-]\\d{2}:\\d{2})"));
    }
}
