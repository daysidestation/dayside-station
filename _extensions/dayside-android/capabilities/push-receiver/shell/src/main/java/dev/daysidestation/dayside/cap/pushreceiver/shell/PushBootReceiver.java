package dev.daysidestation.dayside.cap.pushreceiver.shell;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

/**
 * After a reboot or an update the phone starts nothing of this app by itself (it is not a
 * kiosk). When the payload last left the push link on, this starts its service again, and
 * the service loads the payload. Boot and package-replaced are exempt from the background
 * start limits. BOOT_COMPLETED and MY_PACKAGE_REPLACED are protected broadcasts that only
 * the system sends. Not exported.
 */
public final class PushBootReceiver extends BroadcastReceiver {
    @Override public void onReceive(Context context, Intent intent) {
        String action = intent == null ? null : intent.getAction();
        if (!Intent.ACTION_BOOT_COMPLETED.equals(action) && !Intent.ACTION_MY_PACKAGE_REPLACED.equals(action)) return;
        if (PushLinkService.wanted(context)) PushLinkService.startService(context);
    }
}
