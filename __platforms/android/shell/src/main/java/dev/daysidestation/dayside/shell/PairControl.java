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
        ControlTrust trust = trust(context);
        boolean ok = "dayside.control.REVOKE".equals(intent.getAction()) ? trust.revoke()
                : "dayside.control.STAGE".equals(intent.getAction())
                && trust.stageLocal(intent.getStringExtra("control"), intent.getStringExtra("recovery"));
        setResultCode(ok ? 1 : 0);
    }
}
