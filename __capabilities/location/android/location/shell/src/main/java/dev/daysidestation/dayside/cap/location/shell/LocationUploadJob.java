package dev.daysidestation.dayside.cap.location.shell;

import android.app.job.JobInfo;
import android.app.job.JobParameters;
import android.app.job.JobScheduler;
import android.app.job.JobService;
import android.content.ComponentName;
import android.content.Context;
import android.os.Handler;
import android.os.Looper;

import dev.daysidestation.dayside.api.PayloadPort;
import dev.daysidestation.dayside.shellkit.ShellStart;

import java.io.File;
import java.util.Collections;

/**
 * Two jobs, both bound only by the job scheduler.
 *
 * The upload: when a fix or an event is spooled. With a network up it keeps the shell
 * (and so the payload) running for a while; the payload takes the spool into its queue
 * and uploads what is due. Doze defers it to a maintenance window; that is the point.
 *
 * The heartbeat: every location.heartbeatMin (60 by default), the last position Play
 * services knows is spooled as kind "heartbeat", with no new fix, so "still at home"
 * looks different from "stopped reporting". Persisted across reboots.
 */
public final class LocationUploadJob extends JobService {
    static final int UPLOAD = 7201;
    static final int HEARTBEAT = 7202;
    /** A fix waits this long for others to join its batch; an event does not wait. */
    static final long BATCH_WAIT_MS = 15 * 60_000L;
    static final long RUN_MS = 60_000L;
    /** The port the payload attaches (LocationCapability.PORT). */
    public static final String PORT = "location";

    private final Handler main = new Handler(Looper.getMainLooper());
    private Runnable finish;
    private Object held;

    /**
     * After a fix or an event is spooled. {@code now}: an event, which is sent at once and
     * replaces a job that was waiting. A fix leaves a waiting job alone, so the batch fills.
     */
    public static void schedule(Context context, boolean now) {
        try {
            JobScheduler scheduler = context.getSystemService(JobScheduler.class);
            if (scheduler == null) return;
            if (!now && scheduler.getPendingJob(UPLOAD) != null) return;
            scheduler.schedule(new JobInfo.Builder(UPLOAD, new ComponentName(context, LocationUploadJob.class))
                    .setRequiredNetworkType(JobInfo.NETWORK_TYPE_ANY)
                    .setMinimumLatency(now ? 0L : BATCH_WAIT_MS)
                    .build());
        } catch (RuntimeException refused) {
            // The next fix, heartbeat or app start schedules it again.
        }
    }

    /** The periodic heartbeat; replaces the one scheduled before (a changed interval). */
    public static void scheduleHeartbeat(Context context, int minutes) {
        try {
            JobScheduler scheduler = context.getSystemService(JobScheduler.class);
            if (scheduler == null) return;
            long period = Math.max(15, minutes) * 60_000L;
            JobInfo pending = scheduler.getPendingJob(HEARTBEAT);
            if (pending != null && pending.getIntervalMillis() == period) return;
            scheduler.schedule(new JobInfo.Builder(HEARTBEAT, new ComponentName(context, LocationUploadJob.class))
                    .setPeriodic(period)
                    .setPersisted(true)
                    .build());
        } catch (RuntimeException refused) {
            // Scheduled again at the next payload start.
        }
    }

    /** The trail is turned off. */
    public static void cancelAll(Context context) {
        try {
            JobScheduler scheduler = context.getSystemService(JobScheduler.class);
            if (scheduler == null) return;
            scheduler.cancel(UPLOAD);
            scheduler.cancel(HEARTBEAT);
        } catch (RuntimeException ignored) { }
    }

    @Override public boolean onStartJob(JobParameters params) {
        if (params.getJobId() == HEARTBEAT) {
            heartbeat(params);
            return true;
        }
        if (!somethingWaiting(this)) return false;
        keepPayloadUp(params);
        return true;
    }

    private void heartbeat(JobParameters params) {
        File dir = LocationSpool.dir(getFilesDir());
        if (!LocationSpool.requests(dir).optBoolean("trail", false)) { jobFinished(params, false); return; }
        LocationEngineGms.lastLocation(this, last -> {
            if (last != null) {
                long now = System.currentTimeMillis();
                LocationSpool.append(dir, Collections.singletonList(
                        FixReceiver.line(LocationSpool.installId(dir), "heartbeat", now, last, FixReceiver.battery(this))));
            }
            // Sent with the next pass, which is now: a heartbeat that waits is no heartbeat.
            keepPayloadUp(params);
        });
    }

    /** Keeps the shell up for RUN_MS and asks a payload already running for a pass. */
    private void keepPayloadUp(JobParameters params) {
        // Android 12+ refuses a service start from a job; a bind is allowed (ShellStart.hold).
        held = ShellStart.hold(this);
        if (held == null) ShellStart.ensure(this);
        new Thread(() -> {
            try { PayloadPort.named(PORT).call("{\"op\":\"pass\"}", 20_000L); } catch (Exception notReady) { /* its start runs one */ }
        }, "Dayside-location-job").start();
        finish = () -> { ShellStart.release(this, held); held = null; jobFinished(params, false); };
        main.postDelayed(finish, RUN_MS);
    }

    @Override public boolean onStopJob(JobParameters params) {
        if (finish != null) main.removeCallbacks(finish);
        ShellStart.release(this, held);
        held = null;
        return false;
    }

    /** Whether the spool or the payload's queue holds anything. */
    static boolean somethingWaiting(Context context) {
        if (LocationSpool.waiting(LocationSpool.dir(context.getFilesDir()))) return true;
        File queue = new File(context.getFilesDir(), "payloads/state/location-queue");
        String[] names = queue.list();
        if (names == null) return false;
        for (String name : names) {
            if (name.startsWith("batch-") && name.endsWith(".json")) return true;
            if (name.equals("open.json") && new File(queue, name).length() > 40) return true;
        }
        return false;
    }
}
