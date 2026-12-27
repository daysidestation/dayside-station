package dev.daysidestation.dayside.cap.webviewhost;

import android.os.Handler;
import androidx.webkit.ProxyConfig;
import androidx.webkit.ProxyController;
import androidx.webkit.WebViewFeature;
import dev.daysidestation.dayside.core.station.StationRoute;
import java.util.Objects;
import java.util.function.Consumer;

/**
 * Points the WebView at the app's own way to the station (StationRoute). Only the station's name
 * goes through it; every other address is reached as before, and so is the station when the
 * carrier is gone, except on a device that leaves home (StationRoute). Main thread only.
 */
final class StationProxy {
    /** A page is not kept waiting longer than this for the WebView to take the setting. */
    private static final long WAIT_MS = 2000;

    private final Handler ui;
    private final Consumer<String> note;
    /** What this process's WebViews were last told. Null: nothing yet. */
    private String applied;
    private boolean refused;

    StationProxy(Handler ui, Consumer<String> note) { this.ui = ui; this.note = note; }

    /** Runs {@code open} once the WebView knows the way: at once when nothing changed. */
    void before(Runnable open) {
        String[] way = StationRoute.forPage();
        String wanted = way == null ? null : way[0] + " " + way[1];
        if (refused || Objects.equals(wanted, applied)) { open.run(); return; }
        final boolean[] opened = { false };
        final Runnable once = () -> { if (!opened[0]) { opened[0] = true; open.run(); } };
        try {
            if (way == null) {
                ProxyController.getInstance().clearProxyOverride(ui::post, once);
            } else {
                if (!WebViewFeature.isFeatureSupported(WebViewFeature.PROXY_OVERRIDE)
                        || !WebViewFeature.isFeatureSupported(WebViewFeature.PROXY_OVERRIDE_REVERSE_BYPASS)) {
                    throw new UnsupportedOperationException("this WebView cannot send one address through a proxy");
                }
                ProxyConfig.Builder rules = new ProxyConfig.Builder().addProxyRule("http://127.0.0.1:" + way[1]);
                if (!StationRoute.leavesHome()) rules.addDirect();
                ProxyController.getInstance().setProxyOverride(rules
                        .addBypassRule(way[0]).setReverseBypassEnabled(true).build(), ui::post, once);
            }
            applied = wanted;
            ui.postDelayed(once, WAIT_MS);
        } catch (Throwable t) {
            refused = true;
            note.accept("the page finds the station by DNS only: " + t);
            once.run();
        }
    }
}
