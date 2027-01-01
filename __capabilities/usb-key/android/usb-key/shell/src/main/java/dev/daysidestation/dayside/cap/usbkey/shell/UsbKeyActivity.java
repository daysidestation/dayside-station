package dev.daysidestation.dayside.cap.usbkey.shell;

import android.app.Activity;
import android.content.Intent;
import android.hardware.usb.UsbConstants;
import android.hardware.usb.UsbDevice;
import android.hardware.usb.UsbManager;
import android.os.Bundle;
import android.util.Base64;
import android.util.Log;
import android.view.WindowManager;

import dev.daysidestation.dayside.api.PayloadPort;
import dev.daysidestation.dayside.shellkit.PayloadReady;
import dev.daysidestation.dayside.shellkit.ShellStart;

import com.github.mjdev.libaums.UsbMassStorageDevice;
import com.github.mjdev.libaums.fs.UsbFile;
import com.github.mjdev.libaums.partition.Partition;

import java.io.IOException;
import java.nio.ByteBuffer;

import org.json.JSONArray;
import org.json.JSONObject;

/**
 * A USB key plugged in. Android's USB dispatch starts this activity for a device that
 * matches res/xml/dayside_usb_key.xml (a Yubico key, a flash drive). It reads the device's
 * facts and reads the certificate directly from the device that supplied its serial,
 * hands {op:"attached", device} to the payload through the port `usb-key`, and closes. The
 * payload decides what a key does. Installed half: it shares no types with the payload, only
 * JSON on the port. Rule for editing: forward, do not decide.
 */
public final class UsbKeyActivity extends Activity {
    static final String PORT = "usb-key";
    private static final String TAG = "DaysideUsbKey";
    private static final long ATTACH_WAIT_MS = 1_000L;
    private static final int MAX_CERTIFICATE_BYTES = 8192;

    @Override protected void onCreate(Bundle saved) {
        super.onCreate(saved);
        if (android.os.Build.VERSION.SDK_INT >= 27) setShowWhenLocked(true);
        else getWindow().addFlags(WindowManager.LayoutParams.FLAG_SHOW_WHEN_LOCKED);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_NOT_TOUCHABLE);
        take(getIntent());
    }

    @Override protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        take(intent);
    }

    private void take(Intent intent) {
        UsbDevice supplied = intent == null || !UsbManager.ACTION_USB_DEVICE_ATTACHED.equals(intent.getAction())
                ? null : intent.getParcelableExtra(UsbManager.EXTRA_DEVICE);
        UsbManager usb = (UsbManager) getSystemService(USB_SERVICE);
        UsbDevice d = supplied == null || usb == null ? null : usb.getDeviceList().get(supplied.getDeviceName());
        if (d == null) {
            finish();
            return;
        }
        Log.i(TAG, "attached vendor=" + d.getVendorId() + " product=" + d.getProductId());
        ShellStart.ensure(this);
        new Thread(() -> {
            try {
                PayloadReady.Answer ready = PayloadReady.await(PORT);
                if (!ready.ready()) {
                    Log.w(TAG, "the payload is not there: " + ready.state);
                    return;
                }
                JSONObject device = facts(d);
                boolean storage = d.getDeviceClass() == UsbConstants.USB_CLASS_MASS_STORAGE;
                for (int i = 0; i < d.getInterfaceCount(); i++) {
                    storage |= d.getInterface(i).getInterfaceClass() == UsbConstants.USB_CLASS_MASS_STORAGE;
                }
                PayloadPort payload = PayloadPort.named(PORT);
                JSONObject request = new JSONObject().put("op", "attached").put("device", device)
                        .put("checking", storage);
                String response = payload.call(request.toString(), ATTACH_WAIT_MS);
                if (storage && response != null && new JSONObject(response).optBoolean("readCertificate")) {
                    payload.call(readCertificate(usb, d, device).toString(), ATTACH_WAIT_MS);
                }
            } catch (Throwable failed) {
                Log.w(TAG, "the payload failed on an attach: " + failed.getClass().getSimpleName());
            }
        }, "Dayside-usb-key").start();
        finish();
    }

    private JSONObject readCertificate(UsbManager usb, UsbDevice device, JSONObject facts) throws Exception {
        JSONObject result = new JSONObject().put("op", "certificate").put("device", facts);
        if (!usb.hasPermission(device)) return result;
        try {
            String serial = device.getSerialNumber();
            if (serial == null || serial.isEmpty()) return result;
            result.put("serial", serial);
            for (UsbMassStorageDevice storage : UsbMassStorageDevice.getMassStorageDevices(device, this)) {
                try {
                    storage.init();
                    for (Partition partition : storage.getPartitions()) {
                        UsbFile file = partition.getFileSystem().getRootDirectory().search("DAYSIDE.KEY");
                        if (file == null || file.isDirectory()) continue;
                        long size = file.getLength();
                        if (size <= 0 || size > MAX_CERTIFICATE_BYTES) {
                            return result.put("error", "signature");
                        }
                        ByteBuffer bytes = ByteBuffer.allocate((int) size);
                        file.read(0, bytes);
                        if (bytes.hasRemaining()) return result.put("error", "signature");
                        UsbDevice live = usb.getDeviceList().get(device.getDeviceName());
                        if (live == null || !usb.hasPermission(live) || !serial.equals(live.getSerialNumber())) {
                            return result.put("error", "no-permission");
                        }
                        return result.put("file", Base64.encodeToString(bytes.array(), Base64.NO_WRAP));
                    }
                } finally {
                    storage.close();
                }
            }
        } catch (SecurityException denied) {
            return result.put("error", "no-permission");
        } catch (IOException | RuntimeException unreadable) {
            Log.w(TAG, "certificate read failed: " + unreadable.getClass().getSimpleName());
        }
        return result;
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
