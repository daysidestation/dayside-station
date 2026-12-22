package dev.daysidestation.dayside.cap.notifications;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Build;

import dev.daysidestation.dayside.core.spi.LocalNotices;

/**
 * The Android side of local notifications. A tap opens a dayside:// link as a VIEW
 * intent limited to this app's own package, so it can only reach the link activity,
 * where the link is checked like any other.
 */
final class AndroidNotices implements NotificationsCapability.NoticeSink {
    /** The mark in the status bar: a drawable of the notifications shell half, found by name. */
    private static final String ICON = "ic_dayside_small";

    private final Context context;

    AndroidNotices(Context context) { this.context = context; }

    /** Null on a device (or in a test) with no notification service: every call then does nothing. */
    private NotificationManager manager() {
        Object m = context.getSystemService(Context.NOTIFICATION_SERVICE);
        return m instanceof NotificationManager ? (NotificationManager) m : null;
    }

    /** Creating a channel that exists changes nothing, so this is safe on every start. */
    @Override public void ensureChannels() {
        NotificationManager m = manager();
        if (m == null) return;
        // One group named as Android names the app (the device file's label), never the brand (D16).
        String group = "dayside";   // the same group the shell's channel joins
        CharSequence label = context.getApplicationInfo().loadLabel(context.getPackageManager());
        m.createNotificationChannelGroup(new android.app.NotificationChannelGroup(group, label));
        NotificationChannel uploads = new NotificationChannel("dayside_" + LocalNotices.UPLOADS, "Uploads", NotificationManager.IMPORTANCE_LOW);
        uploads.setGroup(group);
        m.createNotificationChannel(uploads);
        // Never "General": the household's own pushes have a "General" family on the same page (This device).
        // Creating the channel again with a new name renames it on phones that already have it.
        NotificationChannel general = new NotificationChannel("dayside_" + LocalNotices.GENERAL, "Setup and app notices", NotificationManager.IMPORTANCE_DEFAULT);
        general.setGroup(group);
        m.createNotificationChannel(general);
    }

    @Override public void post(Notice notice) {
        NotificationManager m = manager();
        if (m == null) return;
        Intent tap = notice.uri.isEmpty()
                ? context.getPackageManager().getLaunchIntentForPackage(context.getPackageName())
                : new Intent(Intent.ACTION_VIEW, Uri.parse(notice.uri)).setPackage(context.getPackageName());
        int icon = context.getResources().getIdentifier(ICON, "drawable", context.getPackageName());
        Notification.Builder builder = new Notification.Builder(context, notice.androidChannel())
                .setSmallIcon(icon != 0 ? icon : android.R.drawable.ic_dialog_info)
                .setContentTitle(notice.title)
                .setContentText(notice.text)
                .setAutoCancel(true)
                .setOnlyAlertOnce(true);
        if (tap != null) {
            builder.setContentIntent(PendingIntent.getActivity(context, notice.androidId(), tap,
                    PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT));
        }
        if (!notice.actionUri.isEmpty()) {
            // The button opens one of this app's own links, like the tap; a different request code keeps the two apart.
            Intent action = new Intent(Intent.ACTION_VIEW, Uri.parse(notice.actionUri)).setPackage(context.getPackageName());
            builder.addAction(new Notification.Action.Builder(null, notice.actionLabel,
                    PendingIntent.getActivity(context, notice.androidId() + 1_000_000, action,
                            PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT)).build());
        }
        if (!personAllows(notice.androidChannel())) return;
        m.notify(notice.androidId(), builder.build());
    }

    /** The person's own switch for the category on This device; an older shell without it allows all. */
    private boolean personAllows(String channel) {
        try {
            return dev.daysidestation.dayside.shellkit.NotificationChoices.allows(context, channel);
        } catch (LinkageError olderShell) {
            return true;
        }
    }

    @Override public void cancel(int androidId) {
        NotificationManager m = manager();
        if (m != null) m.cancel(androidId);
    }

    @Override public String permission() {
        NotificationManager m = manager();
        if (m == null) return "unavailable";
        if (Build.VERSION.SDK_INT >= 33
                && context.checkSelfPermission("android.permission.POST_NOTIFICATIONS") != PackageManager.PERMISSION_GRANTED) {
            return "denied";
        }
        return m.areNotificationsEnabled() ? "granted" : "denied";
    }
}
