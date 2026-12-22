package dev.daysidestation.dayside.cap.pushreceiver;

import static org.junit.Assert.*;

import org.json.JSONObject;
import org.junit.Test;

import java.util.ArrayList;
import java.util.List;

public class CarPortTest {
    private final List<String> said = new ArrayList<>();
    private int reads;

    private final CarPort.Conversation conversation = new CarPort.Conversation() {
        @Override public void replied(String text) { said.add("you: " + text); }
        @Override public void note(String text) { said.add("phone: " + text); }
        @Override public void read() { reads++; }
    };

    private CarPort port(ApprovalTest.FakePoster poster) throws Exception {
        HelloProverTest.SoftwareKey key = new HelloProverTest.SoftwareKey();
        return new CarPort(new CarReplyPresser(() -> key, poster, () -> "phone", () -> "2026-12-08T19:30:00-08:00", line -> { }), conversation);
    }

    @Test public void aReplyShowsAtOnceAndIsSent() throws Exception {
        ApprovalTest.FakePoster poster = new ApprovalTest.FakePoster();
        JSONObject out = new JSONObject(port(poster).handle(new JSONObject()
                .put("op", "reply").put("notificationId", "m-1").put("nonceId", "ch-1").put("nonce", "n").put("reply", "close it").toString()));
        assertTrue(out.getBoolean("ok"));
        assertEquals(java.util.Arrays.asList("you: close it"), said);
        assertEquals(1, poster.bodies.size());
    }

    @Test public void aReplyHomeRefusedIsFollowedByWhy() throws Exception {
        ApprovalTest.FakePoster poster = new ApprovalTest.FakePoster();
        poster.status = 401;
        poster.reply = "{\"ok\":false,\"code\":\"DEVICE_UNAUTHORIZED\"}";
        JSONObject out = new JSONObject(port(poster).handle(new JSONObject()
                .put("op", "reply").put("notificationId", "m-1").put("nonceId", "ch-1").put("nonce", "n").put("reply", "hi").toString()));
        assertFalse(out.getBoolean("ok"));
        assertEquals("DEVICE_UNAUTHORIZED", out.getString("code"));
        assertEquals(java.util.Arrays.asList("you: hi", "phone: Home did not take that reply."), said);
    }

    @Test public void markAsReadClearsTheConversation() throws Exception {
        JSONObject out = new JSONObject(port(new ApprovalTest.FakePoster()).handle("{\"op\":\"read\"}"));
        assertTrue(out.getBoolean("ok"));
        assertEquals(1, reads);
    }
}
