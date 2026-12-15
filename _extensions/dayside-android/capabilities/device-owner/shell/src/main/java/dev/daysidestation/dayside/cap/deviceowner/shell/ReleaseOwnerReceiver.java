package dev.daysidestation.dayside.cap.deviceowner.shell;

import android.app.admin.DevicePolicyManager;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.util.Log;

import dev.daysidestation.dayside.api.DeviceOwner;

/**
 * Gives device ownership up when adb asks. Clearing ownership is deliberately not on the
 * network: the control API and the lifeline only release owner policy, which is reversible
 * (POST /device-owner/release, the lifeline's POST /owner/release, the shell's crash-loop
 * guard). This works with the payload broken, because it is in the shell. The manifest
 * guards it with DUMP, which only the shell user and the system hold:
 *
 *   adb shell am broadcast -a dev.daysidestation.dayside.action.RELEASE_DEVICE_OWNER \
 *     -n <package>/dev.daysidestation.dayside.cap.deviceowner.shell.ReleaseOwnerReceiver
 *
 * am broadcast prints the answer: result=-1 released, 1 not device owner, 2 failed, with
 * the reason as its data. The outcome is logged under the tag Dayside-Owner.
 */
public final class ReleaseOwnerReceiver extends BroadcastReceiver {
    private static final String TAG = "Dayside-Owner";

    @Override public void onReceive(final Context context, Intent intent) {
        if (intent == null || !DeviceOwner.RELEASE_ACTION.equals(intent.getAction())) {
            Log.w(TAG, "release receiver: ignored an intent without " + DeviceOwner.RELEASE_ACTION);
            return;
        }
        final DevicePolicyManager dpm = (DevicePolicyManager) context.getSystemService(Context.DEVICE_POLICY_SERVICE);
        final String pkg = context.getPackageName();
        ClearOwner.Result r;
        if (dpm == null) {
            r = new ClearOwner.Result(ClearOwner.FAILED, "release_failed: this device has no device-policy service");
        } else {
            r = ClearOwner.run(new ClearOwner.Device() {
                @Override public boolean isOwner() {
                    try { return dpm.isDeviceOwnerApp(pkg); } catch (Exception e) { return false; }
                }
                @SuppressWarnings("deprecation")
                @Override public void clearDeviceOwnerApp() { dpm.clearDeviceOwnerApp(pkg); }
            });
        }
        if (r.code == ClearOwner.RELEASED) Log.i(TAG, "device owner released by adb: " + r.message);
        else Log.w(TAG, "device owner release by adb: " + r.message);
        if (isOrderedBroadcast()) {
            setResultCode(r.code);
            setResultData(r.message);
        }
    }
}
