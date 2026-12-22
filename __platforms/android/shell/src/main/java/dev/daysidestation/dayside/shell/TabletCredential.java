package dev.daysidestation.dayside.shell;

import android.content.Context;
import android.content.SharedPreferences;

/** Independent of phone binding, station pairing and owner policy. */
final class TabletCredential {
    static String key(String pin, String origin, String device) {
        return pin.startsWith("https://") && pin.equals(origin) && !device.isEmpty()
                ? device + "@" + pin : null;
    }

    static String key(String origin) {
        String id = BuildConfig.DEVICE_ID;
        if (ShellService.onEmulator() && !id.endsWith("-emulator")) id += "-emulator";
        return key(BuildConfig.TABLET_ORIGIN, origin, id);
    }

    static SharedPreferences store(Context context) {
        return context.getSharedPreferences("tablet-escape", Context.MODE_PRIVATE);
    }

    static String read(Context context, String origin) {
        String key = key(origin);
        return key == null ? "" : store(context).getString(key, "");
    }

    static void change(Context context, String value) {
        String key = key(BuildConfig.TABLET_ORIGIN);
        if (key == null) throw new SecurityException();
        SharedPreferences.Editor change = store(context).edit().clear();
        if (!value.isEmpty()) change.putString(key, value);
        if (!change.commit()) throw new IllegalStateException();
    }
}
