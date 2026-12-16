package dev.daysidestation.dayside.shellkit;

import dev.daysidestation.dayside.api.PayloadPort;

import org.json.JSONObject;

/**
 * The device picker's two questions to the media service's payload (port "media", ops {@code screens} and
 * {@code screen-session}), for a screen in a capability that has no media client of its own (the NFC tag admin
 * screen's Play button). Blocking: call them off the main thread.
 */
public final class MediaScreens implements TargetPicker.Sessions {
    public static final String PORT = "media";

    @Override public String screens(long waitMs) throws Exception {
        return PayloadPort.named(PORT).call(new JSONObject().put("op", "screens").toString(), waitMs);
    }

    @Override public String screenSession(String device, long waitMs) throws Exception {
        return PayloadPort.named(PORT).call(new JSONObject().put("op", "screen-session").put("device", device).toString(), waitMs);
    }
}
