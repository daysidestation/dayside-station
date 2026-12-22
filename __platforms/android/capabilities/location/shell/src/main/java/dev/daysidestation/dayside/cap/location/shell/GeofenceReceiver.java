package dev.daysidestation.dayside.cap.location.shell;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.location.Location;

import com.google.android.gms.location.Geofence;
import com.google.android.gms.location.GeofencingEvent;

import org.json.JSONObject;

import java.io.File;
import java.util.ArrayList;
import java.util.List;

/**
 * A geofence transition (the home fence in this phase): written to the spool as an
 * event, and the upload job is scheduled at once, since an event closes its batch.
 * Not exported: only this app's PendingIntent reaches it.
 */
public final class GeofenceReceiver extends BroadcastReceiver {
    @Override public void onReceive(Context context, Intent intent) {
        GeofencingEvent event = intent == null ? null : GeofencingEvent.fromIntent(intent);
        if (event == null || event.hasError() || event.getTriggeringGeofences() == null) return;
        String transition = transition(event.getGeofenceTransition());
        if (transition == null) return;
        File dir = LocationSpool.dir(context.getFilesDir());
        String install = LocationSpool.installId(dir);
        Location at = event.getTriggeringLocation();
        long atMs = at != null ? at.getTime() : System.currentTimeMillis();
        List<JSONObject> lines = new ArrayList<>();
        for (Geofence fence : event.getTriggeringGeofences()) {
            lines.add(LocationSpool.geofence(install, fence.getRequestId(), transition, atMs,
                    at == null ? null : at.getLatitude(), at == null ? null : at.getLongitude(),
                    at != null && at.hasAccuracy() ? at.getAccuracy() : null));
        }
        LocationSpool.append(dir, lines);
        LocationUploadJob.schedule(context, true);
    }

    static String transition(int type) {
        switch (type) {
            case Geofence.GEOFENCE_TRANSITION_ENTER: return "enter";
            case Geofence.GEOFENCE_TRANSITION_EXIT: return "exit";
            case Geofence.GEOFENCE_TRANSITION_DWELL: return "dwell";
            default: return null;
        }
    }
}
