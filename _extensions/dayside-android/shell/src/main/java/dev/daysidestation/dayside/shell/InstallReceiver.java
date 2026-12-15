package dev.daysidestation.dayside.shell;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageInstaller;

/**
 * InstallReceiver: PackageInstaller status callbacks for the self-update flow (see
 * {@link ShellApkInstaller}).
 *
 * Without device owner, {@code Session.commit()} returns
 * STATUS_PENDING_USER_ACTION carrying a confirm Intent that MUST be launched (with
 * NEW_TASK, since a receiver has no activity context) to surface the one-tap install
 * dialog. Every terminal status is written to the shell log, so the result is
 * visible over the LAN through the lifeline GET /log, with no adb.
 */
public class InstallReceiver extends BroadcastReceiver {

    @Override
    public void onReceive(Context context, Intent intent) {
        int status = intent.getIntExtra(PackageInstaller.EXTRA_STATUS, Integer.MIN_VALUE);
        String msg = intent.getStringExtra(PackageInstaller.EXTRA_STATUS_MESSAGE);
        if (status == PackageInstaller.STATUS_PENDING_USER_ACTION) {
            Intent confirm = intent.getParcelableExtra(Intent.EXTRA_INTENT);
            if (confirm != null) {
                confirm.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                ShellLog.note("UPDATE", "launching install confirm dialog (tap Update on device)");
                try {
                    context.startActivity(confirm);
                } catch (Exception e) {
                    ShellLog.note("UPDATE", "failed to launch confirm dialog: " + e.getMessage());
                }
            } else {
                ShellLog.note("UPDATE", "pending user action but no confirm intent");
            }
        } else if (status == PackageInstaller.STATUS_SUCCESS) {
            ShellLog.note("UPDATE", "self-update SUCCESS");
        } else {
            ShellLog.note("UPDATE", "self-update result status=" + status + " msg=" + msg);
        }
    }
}
