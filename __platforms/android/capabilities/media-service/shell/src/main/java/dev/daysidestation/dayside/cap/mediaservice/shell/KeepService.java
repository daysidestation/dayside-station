package dev.daysidestation.dayside.cap.mediaservice.shell;

import android.app.Notification;
import android.app.PendingIntent;
import android.content.Intent;

import androidx.media3.exoplayer.offline.Download;
import androidx.media3.exoplayer.offline.DownloadManager;
import dev.daysidestation.dayside.api.MediaPartition;


import java.util.List;

/**
 * Runs the downloads kept on this phone (KeepStore) with one grouped notification while it
 * works: "Keeping 2 items · 3 of 26", Pause and Cancel, a tap opens On this phone. Its
 * scheduler is {@link KeepScheduler} (this app's own job), never Media3's PlatformScheduler,
 * whose job starts a foreground service from the background (refused on Android 12+).
 * Not exported: only this app starts it (the notification's actions included).
 */
public final class KeepService extends android.app.Service {
    /**
     * The running-download card's own channel ("Downloading"), apart from dayside_downloads (the keep and undo
     * notices): a foreground service's card must show while it runs, so its channel is never one of the switchable
     * ones (NotificationChoices shows it while running), and switching Downloads off hides only the notices.
     */
    static final String CHANNEL = "dayside_downloads_running";
    private static final int NOTIFICATION_ID = 7203;

    private static final String ACTION_TRY_AGAIN = "dev.daysidestation.dayside.keep.TRY_AGAIN";
    /** True from the first foreground notification until the service ends: only then is it updated by the live tick. */
    private volatile boolean foreground;
    private final Runnable liveChanged = this::updateNotification;

    private static final String PAUSE = "dev.daysidestation.dayside.keep.PAUSE";
    private final android.os.Handler main = new android.os.Handler(android.os.Looper.getMainLooper());
    private String binding;
    private final Runnable tick = this::maintain;

    static Intent intent(android.content.Context context, String owner) {
        return new Intent(context, KeepService.class).setData(android.net.Uri.parse("dayside-keep:owner" + owner));
    }

    @Override public android.os.IBinder onBind(Intent ignored) { return null; }

    private void maintain() {
        if (!MediaPartition.active() || !MediaPartition.suffix().equals(binding)) { stopSelf(); return; }
        DownloadManager manager = KeepStore.get(this).manager;
        if (manager.isIdle()) {
            KeepScheduler scheduler = new KeepScheduler(this);
            if (manager.isWaitingForRequirements()) scheduler.schedule(manager.getRequirements(), "", "");
            else scheduler.cancel();
            stopSelf();
            return;
        }
        updateNotification();
        main.postDelayed(tick, 1000);
    }

    @Override public void onCreate() {
        super.onCreate();
        getSystemService(android.app.NotificationManager.class).createNotificationChannel(
                new android.app.NotificationChannel(CHANNEL, getString(R.string.dayside_downloads_running_channel),
                        android.app.NotificationManager.IMPORTANCE_LOW));
        dev.daysidestation.dayside.shellkit.LiveDownloads.listen(liveChanged);
    }

    @Override public void onDestroy() {
        dev.daysidestation.dayside.shellkit.LiveDownloads.unlisten(liveChanged);
        foreground = false;
        main.removeCallbacks(tick);
        super.onDestroy();
    }

    /** Each second the keep store publishes live bytes (main thread): the notification shows them. Only while it is the foreground one. */
    private void updateNotification() {
        if (!foreground || !MediaPartition.suffix().equals(binding)) return;
        try {
            DownloadManager m = KeepStore.get(this).manager;
            ((android.app.NotificationManager) getSystemService(NOTIFICATION_SERVICE))
                    .notify(NOTIFICATION_ID, getForegroundNotification(m.getCurrentDownloads(), m.getNotMetRequirements()));
        } catch (RuntimeException ignored) { }
    }

