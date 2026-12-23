package dev.daysidestation.dayside.cap.location.shell;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

/**
 * Play services forgets fused requests, activity transitions and geofences at a reboot,
 * an app update and when location is turned off. This puts them back from the request
 * table the payload last wrote, without loading the payload, and schedules the heartbeat
 * and an upload pass.
 *
 * BOOT_COMPLETED and MY_PACKAGE_REPLACED are protected broadcasts that only the system
 * sends; PROVIDERS_CHANGED is the system's too, and Android may not deliver it to a
 * receiver in the manifest (the payload also registers everything again on each start).
 * Not exported.
 */
public final class RestoreReceiver extends BroadcastReceiver {
    @Override public void onReceive(Context context, Intent intent) {
        String action = intent == null ? null : intent.getAction();
        if (!Intent.ACTION_BOOT_COMPLETED.equals(action) && !Intent.ACTION_MY_PACKAGE_REPLACED.equals(action)
                && !"android.location.PROVIDERS_CHANGED".equals(action)) return;
        if (LocationEngineGms.restore(context)) LocationUploadJob.schedule(context, false);
    }
}
