package dev.daysidestation.dayside.cap.pushreceiver;

import static org.junit.Assert.*;

import dev.daysidestation.dayside.core.ProofStatement;
import dev.daysidestation.dayside.core.spi.IdentityConfirmation;

import org.json.JSONObject;
import org.junit.Test;

import java.util.concurrent.atomic.AtomicReference;

public class CarReplyPresserTest {
    private static final String AT = "2026-12-08T19:30:00-08:00";

    private static CarReplyPresser.Outcome reply(HelloProverTest.SoftwareKey key, ApprovalTest.FakePoster poster,
                                                 String nonceId, String nonce, String text) {
        AtomicReference<CarReplyPresser.Outcome> out = new AtomicReference<>();
        new CarReplyPresser(() -> key, poster, () -> "phone", () -> AT, line -> { })
                .reply("m-1", nonceId, nonce, text, out::set);
        return out.get();
    }

    @Test public void signsAPressOverTheReplyWithTheDeviceKeyAndPostsIt() throws Exception {
        HelloProverTest.SoftwareKey key = new HelloProverTest.SoftwareKey();
        ApprovalTest.FakePoster poster = new ApprovalTest.FakePoster();
        CarReplyPresser.Outcome o = reply(key, poster, "ch-1", "nonce-1", "  close it ");
        assertTrue(o.sent);
        IdentityConfirmation.Request asked = key.asked.get(0);
        assertEquals(IdentityConfirmation.Strength.DEVICE, asked.strength);
        assertEquals(ProofStatement.build("phone", key.keyId(IdentityConfirmation.Strength.DEVICE), "notification:press", "m-1",
                ProofStatement.digest("CAR_REPLY", null, "close it"), "nonce-1", AT), asked.statement);
        JSONObject body = new JSONObject(poster.bodies.get(0));
        assertEquals("m-1", body.getString("notificationId"));
        assertEquals("CAR_REPLY", body.getString("actionId"));
        assertEquals("close it", body.getString("reply"));
        assertEquals("phone", body.getString("deviceId"));
        assertEquals("ch-1", body.getJSONObject("proof").getString("nonceId"));
        assertEquals(AT, body.getJSONObject("proof").getString("signedAt"));
        assertFalse(body.has("decision"));
    }

    @Test public void sendsNothingWithoutANonceOrWords() throws Exception {
        HelloProverTest.SoftwareKey key = new HelloProverTest.SoftwareKey();
        ApprovalTest.FakePoster poster = new ApprovalTest.FakePoster();
        assertEquals("NO_NONCE", reply(key, poster, null, null, "hi").code);
        assertEquals("REPLY_INVALID", reply(key, poster, "ch-1", "n", "   ").code);
        assertTrue(poster.bodies.isEmpty());
        assertTrue(key.asked.isEmpty());
    }

    @Test public void saysWhatHomeRefused() throws Exception {
        HelloProverTest.SoftwareKey key = new HelloProverTest.SoftwareKey();
        ApprovalTest.FakePoster poster = new ApprovalTest.FakePoster();
        poster.status = 401;
        poster.reply = "{\"ok\":false,\"code\":\"DEVICE_UNAUTHORIZED\"}";
        CarReplyPresser.Outcome o = reply(key, poster, "ch-1", "n", "hi");
        assertFalse(o.sent);
        assertEquals("DEVICE_UNAUTHORIZED", o.code);
    }
}
