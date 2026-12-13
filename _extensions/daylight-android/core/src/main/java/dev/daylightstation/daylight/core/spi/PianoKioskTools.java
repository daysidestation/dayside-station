package dev.daylightstation.daylight.core.spi;

import org.json.JSONObject;

/** Operations used by the piano kiosk. Each capable module supplies only its own service. */
public final class PianoKioskTools {
    private PianoKioskTools() {}
    public interface Bluetooth { JSONObject request(String action, String body); }
    public interface MidiTap { JSONObject snapshot(); }
    public interface Volume { JSONObject check() throws org.json.JSONException; }
    public interface Wifi { JSONObject snapshot(); }
    /** The piano link's echo check: its latest result, and a probe that runs off the caller's thread. */
    public interface MidiLoopback {
        /** {outVerified, lastEchoAgoMs, rttMs}. */
        JSONObject snapshot();
        /** Start one echo probe. False when one is running or there is no link. The result shows in the next snapshot. */
        boolean probe();
    }
    /** The speaker link's state ({@code GET /speaker}'s speaker object), or null when there is none. */
    public interface Speaker { JSONObject status(); }
}
