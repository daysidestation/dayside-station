package dev.daysidestation.dayside.build;

import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Set;
import java.util.regex.Pattern;

/**
 * One grant a capability needs that a person gives in Settings, from its capability.yml:
 *
 *   specialPermissions:
 *     - id: full-screen                                        # [a-z-]{1,32}, unique per device
 *       permission: android.permission.USE_FULL_SCREEN_INTENT  # optional; joins the manifest set
 *       check: fullScreenIntent                                # one of CHECKS
 *       label: "Full-screen alerts"
 *       why: "Show approval requests and alarms over the lock screen, like an incoming call."
 *       uses: "Approval requests and alarms show over the lock screen."   # at most 160; what it does for the person
 *       sendsTo: "Stays on this phone."                       # at most 120; where its data goes
 *       switch: false                                         # optional; true when it can be turned off in the app
 *       requires: [location]                                  # optional; checked only while these switches are on
 *
 * The device's list is generated into DeviceConfig.SPECIAL_PERMISSIONS, and the
 * notifications capability's PermissionDoctor checks each one at run time.
 */
public final class SpecialPermissionSpec {
    /**
     * The checks shell-kit's SpecialPermissionChecks knows. The same list is in
     * SpecialPermissionChecks.CHECKS; a check here that is not there would never be granted.
     */
    public static final Set<String> CHECKS = Collections.unmodifiableSet(new LinkedHashSet<>(Arrays.asList(
            "postNotifications", "fullScreenIntent", "batteryUnrestricted", "nfcOn", "biometricEnrolled",
            "fineLocation", "backgroundLocation", "activityRecognition", "locationOn",
            "microphone", "camera", "nearbyDevices", "installApps", "appOnly")));
    static final Pattern ID = Pattern.compile("[a-z-]{1,32}");
    static final int MAX_LABEL = 40;
    static final int MAX_WHY = 200;
    static final int MAX_USES = 160;
    static final int MAX_SENDS_TO = 120;
    static final Set<String> KEYS = Collections.unmodifiableSet(new LinkedHashSet<>(Arrays.asList(
            "id", "permission", "check", "label", "why", "uses", "sendsTo", "switch", "requires", "onUse")));

    public final String id;
    /** A manifest permission name, or null. */
    public final String permission;
    public final String check;
    public final String label;
    public final String why;
    /** What the feature does for the person, in plain words. */
    public final String uses;
    /** Where the feature's data goes. */
    public final String sendsTo;
    /** The feature can be turned off inside the app (a payload setting feature.<id>.on). */
    public final boolean switchable;
    /**
     * The switches (ids of switchable entries of the same capability) this entry is checked
     * under: while any of them is off its feature does nothing, so its grant is not asked for.
     */
    public final List<String> requires;
    /** The capability that declared it. */
    public final String capability;
    /**
     * Asked by the feature the first time it is used (a microphone, a camera): listed on This device,
     * never posted as an "Allow" notice while it is not granted.
     */
    public final boolean onUse;

    SpecialPermissionSpec(String id, String permission, String check, String label, String why,
                          String uses, String sendsTo, boolean switchable, List<String> requires, String capability) {
        this(id, permission, check, label, why, uses, sendsTo, switchable, requires, capability, false);
    }

    SpecialPermissionSpec(String id, String permission, String check, String label, String why,
                          String uses, String sendsTo, boolean switchable, List<String> requires, String capability, boolean onUse) {
        this.id = id;
        this.permission = permission;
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
