package dev.daysidestation.dayside.cap.location.shell;

import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.location.Location;
import android.util.Log;

import com.google.android.gms.location.ActivityRecognition;
import com.google.android.gms.location.ActivityTransition;
import com.google.android.gms.location.ActivityTransitionRequest;
import com.google.android.gms.location.DetectedActivity;
import com.google.android.gms.location.Geofence;
import com.google.android.gms.location.GeofencingRequest;
import com.google.android.gms.location.LocationRequest;
import com.google.android.gms.location.LocationServices;

import org.json.JSONArray;
import org.json.JSONObject;

import java.util.ArrayList;
import java.util.List;
import java.util.function.Consumer;

/**
 * Every call to Google Play services location, and nothing else. Fused updates,
 * activity transitions and geofences are each delivered to a receiver of this shell
 * half through an explicit PendingIntent, so they arrive while the app is stopped and
 * in Doze maintenance windows. Nothing here decides what to ask for: the payload
 * writes the request table (LocationSpool.requests) and calls in, and the receivers
 * apply the same table when an activity changes or the phone restarts.
 *
 * Each call answers whether Play services took it; a refused permission or a phone
 * without Play services is false and a log line, never an exception.
 */
public final class LocationEngineGms {
    static final String TAG = "DaysideLocation";
    private static final int FIXES = 1, ACTIVITY = 2, FENCES = 3;
    /** Geofence notification responsiveness: Android may hold a transition this long to save power. */
    static final int FENCE_RESPONSIVENESS_MS = 120_000;

    private LocationEngineGms() { }

    /**
     * Mutable: Play services adds the result to the intent. Explicit (a class of this
     * app), so nothing else can receive it or fill it in to reach another component.
     */
    private static PendingIntent intent(Context context, int code, Class<?> receiver) {
        Intent i = new Intent(context, receiver).setPackage(context.getPackageName());
        int flags = PendingIntent.FLAG_UPDATE_CURRENT;
        if (android.os.Build.VERSION.SDK_INT >= 31) flags |= PendingIntent.FLAG_MUTABLE;
        return PendingIntent.getBroadcast(context, code, i, flags);
    }

    /**
     * Asks for fused updates as one row of the request table describes, or stops them
     * for a null row ("still": no updates, the geofences and the heartbeat carry on).
     */
    @SuppressWarnings("MissingPermission")
    public static boolean apply(Context context, JSONObject row) {
        try {
            PendingIntent pi = intent(context, FIXES, FixReceiver.class);
            if (row == null) {
                LocationServices.getFusedLocationProviderClient(context).removeLocationUpdates(pi);
                return true;
            }
            LocationRequest request = new LocationRequest.Builder(row.optInt("priority", 102), row.optLong("intervalMs", 120_000L))
                    .setMinUpdateDistanceMeters((float) row.optDouble("minDistanceM", 50))
                    .setMaxUpdateDelayMillis(row.optLong("maxDelayMs", 0L))
                    .build();
            LocationServices.getFusedLocationProviderClient(context).requestLocationUpdates(request, pi)
                    .addOnFailureListener(e -> Log.w(TAG, "location updates refused: " + e.getClass().getSimpleName()));
            return true;
        } catch (SecurityException | IllegalStateException | IllegalArgumentException | LinkageError refused) {
            Log.w(TAG, "location updates not requested: " + refused.getClass().getSimpleName());
            return false;
        }
    }

    /** Activity transitions (enter still, walking, running, on a bicycle, in a vehicle), or none. */
    @SuppressWarnings("MissingPermission")
    public static boolean watchActivity(Context context, boolean on) {
        try {
            PendingIntent pi = intent(context, ACTIVITY, ActivityReceiver.class);
            if (!on) {
                ActivityRecognition.getClient(context).removeActivityTransitionUpdates(pi);
                return true;
            }
            List<ActivityTransition> wanted = new ArrayList<>();
            for (int type : new int[] { DetectedActivity.STILL, DetectedActivity.WALKING, DetectedActivity.RUNNING,
                    DetectedActivity.ON_BICYCLE, DetectedActivity.IN_VEHICLE }) {
                wanted.add(new ActivityTransition.Builder().setActivityType(type)
                        .setActivityTransition(ActivityTransition.ACTIVITY_TRANSITION_ENTER).build());
            }
            ActivityRecognition.getClient(context).requestActivityTransitionUpdates(new ActivityTransitionRequest(wanted), pi)
                    .addOnFailureListener(e -> Log.w(TAG, "activity transitions refused: " + e.getClass().getSimpleName()));
            return true;
        } catch (SecurityException | IllegalStateException | IllegalArgumentException | LinkageError refused) {
            Log.w(TAG, "activity transitions not requested: " + refused.getClass().getSimpleName());
            return false;
        }
    }