    @Override public int onStartCommand(Intent intent, int flags, int startId) {
        String owner = MediaPartition.suffix();
        if (!MediaPartition.active() || intent == null || !intent(this, owner).getData().equals(intent.getData())) {
            if (!owner.equals(binding)) stopSelf(startId);
            return START_NOT_STICKY;
        }
        binding = owner;
        DownloadManager manager = KeepStore.get(this).manager;
        startForeground(NOTIFICATION_ID, getForegroundNotification(manager.getCurrentDownloads(), manager.getNotMetRequirements()));
        String action = intent.getAction();
        if (PAUSE.equals(action)) manager.pauseDownloads();
        if (KeepStore.ACTION_UNDO.equals(action)) {
            String cid = intent.getStringExtra("contentId");
            if (cid != null) KeepStore.get(this).action("undo", cid, "", null);
            cancelUndo(cid);
        } else if (ACTION_TRY_AGAIN.equals(action)) {
            KeepStore.get(this).restartStalled();
        } else if (KeepStore.ACTION_CANCEL.equals(action)) {
            KeepStore.get(this).cancelUnfinished(null);
        } else if (KeepStore.ACTION_RESUME_ALL.equals(action)) {
            KeepStore.get(this).resumeAll();
        } else if (KeepStore.ACTION_KEEP.equals(action)) {
            // A keep confirmed from its notification (asked while no screen was open).
            String mediaId = intent.getStringExtra("mediaId");
            if (mediaId != null) {
                KeepStore store = KeepStore.get(this);
                ((android.app.NotificationManager) getSystemService(NOTIFICATION_SERVICE))
                        .cancel(KeepStore.OUTCOME_NOTIFICATION + Math.floorMod(mediaId.hashCode(), 50));
                store.begin(mediaId, intent.getStringExtra("title"));
                store.keep(mediaId, null);
            }
        }
        main.removeCallbacks(tick);
        main.postDelayed(tick, 1000);
        return START_NOT_STICKY;
    }

    private void cancelUndo(String cid) {
        try {
            ((android.app.NotificationManager) getSystemService(NOTIFICATION_SERVICE))
                    .cancel(KeepStore.UNDO_NOTIFICATION + Math.floorMod(cid == null ? 0 : cid.hashCode(), 50));
        } catch (RuntimeException ignored) { }
    }

    /** The item moving and its live bytes, else {@code otherwise}. */
    private String live(String otherwise) {
        String line = KeepStore.get(this).liveLine();
        return line.isEmpty() ? otherwise : line;
    }

    private Notification getForegroundNotification(List<Download> downloads, int notMetRequirements) {
        foreground = true;
        int[] p = KeepStore.get(this).progressCached();
        // Android requires this notification while bytes move; for automatic keeps alone it says
        // "Keeping The Book for offline" (spec §3.10: no notification of their own).
        String title = KeepStore.get(this).titleCached();
        int flags = PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT;
        PendingIntent open = PendingIntent.getActivity(this, 0,
                new Intent(this, DownloadsActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK), flags);
        PendingIntent pause = PendingIntent.getService(this, 1, intent(this, binding).setAction(PAUSE), flags);
        PendingIntent cancel = PendingIntent.getService(this, 2,
                intent(this, binding).setAction(KeepStore.ACTION_CANCEL), flags);
        Notification.Builder b = new Notification.Builder(this, CHANNEL)
                .setSmallIcon(dev.daysidestation.dayside.shellkit.R.drawable.ic_dayside_small)
                .setContentTitle(title)
                .setContentText(notMetRequirements != 0 ? KeepRules.waitingWords(notMetRequirements) : live("Tap to see what is kept"))
                .setProgress(Math.max(1, p[2]), p[1], p[2] == 0)
                .setOngoing(true)
                .setOnlyAlertOnce(true)
                .setContentIntent(open)
                .addAction(new Notification.Action.Builder(null, "Pause", pause).build())
                .addAction(new Notification.Action.Builder(null, "Cancel", cancel).build());
        // Only while an item's bytes have stopped: restarts the transfer (the same as Retry on its row).
        if (dev.daysidestation.dayside.shellkit.LiveDownloads.anyStalled()) {
            PendingIntent again = PendingIntent.getService(this, 3, intent(this, binding).setAction(ACTION_TRY_AGAIN), flags);
            b.addAction(new Notification.Action.Builder(null, "Try again", again).build());
        }
        return b.build();
    }
}
