package dev.daysidestation.dayside.shell;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;

import java.time.Clock;

/** Explicit, DUMP-protected local ADB provisioning. Never pass plaintext credentials in intents. */
public final class PairControl extends BroadcastReceiver {
    private static ControlTrust instance;

    static synchronized ControlTrust trust(Context context) {
        if (instance == null) {
            SharedPreferences prefs = context.getSharedPreferences("control-trust", Context.MODE_PRIVATE);
            instance = new ControlTrust(Clock.systemUTC(), new ControlTrust.Store() {
                public String read() { return prefs.getString("active", ""); }
                public boolean write(String record) { return prefs.edit().putString("active", record).commit(); }
            });
        }
        return instance;
    }

    @Override public void onReceive(Context context, Intent intent) {
        if ("none".equals(BuildConfig.CONTROL_BIND)) return;
        if (String.valueOf(intent.getAction()).startsWith("dayside.station.")) { station(context, intent); return; }
        ControlTrust trust = trust(context);
        boolean ok = "dayside.control.REVOKE".equals(intent.getAction()) ? trust.revoke()
                : "dayside.control.STAGE".equals(intent.getAction())
                && trust.stageLocal(intent.getStringExtra("control"), intent.getStringExtra("recovery"));
        setResultCode(ok ? 1 : 0);
    }

    /** Pairing by the installer. Only the public half of the screen's key leaves the device. */
    private void station(Context context, Intent intent) {
        Context app = context.getApplicationContext();
        PendingResult result = goAsync();
        StationSession.queue.execute(() -> {
            String answer = null;
            try {
                switch (intent.getAction()) {
                    case "dayside.station.CHECK": answer = StationSession.works(app) ? "paired" : null; break;
                    case "dayside.station.OFFER": answer = StationSession.offer(app); break;
                    case "dayside.station.ACCEPT":
                        StationSession.accept(app, intent.getStringExtra("household"), intent.getStringExtra("credential"));
                        answer = "paired";
                        break;
                    default:
                }
            } catch (Exception refused) {
                // The installer sees that it failed. The pairing that was there still stands.
            }
            result.setResult(answer == null ? 0 : 1, answer, null);
            result.finish();
        });
    }
}
