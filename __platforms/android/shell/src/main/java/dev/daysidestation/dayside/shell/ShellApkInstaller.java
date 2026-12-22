package dev.daysidestation.dayside.shell;

import android.app.PendingIntent;
import android.app.admin.DevicePolicyManager;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageInfo;
import android.content.pm.PackageInstaller;

import dev.daysidestation.dayside.api.ApkUpdate;

import java.io.File;
import java.io.FileInputStream;
import java.io.InputStream;
import java.io.OutputStream;

/**
 * The Android side of installing an APK of this app: reading the archive and committing
 * an install session. Used by the payload's POST /update (through
 * ShellServices.apkInstaller) and by the lifeline's POST /update, so a payload that cannot
 * serve can still be replaced over the network.
 *
 * Where this app is device owner the system installs its own update with no
 * confirmation. Otherwise the commit returns STATUS_PENDING_USER_ACTION and
 * {@link InstallReceiver} puts the one-tap confirmation on the screen. Needs the
 * REQUEST_INSTALL_PACKAGES app op (granted once over adb; it survives same-signature
 * updates). The new APK must be signed with the same key.
 */
final class ShellApkInstaller implements ApkUpdate.Installer {
    static final String INSTALL_ACTION = "dev.daysidestation.dayside.INSTALL_RESULT";

    private final Context ctx;

    ShellApkInstaller(Context ctx) { this.ctx = ctx.getApplicationContext() == null ? ctx : ctx.getApplicationContext(); }

    @Override public ApkUpdate.ApkInfo inspect(File apk) {
        try {
            PackageInfo info = ctx.getPackageManager().getPackageArchiveInfo(apk.getAbsolutePath(), 0);
            return info == null ? null : new ApkUpdate.ApkInfo(info.packageName, versionCode(info));
        } catch (Throwable t) {
            return null;
        }
    }

    @Override public String ownPackage() { return ctx.getPackageName(); }

    @Override public long installedVersionCode() {
        try {
            return versionCode(ctx.getPackageManager().getPackageInfo(ctx.getPackageName(), 0));
        } catch (Throwable t) {
            return 0;
        }
    }

    @Override public boolean installsSilently() {
        try {
            DevicePolicyManager dpm = (DevicePolicyManager) ctx.getSystemService(Context.DEVICE_POLICY_SERVICE);
            return dpm != null && dpm.isDeviceOwnerApp(ctx.getPackageName());
        } catch (Throwable t) {
            return false;
        }
    }

    /** Stream the APK into a PackageInstaller session and commit it. Returns the session id. */
    @Override public int commit(File apk) throws Exception {
        if (apk == null || !apk.exists() || apk.length() == 0) throw new IllegalStateException("staged apk missing/empty");
        PackageInstaller pi = ctx.getPackageManager().getPackageInstaller();
        PackageInstaller.SessionParams params = new PackageInstaller.SessionParams(PackageInstaller.SessionParams.MODE_FULL_INSTALL);
        // This session only ever installs this app. Recorded on the session so the
        // auto-confirm rule can check that the pending session targets this package.
        params.setAppPackageName(ctx.getPackageName());
        int sessionId = pi.createSession(params);
        ShellLog.note("UPDATE", "install session " + sessionId + " apk=" + apk.getName() + " bytes=" + apk.length());
        PackageInstaller.Session session = pi.openSession(sessionId);
        try (InputStream in = new FileInputStream(apk);
             OutputStream out = session.openWrite("dayside.apk", 0, apk.length())) {
            byte[] buf = new byte[65536];
            int n;
            while ((n = in.read(buf)) > 0) out.write(buf, 0, n);
            session.fsync(out);
        }
        // An explicit component: InstallReceiver has no intent filter, so an action-only
        // broadcast would never reach it and STATUS_PENDING_USER_ACTION would be dropped.
        Intent intent = new Intent(ctx, InstallReceiver.class).setAction(INSTALL_ACTION);
        // Mutable: the framework fills in the confirm Intent extra that is forwarded.
        int flags = PendingIntent.FLAG_UPDATE_CURRENT;
        if (android.os.Build.VERSION.SDK_INT >= 31) flags |= PendingIntent.FLAG_MUTABLE;
        PendingIntent pending = PendingIntent.getBroadcast(ctx, sessionId, intent, flags);
        session.commit(pending.getIntentSender());
        session.close();
        ShellLog.note("UPDATE", "install committed session " + sessionId
                + (installsSilently() ? " (device owner: no confirmation)" : " (awaiting the confirmation on the device)"));
        return sessionId;
    }

    @SuppressWarnings("deprecation")
    private static long versionCode(PackageInfo info) {
        return android.os.Build.VERSION.SDK_INT >= 28 ? info.getLongVersionCode() : info.versionCode;
    }
}
