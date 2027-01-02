package dev.daysidestation.dayside.cap.midibridge;

import org.json.JSONException;
import org.json.JSONObject;

/**
 * One pass of the piano doctor over the five layers between the piano and the page,
 * each with its own witness. The first layer that fails is the verdict.
 *
 * <pre>
 *   1 router reachable      its state API answers; a router whose API is dead but whose Bluetooth
 *                           still carries the piano's echo is no fault
 *   2 piano on its USB      the router lists `usb` among its active inputs
 *   3 tablet linked         Android says CONNECTED and the router has a Bluetooth MIDI client
 *                           (a linked tablet the router lists with no subscription is a stale
 *                           GATT cache; one that is subscribed but unbonded needs a new pairing)
 *   4 delivery              the piano echoes the probe note
 *   5 page listening        the page is subscribed and took from the bridge lately
 * </pre>
 *
 * Layers 1 and 2 are unknown (null) when no router address is set; they are then
 * skipped rather than failed.
 */
final class DoctorCheck {
    static final String OK = "ok";
    static final String JAMCORDER_UNREACHABLE = "jamcorder-unreachable";
    static final String PIANO_OFF_USB = "piano-off-usb";
    static final String BLE_DOWN = "ble-down";
    /** The thread that runs the Bluetooth link is stuck in a system call: nothing short of restarting the tablet frees it. */
    static final String TABLET_STUCK = "tablet-stuck";
    static final String BLE_ZOMBIE = "ble-zombie";
    /** Linked, and the router lists the tablet, but no client has a MIDI subscription: the tablet's GATT cache is stale. */
    static final String BLE_STALE_CACHE = "ble-stale-cache";
    /** The router sees a subscribed client, the echo fails, and the tablet has lost its bond with the router. */
    static final String BLE_UNBONDED = "ble-unbonded";
    /**
     * The piano is on USB and takes the probe (the router's `usb.out` rises) but sends nothing back
     * (`usb.in` stays flat). Bluetooth cannot cure it; the piano's power does.
     */
    static final String PIANO_SILENT = "piano-silent";
    static final String PAGE_DEAF = "page-deaf";
    /**
     * Published, never judged: the raw verdict failed but is not yet a fault. Either the piano
     * came back on USB and is still booting, or one probe failed and a second check will
     * confirm it. No advice, no incident, no fix. The raw verdict stays in {@link #rawVerdict}.
     */
    static final String CHECKING = "checking";

    static final String ECHO_OK = "ok";
    static final String ECHO_TIMEOUT = "timeout";
    static final String ECHO_NOT_SENT = "not-sent";

    /** A visible page that has not polled the bridge for this long is deaf. It polls every second. */
    static final long PAGE_STALE_MS = 10_000;

    long atMs;
    String source;
    Boolean jamcorderUp;
    /** With the router's API dead: does it still answer ping? True = hung, false = off the network, null = not known. */
    Boolean jamcorderPings;
    Boolean pianoOnUsb;
    boolean bleConnected;
    /** The connector has stopped running its jobs, so no reconnect can happen. */
    boolean connectorStuck;
    Boolean jamcorderSeesTablet;
    /** All Bluetooth clients the router lists, subscribed or not; -1 when unknown. */
    int jamcorderClients = -1;
    /** Clients with a MIDI subscription; -1 when unknown. */
    int jamcorderSubscribed = -1;
    /** The largest client MTU; -1 when none or unknown. */
    int jamcorderMtu = -1;
    /** Is the tablet bonded to the router? Null when unknown. */
    Boolean tabletBonded;
    /** The router's USB counters read before and after the probe; -1 when not read. */
    long usbInBefore = -1, usbOutBefore = -1, usbInAfter = -1, usbOutAfter = -1;
    /** The probe went out to the piano over USB and nothing came back. Set only from two valid reads. */
    boolean pianoSilent;
    String echo = ECHO_NOT_SENT;
    long bytesInSinceLast;
    boolean pageVisible;
    boolean pageSubscribed;
    long pageLastFrameAgoMs = -1;
    long jamcorderUptimeS = -1;
    int bleReconnects;
    long bleUptimeS;
    Integer wifiRssi;
    String thermal;
    /** What the page and the incident see: the raw verdict, or {@link #CHECKING} while it is unconfirmed. */
    String verdict;
    /** The first failing layer as read, before the boot grace and the confirmation. */
    String rawVerdict;

    /** The first failing layer. */
    static String verdictOf(DoctorCheck c) {
        if (Boolean.FALSE.equals(c.jamcorderUp) && !(c.bleConnected && ECHO_OK.equals(c.echo))) return JAMCORDER_UNREACHABLE;
        if (Boolean.FALSE.equals(c.pianoOnUsb)) return PIANO_OFF_USB;
        if (c.connectorStuck && !(c.bleConnected && ECHO_OK.equals(c.echo))) return TABLET_STUCK;
        if (!c.bleConnected) return BLE_DOWN;
        if (Boolean.FALSE.equals(c.jamcorderSeesTablet) || !ECHO_OK.equals(c.echo)) {
            // MIDI that arrived since the last check is the piano answering, whatever the probe saw.
            if (c.pianoSilent && !ECHO_OK.equals(c.echo) && c.bytesInSinceLast == 0) return PIANO_SILENT;
            if (c.jamcorderClients >= 1 && c.jamcorderSubscribed == 0) return BLE_STALE_CACHE;
            if (c.jamcorderSubscribed >= 1 && !ECHO_OK.equals(c.echo) && Boolean.FALSE.equals(c.tabletBonded)) return BLE_UNBONDED;
            return BLE_ZOMBIE;
        }
        if (c.pageVisible && (!c.pageSubscribed || c.pageLastFrameAgoMs < 0 || c.pageLastFrameAgoMs > PAGE_STALE_MS))
            return PAGE_DEAF;
        return OK;
    }

