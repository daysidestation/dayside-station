package dev.daysidestation.dayside.cap.midibridge;

import android.bluetooth.BluetoothDevice;
import android.bluetooth.BluetoothGatt;
import android.bluetooth.BluetoothGattCallback;
import android.bluetooth.BluetoothProfile;
import android.content.Context;
import android.os.Handler;

import dev.daysidestation.dayside.core.Diag;

import org.json.JSONException;
import org.json.JSONObject;

/**
 * Asks Android for its short connection interval on the piano's link.
 *
 * How often the two radios meet is settled anew at each connection, and nothing asked for a short interval, so the
 * trip to the piano and back differed from one connection to the next: the median probe was 48 ms on one and 139 ms
 * on the next (2026-12-30). Android's MIDI service offers no way to ask, so this opens a GATT client beside it, asks,
 * notes the interval that was granted, and closes the client. Closing gives up only this client: the MIDI service
 * still holds the link. The client is not kept, because it would hold up a link that MIDI has lost.
 *
 * Runs on the connector's handler.
 */
final class FastLink {
    private static final String TAG = "PianoBridge-Fast";
    /** Long enough for the link to renegotiate and report. */
    static final long HOLD_MS = 5_000L;

    private final Context ctx;
    private final Handler handler;
    private BluetoothGatt gatt;
    private volatile String asked = "no";
    private volatile int interval = -1, latency = -1;

    FastLink(Context ctx, Handler handler) {
        this.ctx = ctx;
        this.handler = handler;
    }

    void ask(BluetoothDevice dev) {
        release();
        asked = "no";
        interval = latency = -1;
        try {
            BluetoothGatt opened = dev.connectGatt(ctx, false, callback, BluetoothDevice.TRANSPORT_LE);
            gatt = opened;
            if (opened == null) { asked = "refused"; return; }
            handler.postDelayed(() -> { if (gatt == opened) release(); }, HOLD_MS);
        } catch (RuntimeException e) {
            asked = "refused";
            Diag.log(TAG, "no client: " + e);
        }
    }

    /** Lets go of our client only. {@code disconnect()} is not called: the link belongs to the MIDI service. */
    void release() {
        BluetoothGatt held = gatt;
        gatt = null;
        if (held == null) return;
        try { held.close(); } catch (RuntimeException e) { Diag.log(TAG, "close: " + e); }
    }

    private final BluetoothGattCallback callback = new BluetoothGattCallback() {
        @Override public void onConnectionStateChange(BluetoothGatt g, int status, int newState) {
            if (newState != BluetoothProfile.STATE_CONNECTED) return;
            handler.post(() -> {
                if (gatt != g) return;
                asked = g.requestConnectionPriority(BluetoothGatt.CONNECTION_PRIORITY_HIGH) ? "yes" : "refused";
                Diag.log(TAG, "short interval asked: " + asked);
            });
        }

        // Android calls this and leaves it out of its public classes, so there is no @Override to write.
        @SuppressWarnings("unused")
        public void onConnectionUpdated(BluetoothGatt g, int units, int skipped, int timeout, int status) {
            if (status != BluetoothGatt.GATT_SUCCESS) return;
            interval = units;
            latency = skipped;
            Diag.log(TAG, "interval " + intervalMs(units) + " ms, latency " + skipped);
        }
    };

    /** Bluetooth counts the interval in steps of 1.25 ms. */
    static double intervalMs(int units) { return units < 0 ? -1 : units * 1.25; }

    JSONObject status() throws JSONException {
        return new JSONObject().put("asked", asked).put("intervalMs", intervalMs(interval)).put("latency", latency);
    }
}
