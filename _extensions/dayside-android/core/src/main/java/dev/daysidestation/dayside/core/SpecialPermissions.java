package dev.daysidestation.dayside.core;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.function.Predicate;

/**
 * The grants this build's capabilities need that a person gives in Settings, from their
 * capability.yml `specialPermissions:` (generated into DeviceConfig.SPECIAL_PERMISSIONS
 * and provided to the capabilities by the payload's Main). The notifications capability's
 * PermissionDoctor checks each one; a capability can read whether its own are granted
 * through the same checks. Pure.
 */
public final class SpecialPermissions {
    public static final class Entry {
        public final String id;
        public final String check;
        public final String label;
        public final String why;
        /** What the feature does for the person. */
        public final String uses;
        /** Where its data goes. */
        public final String sendsTo;
        /** The person can turn the feature off in the app (setting feature.<id>.on). */
        public final boolean switchable;
        /** The switches this entry is checked under (capability.yml requires:): while one is off it is not asked for. */
        public final List<String> requires;
        public final String capability;
        /** Asked when the feature is first used: shown on This device, never posted as an "Allow" notice. */
        public final boolean onUse;

        public Entry(String id, String check, String label, String why, String uses, String sendsTo,
                     boolean switchable, List<String> requires, String capability) {
            this(id, check, label, why, uses, sendsTo, switchable, requires, capability, false);
        }

        public Entry(String id, String check, String label, String why, String uses, String sendsTo,
                     boolean switchable, List<String> requires, String capability, boolean onUse) {
            this.id = id;
            this.check = check;
            this.label = label;
            this.why = why;
            this.uses = uses;
            this.sendsTo = sendsTo;
            this.switchable = switchable;
            this.requires = Collections.unmodifiableList(new ArrayList<>(requires));
            this.capability = capability;
            this.onUse = onUse;
        }
    }

    private final List<Entry> entries;

    public SpecialPermissions(List<Entry> entries) {
        this.entries = Collections.unmodifiableList(new ArrayList<>(entries));
    }

    /** The generated JSON array; an entry missing a field is left out. */
    public static SpecialPermissions parse(String json) {
        List<Entry> out = new ArrayList<>();
        try {
            JSONArray a = new JSONArray(json == null || json.isEmpty() ? "[]" : json);
            for (int i = 0; i < a.length(); i++) {
                JSONObject o = a.optJSONObject(i);
                if (o == null) continue;
                String id = o.optString("id", ""), check = o.optString("check", "");
                if (id.isEmpty() || check.isEmpty()) continue;
                List<String> requires = new ArrayList<>();
                JSONArray r = o.optJSONArray("requires");
                for (int j = 0; r != null && j < r.length(); j++) {
                    String needed = r.optString(j, "");
                    if (!needed.isEmpty()) requires.add(needed);
                }
                out.add(new Entry(id, check, o.optString("label", id), o.optString("why", ""),
                        o.optString("uses", ""), o.optString("sendsTo", ""), o.optBoolean("switch", false),
                        requires, o.optString("capability", ""), o.optBoolean("onUse", false)));
            }
        } catch (JSONException malformed) {
            // Generated at build time; a malformed list checks nothing rather than stopping the payload.
        }
        return new SpecialPermissions(out);
    }

    public List<Entry> all() { return entries; }

    /** The payload setting that turns a switchable entry's feature on and off. */
    public static String switchKey(String id) { return "feature." + id + ".on"; }

    /**
     * Whether the person left the feature behind this id on. The notifications capability
     * declares the switch; where it is not declared (a device without notifications) the
     * feature cannot be turned off, so it is on. Read it when the feature is used, not at
     * register: the switch may be declared after the reader registers.
     */
    public static boolean switchedOn(SettingsRegistry settings, String id) {
        try {
            return !Boolean.FALSE.equals(settings.get(switchKey(id)));
        } catch (SettingsRegistry.UnknownSettingException noSwitch) {
            return true;
        }
    }

    /**
     * Whether an entry's grant is asked for: its own switch (when it has one) and every
     * switch it requires are on. switchedOn answers for a switchable id.
     */
    public static boolean checked(Entry e, Predicate<String> switchedOn) {
        if (e.switchable && !switchedOn.test(e.id)) return false;
        for (String needed : e.requires) if (!switchedOn.test(needed)) return false;
        return true;
    }

    /** The entry with this id, or null. */
    public Entry byId(String id) {
        for (Entry e : entries) if (e.id.equals(id)) return e;
        return null;
    }
}
