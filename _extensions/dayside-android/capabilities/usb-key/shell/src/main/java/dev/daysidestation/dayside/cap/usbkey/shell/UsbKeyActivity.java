package dev.daysidestation.dayside.cap.usbkey.shell;

import android.app.Activity;
import android.content.Intent;
import android.hardware.usb.UsbDevice;
import android.hardware.usb.UsbManager;
import android.os.Bundle;
import android.util.Log;
import android.view.WindowManager;

import dev.daysidestation.dayside.api.PayloadPort;
import dev.daysidestation.dayside.shellkit.PayloadReady;
import dev.daysidestation.dayside.shellkit.ShellStart;

import org.json.JSONArray;
import org.json.JSONObject;

/**
 * A USB key plugged in. Android's USB dispatch starts this activity for a device that
 * matches res/xml/dayside_usb_key.xml (a Yubico key, a flash drive). It reads the device's
 * facts (ids, classes, names; no serial and no data) with whether the app may talk to it,
 * hands {op:"attached", device} to the payload through the port `usb-key`, and closes. The
 * payload decides what a key does. Installed half: it shares no types with the payload, only
 * JSON on the port. Rule for editing: forward, do not decide.
 */
public final class UsbKeyActivity extends Activity {
    static final String PORT = "usb-key";
    private static final String TAG = "DaysideUsbKey";
    private static final long ATTACH_WAIT_MS = 1_000L;

    @Override protected void onCreate(Bundle saved) {
        super.onCreate(saved);
        setShowWhenLocked(true);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_NOT_TOUCHABLE);
        take(getIntent());
    }

    @Override protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        take(intent);
    }

    private void take(Intent intent) {
        UsbDevice d = intent == null ? null : intent.getParcelableExtra(UsbManager.EXTRA_DEVICE);
        if (d == null) {
            finish();
            return;
        }
        JSONObject request;
        try {
            request = new JSONObject().put("op", "attached").put("device", facts(d));
        } catch (Exception impossible) {
            finish();
            return;
        }
        Log.i(TAG, "attached vendor=" + d.getVendorId() + " product=" + d.getProductId());
        ShellStart.ensure(this);
        new Thread(() -> {
            try {
                PayloadReady.Answer ready = PayloadReady.await(PORT);
                if (ready.ready()) PayloadPort.named(PORT).call(request.toString(), ATTACH_WAIT_MS);
                else Log.w(TAG, "the payload is not there: " + ready.state);
            } catch (Throwable failed) {
                Log.w(TAG, "the payload failed on an attach: " + failed.getClass().getSimpleName());
            }
        }, "Dayside-usb-key").start();
        finish();
    }

    private JSONObject facts(UsbDevice d) throws Exception {
        JSONArray classes = new JSONArray();
        for (int i = 0; i < d.getInterfaceCount(); i++) classes.put(d.getInterface(i).getInterfaceClass());
        UsbManager usb = (UsbManager) getSystemService(USB_SERVICE);
        return new JSONObject()
                .put("name", d.getDeviceName())
                .put("vendorId", d.getVendorId())
                .put("productId", d.getProductId())
                .put("deviceClass", d.getDeviceClass())
                .put("interfaceClasses", classes)
                .put("manufacturer", d.getManufacturerName() == null ? JSONObject.NULL : d.getManufacturerName())
                .put("product", d.getProductName() == null ? JSONObject.NULL : d.getProductName())
                .put("permitted", usb != null && usb.hasPermission(d));
    }
}
