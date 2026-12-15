package dev.daysidestation.dayside.cap.location.shell;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

import com.google.android.gms.location.ActivityTransition;
import com.google.android.gms.location.ActivityTransitionEvent;
import com.google.android.gms.location.ActivityTransitionResult;
import com.google.android.gms.location.DetectedActivity;

import java.io.File;

/**
 * An activity transition (now still, walking, in a vehicle): fused updates are asked for
 * again with that activity's row of the request table the payload wrote. "Still" stops
 * them; the geofences and the hourly heartbeat carry on. Not exported: only this app's
 * PendingIntent reaches it.
 */
public final class ActivityReceiver extends BroadcastReceiver {
    @Override public void onReceive(Context context, Intent intent) {
        if (intent == null || !ActivityTransitionResult.hasResult(intent)) return;
        ActivityTransitionResult result = ActivityTransitionResult.extractResult(intent);
        if (result == null) return;
        String now = null;
        for (ActivityTransitionEvent e : result.getTransitionEvents()) {
            if (e.getTransitionType() == ActivityTransition.ACTIVITY_TRANSITION_ENTER) now = word(e.getActivityType());
        }
        if (now == null) return;
        File dir = LocationSpool.dir(context.getFilesDir());
        if (now.equals(LocationSpool.activity(dir))) return;
        LocationSpool.setActivity(dir, now);
        org.json.JSONObject table = LocationSpool.requests(dir);
        if (!table.optBoolean("trail", false)) return;
        LocationEngineGms.apply(context, LocationEngineGms.rowFor(table, now));
    }

    /** The activity's name as the request table and the location API spell it. */
    static String word(int type) {
        switch (type) {
            case DetectedActivity.STILL: return "still";
            case DetectedActivity.WALKING:
            case DetectedActivity.ON_FOOT: return "walking";
            case DetectedActivity.RUNNING: return "running";
            case DetectedActivity.ON_BICYCLE: return "on_bicycle";
            case DetectedActivity.IN_VEHICLE: return "in_vehicle";
            default: return "unknown";
        }
    }
}
