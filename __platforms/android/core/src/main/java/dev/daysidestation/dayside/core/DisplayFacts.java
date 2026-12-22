package dev.daysidestation.dayside.core;

import android.content.Context;
import android.content.res.Configuration;
import android.net.ConnectivityManager;
import android.net.LinkAddress;
import android.net.LinkProperties;
import android.net.Network;
import android.os.StatFs;
import android.util.DisplayMetrics;
import android.view.Display;
import android.hardware.display.DisplayManager;

import org.json.JSONException;
import org.json.JSONObject;

import java.net.Inet4Address;

/**
 * What GET /status says of the screen, the network address and the storage, for any build
 * (the web kiosk's own status says battery and Wi-Fi signal; a native-home device has no
 * other place for these). Each reading that fails is left out, never guessed.
 */
final class DisplayFacts {
    private DisplayFacts() { }

    static void addTo(JSONObject o, Context c) throws JSONException {
        try {
            int orientation = c.getResources().getConfiguration().orientation;
            o.put("orientation", orientation == Configuration.ORIENTATION_LANDSCAPE ? "landscape"
                    : orientation == Configuration.ORIENTATION_PORTRAIT ? "portrait" : JSONObject.NULL);
        } catch (RuntimeException unread) { }
        try {
            DisplayManager dm = (DisplayManager) c.getSystemService(Context.DISPLAY_SERVICE);
            Display d = dm == null ? null : dm.getDisplay(Display.DEFAULT_DISPLAY);
            if (d != null) {
                DisplayMetrics m = new DisplayMetrics();
                d.getRealMetrics(m);
                o.put("resolution", m.widthPixels + "x" + m.heightPixels).put("density", m.density);
            }
        } catch (RuntimeException unread) { }
        try {
            String ip = ipv4(c);
            if (ip != null) o.put("ipAddress", ip);
        } catch (RuntimeException unread) { }
        try {
            StatFs fs = new StatFs(c.getFilesDir().getAbsolutePath());
            o.put("storageFreeMb", fs.getAvailableBytes() / (1024 * 1024)).put("storageTotalMb", fs.getTotalBytes() / (1024 * 1024));
        } catch (RuntimeException unread) { }
    }

    /** The IPv4 address of the network in use, or null. */
    private static String ipv4(Context c) {
        ConnectivityManager cm = (ConnectivityManager) c.getSystemService(Context.CONNECTIVITY_SERVICE);
        Network n = cm == null ? null : cm.getActiveNetwork();
        LinkProperties lp = n == null ? null : cm.getLinkProperties(n);
        if (lp == null) return null;
        for (LinkAddress a : lp.getLinkAddresses()) {
            if (a.getAddress() instanceof Inet4Address) return a.getAddress().getHostAddress();
        }
        return null;
    }
}