    static boolean bluetooth(String verdict) {
        return BLE_DOWN.equals(verdict) || BLE_ZOMBIE.equals(verdict)
                || BLE_STALE_CACHE.equals(verdict) || BLE_UNBONDED.equals(verdict);
    }

    /**
     * Did the probe reach the piano and get no answer? True only when both reads are valid,
     * {@code usb.out} rose and {@code usb.in} did not.
     */
    static boolean silentBetween(long inBefore, long outBefore, long inAfter, long outAfter) {
        if (inBefore < 0 || outBefore < 0 || inAfter < 0 || outAfter < 0) return false;
        return outAfter > outBefore && inAfter <= inBefore;
    }

    /** Only these verdicts have a fix the app may apply. The piano's power and the router are a person's. */
    static boolean fixable(String verdict) {
        return bluetooth(verdict) || PAGE_DEAF.equals(verdict) || TABLET_STUCK.equals(verdict);
    }

    /** What the page tells a person, or null when there is nothing for them to do. */
    static String advice(String verdict) {
        if (PIANO_OFF_USB.equals(verdict)) return "Turn the piano off and on again.";
        if (PIANO_SILENT.equals(verdict)) return "The piano stopped answering. Restarting the piano.";
        if (TABLET_STUCK.equals(verdict)) return "The tablet's Bluetooth has frozen. Tap Fix to restart the tablet.";
        if (BLE_UNBONDED.equals(verdict)) return "Tap Fix to pair the tablet with the piano again.";
        return null;
    }

    /** A router away for less than this may only be restarting. */
    static final long BOX_RESTART_MS = 3 * 60_000L;
    static final String BOX_UP = "up", BOX_HUNG = "hung", BOX_OFF_NETWORK = "off-network", BOX_UNKNOWN = "unknown";

    /** The router as a person would describe it. */
    String box() {
        if (jamcorderUp == null) return BOX_UNKNOWN;
        if (jamcorderUp) return BOX_UP;
        return jamcorderPings == null ? BOX_UNKNOWN : jamcorderPings ? BOX_HUNG : BOX_OFF_NETWORK;
    }

    /** What to do about a router that has been away this long: waiting is right only while it may be restarting. */
    static String boxAdvice(String box, long awayMs) {
        if (awayMs < BOX_RESTART_MS) return "The MIDI box is off or restarting. Wait a minute.";
        String step = "Unplug the MIDI box's power, wait 10 seconds, then plug it back in.";
        if (BOX_HUNG.equals(box)) return "The MIDI box has frozen. " + step;
        if (BOX_OFF_NETWORK.equals(box)) return "The MIDI box is off or has lost its Wi-Fi. Check that it has power. " + step;
        return "The MIDI box isn't answering. " + step;
    }

    JSONObject toJson() throws JSONException {
        return new JSONObject()
                .put("verdict", verdict)
                .put("rawVerdict", rawVerdict == null ? verdict : rawVerdict)
                .put("source", source)
                .put("jamcorderUp", nullable(jamcorderUp))
                .put("box", box())
                .put("pianoOnUsb", nullable(pianoOnUsb))
                .put("bleConnected", bleConnected)
                .put("connectorStuck", connectorStuck)
                .put("jamcorderSeesTablet", nullable(jamcorderSeesTablet))
                .put("jamcorderClients", jamcorderClients)
                .put("jamcorderSubscribed", jamcorderSubscribed)
                .put("jamcorderMtu", jamcorderMtu)
                .put("tabletBonded", nullable(tabletBonded))
                .put("usbIn", usbInAfter)
                .put("usbOut", usbOutAfter)
                .put("echo", echo)
                .put("bytesInSinceLast", bytesInSinceLast)
                .put("pageSubscribed", pageVisible ? pageSubscribed : JSONObject.NULL)
                .put("pageLastFrameAgoMs", pageVisible ? pageLastFrameAgoMs : JSONObject.NULL)
                .put("pageVisible", pageVisible)
                .put("jamcorderUptimeS", jamcorderUptimeS)
                .put("bleReconnects", bleReconnects)
                .put("bleUptimeS", bleUptimeS)
                .put("wifiRssi", nullable(wifiRssi))
                .put("thermal", nullable(thermal));
    }

    /** {up, clients, subscribed, mtu} for GET /doctor and the page. Unknowns are null (up) or -1. */
    JSONObject jamcorderJson() throws JSONException {
        return new JSONObject().put("up", nullable(jamcorderUp)).put("box", box()).put("clients", jamcorderClients)
                .put("subscribed", jamcorderSubscribed).put("mtu", jamcorderMtu)
                .put("usbIn", usbInAfter).put("usbOut", usbOutAfter);
    }

    private static Object nullable(Object v) { return v == null ? JSONObject.NULL : v; }
}
