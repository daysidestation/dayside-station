package net.kckern.supervisionguard;

import java.nio.charset.StandardCharsets;
import org.json.JSONException;
import org.json.JSONObject;

/** Household supervision wire format. Transport and device policy APIs stay in the service. */
final class LeaseProtocol {
    static byte[] request(String target, boolean ready, boolean blocked, long epoch, long revision)
            throws JSONException {
        JSONObject ack = new JSONObject().put("protocol", 1).put("capabilityReady", ready)
                .put("blocked", blocked).put("epoch", epoch).put("commandRevision", revision);
        return new JSONObject().put("packageName", target).put("ack", ack)
                .toString().getBytes(StandardCharsets.UTF_8);
    }

    static void apply(LeaseDeadline lease, JSONObject reply, long started, long now) throws JSONException {
        if (reply.getInt("protocol") != 1) throw new IllegalArgumentException();
        lease.accept(started, now, reply.getLong("epoch"), reply.getLong("commandRevision"),
                reply.getBoolean("blockedCommand"), reply.getBoolean("allowed"), reply.getLong("leaseMs"));
    }
}
