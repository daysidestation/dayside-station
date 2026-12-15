package dev.daysidestation.dayside.build;

import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.List;
import java.util.Map;
import java.util.regex.Pattern;

/**
 * Settings whose value must never be written in a device file (a public repo): the file may
 * only name a {placeholder} from the private file. The payload declares the same keys with
 * SettingsRegistry.declarePrivate.
 */
public final class PrivateDefaults {
    /** The tablet's parent code: the TOTP secret behind the padlock's long press. */
    public static final List<String> KEYS = Collections.unmodifiableList(Arrays.asList("home.parentTotp"));
    private static final Pattern ONE_PLACEHOLDER = Pattern.compile("\\{[a-z][a-z0-9_]*\\??\\}");

    private PrivateDefaults() { }

    /** One message per key whose default is anything but a single placeholder. Never quotes the value. */
    public static List<String> failures(DeviceSpec device, Map<String, Object> rawDefaults) {
        List<String> out = new ArrayList<>();
        for (String key : KEYS) {
            if (!rawDefaults.containsKey(key)) continue;
            Object v = rawDefaults.get(key);
            if (!(v instanceof String) || !ONE_PLACEHOLDER.matcher((String) v).matches()) {
                out.add(device.id + ".yml " + key + " must be a {placeholder} from the private file, never the value itself");
            }
        }
        return out;
    }
}
