package dev.daysidestation.dayside.cap.location;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.IOException;
import java.util.List;

/**
 * Everything the capability needs from the phone, so its JVM tests run against a fake.
 * The real one ({@link AndroidLocationEngine}) calls the installed shell half: Play
 * services, the spool, the permission check, the jobs.
 */
interface LocationEngine {
    /** Fused updates as the row describes; null stops them. */
    boolean apply(JSONObject row);

    boolean watchActivity(boolean on);

    /** Replaces the registered geofences. */
    boolean setFences(JSONArray fences);

    /** Stops updates, transitions and fences, and cancels the jobs: the trail is off. */
    void stopAll();

    void scheduleHeartbeat(int minutes);

    /** The request table, for the shell half to apply by itself. */
    void writeTable(JSONObject table) throws IOException;

    /** {fine, background, activity, notifications, batteryExempt, locationOn}. */
    JSONObject permissions();

    /** The last activity a transition reported, or "unknown". */
    String activity();

    /** What the receivers spooled; then {@link #taken} once it is queued. */
    List<JSONObject> take();

    void taken();

    String installId();

    /** Whether the phone is on this Wi-Fi network now. The name is never sent anywhere. */
    boolean onWifi(String ssid);

    /** Whether a network is up; true when Android cannot say. */
    boolean networkUp();

    /** The installed app's version name, for the batch's client report. */
    String appVersion();
}
