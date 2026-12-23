package dev.daysidestation.dayside.cap.location.shell;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.location.Location;
import android.os.BatteryManager;

import com.google.android.gms.location.LocationResult;

import org.json.JSONObject;

import java.io.File;
import java.util.ArrayList;
import java.util.List;

/**
 * Fused fixes, as Play services delivers them (a batch at a time when it holds them back
 * to save power). Each is written to the spool before this returns, and the upload job
 * is scheduled. No payload is needed: the process may have just been started for this.
 * Not exported: only this app's PendingIntent reaches it.
 */
public final class FixReceiver extends BroadcastReceiver {
    @Override public void onReceive(Context context, Intent intent) {
        if (intent == null || !LocationResult.hasResult(intent)) return;
        LocationResult result = LocationResult.extractResult(intent);
        if (result == null) return;
        File dir = LocationSpool.dir(context.getFilesDir());
        String install = LocationSpool.installId(dir);
        Float battery = battery(context);
        List<JSONObject> lines = new ArrayList<>();
        for (Location l : result.getLocations()) lines.add(line(install, "fix", l.getTime(), l, battery));
        LocationSpool.append(dir, lines);
        LocationUploadJob.schedule(context, false);
    }

    static JSONObject line(String install, String kind, long atMs, Location l, Float battery) {
        return LocationSpool.fix(install, kind, atMs, l.getLatitude(), l.getLongitude(),
                l.hasAccuracy() ? l.getAccuracy() : null,
                l.hasAltitude() ? l.getAltitude() : null,
                l.hasSpeed() ? l.getSpeed() : null,
                l.hasBearing() ? l.getBearing() : null,
                battery);
    }

    /** The battery level, 0 to 1; null when Android does not say. */
    static Float battery(Context context) {
        try {
            BatteryManager bm = context.getSystemService(BatteryManager.class);
            int percent = bm == null ? -1 : bm.getIntProperty(BatteryManager.BATTERY_PROPERTY_CAPACITY);
            return percent >= 0 && percent <= 100 ? percent / 100f : null;
        } catch (RuntimeException unknown) {
            return null;
        }
    }
}