    /**
     * Replaces the registered fences with these ({id, lat, lng, radiusM} each). No initial
     * trigger: registering again (every payload start, after a reboot) reports nothing.
     */
    @SuppressWarnings("MissingPermission")
    public static boolean setFences(Context context, JSONArray fences) {
        try {
            PendingIntent pi = intent(context, FENCES, GeofenceReceiver.class);
            com.google.android.gms.location.GeofencingClient client = LocationServices.getGeofencingClient(context);
            client.removeGeofences(pi);
            if (fences == null || fences.length() == 0) return true;
            GeofencingRequest.Builder request = new GeofencingRequest.Builder().setInitialTrigger(0);
            for (int i = 0; i < fences.length(); i++) {
                JSONObject f = fences.optJSONObject(i);
                if (f == null) continue;
                request.addGeofence(new Geofence.Builder()
                        .setRequestId(f.optString("id"))
                        .setCircularRegion(f.optDouble("lat"), f.optDouble("lng"), (float) f.optDouble("radiusM", 100))
                        .setExpirationDuration(Geofence.NEVER_EXPIRE)
                        .setTransitionTypes(Geofence.GEOFENCE_TRANSITION_ENTER | Geofence.GEOFENCE_TRANSITION_EXIT)
                        .setNotificationResponsiveness(FENCE_RESPONSIVENESS_MS)
                        .build());
            }
            client.addGeofences(request.build(), pi)
                    .addOnFailureListener(e -> Log.w(TAG, "geofences refused: " + e.getClass().getSimpleName()));
            return true;
        } catch (SecurityException | IllegalStateException | IllegalArgumentException | LinkageError refused) {
            Log.w(TAG, "geofences not registered: " + refused.getClass().getSimpleName());
            return false;
        }
    }

    /** Stops everything this app asked Play services for: the trail is turned off. */
    public static void stopAll(Context context) {
        apply(context, null);
        watchActivity(context, false);
        setFences(context, null);
    }

    /** The last position Play services knows, without a new fix; null when it knows none. */
    @SuppressWarnings("MissingPermission")
    public static void lastLocation(Context context, Consumer<Location> then) {
        try {
            LocationServices.getFusedLocationProviderClient(context).getLastLocation()
                    .addOnSuccessListener(then::accept)
                    .addOnFailureListener(e -> then.accept(null));
        } catch (SecurityException | IllegalStateException | LinkageError refused) {
            then.accept(null);
        }
    }

    /**
     * Puts back what the request table asks for: after a reboot, an app update, location
     * turned back on. Answers whether the trail is on.
     */
    public static boolean restore(Context context) {
        java.io.File dir = LocationSpool.dir(context.getFilesDir());
        JSONObject table = LocationSpool.requests(dir);
        if (!table.optBoolean("trail", false)) return false;
        watchActivity(context, watchesActivity(table));
        apply(context, rowFor(table, restoreActivity(table, LocationSpool.activity(dir))));
        setFences(context, table.optJSONArray("fences"));
        LocationUploadJob.scheduleHeartbeat(context, table.optInt("heartbeatMin", 60));
        return true;
    }

    /**
     * Whether the table asks for activity transitions: false while Physical activity is
     * switched off. A table written before the field existed always watched them.
     */
    static boolean watchesActivity(JSONObject table) {
        return table.optBoolean("activity", true);
    }

    /** The activity whose row restore() applies: the last one reported, or "unknown" while none is watched. */
    static String restoreActivity(JSONObject table, String last) {
        return watchesActivity(table) ? last : "unknown";
    }

    /** The table's row for an activity: null for one with no updates ("still"). An unknown activity takes "unknown". */
    public static JSONObject rowFor(JSONObject table, String activity) {
        JSONObject rows = table.optJSONObject("requests");
        if (rows == null) return null;
        String key = rows.has(activity) ? activity : "unknown";
        return rows.optJSONObject(key);
    }
}
