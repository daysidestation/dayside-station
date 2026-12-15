package dev.daysidestation.dayside.core.testing;

import dev.daysidestation.dayside.core.owner.DevicePolicy;

import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;
import java.util.Set;
import java.util.TreeSet;

/**
 * A device's policy state as DevicePolicyManager would hold it for one owner, with a
 * record of every call. {@link #state()} is the whole of it as text, so "apply then
 * release leaves the device as it was" is one comparison.
 */
public class FakeDevicePolicy implements DevicePolicy {
    public boolean owner = true, admin = true, adminFeature = true, lockTask;
    public int sdk = 28;
    /** Makes transferOwnership throw, as the system does for a target it refuses. */
    public RuntimeException transferFails;

    public final List<String> calls = new ArrayList<>();
    public final Set<String> preferredHome = new TreeSet<>();
    public final Set<String> lockTaskPackages = new TreeSet<>();
    public final Set<String> restrictions = new TreeSet<>();
    public final Set<String> hidden = new TreeSet<>();
    /** A device no owner has touched: LOCK_TASK_FEATURE_GLOBAL_ACTIONS. */
    public int lockTaskFeatures = 16;
    public boolean keyguardDisabled, statusBarDisabled;
    public String transferredTo;

    public FakeDevicePolicy() { }

    /** The whole policy state as text. */
    public String state() {
        return "home=" + preferredHome + " lockTask=" + lockTaskPackages + " features=" + lockTaskFeatures
                + " keyguardDisabled=" + keyguardDisabled + " statusBarDisabled=" + statusBarDisabled
                + " restrictions=" + restrictions + " hidden=" + hidden;
    }

    private void mutating(String call) {
        if (!owner) throw new SecurityException("not device owner");
        calls.add(call);
    }

    @Override public boolean adminActive() { return admin; }
    @Override public boolean isOwner() { return owner; }
    @Override public boolean adminFeature() { return adminFeature; }
    @Override public boolean lockTaskActive() { return lockTask; }
    @Override public int sdk() { return sdk; }

    @Override public void addPersistentPreferredHome(String packageName, String className) {
        mutating("addPersistentPreferredHome " + packageName + "/" + className);
        preferredHome.add(packageName + "/" + className);
    }

    @Override public void clearPersistentPreferredActivities(String packageName) {
        mutating("clearPersistentPreferredActivities " + packageName);
        preferredHome.removeIf(c -> c.startsWith(packageName + "/"));
    }

    @Override public void setLockTaskPackages(String[] packages) {
        mutating("setLockTaskPackages " + Arrays.toString(packages));
        lockTaskPackages.clear();
        lockTaskPackages.addAll(Arrays.asList(packages));
    }

    @Override public void setLockTaskFeatures(int features) {
        mutating("setLockTaskFeatures " + features);
        lockTaskFeatures = features;
    }

    @Override public void setKeyguardDisabled(boolean disabled) {
        mutating("setKeyguardDisabled " + disabled);
        keyguardDisabled = disabled;
    }

    /** The last screen-off timeout set, in ms, or -1. */
    public int screenOffTimeoutMs = -1;

    @Override public void setScreenOffTimeout(int ms) {
        mutating("setScreenOffTimeout " + ms);
        screenOffTimeoutMs = ms;
    }

    @Override public boolean setStatusBarDisabled(boolean disabled) {
        mutating("setStatusBarDisabled " + disabled);
        statusBarDisabled = disabled;
        return true;
    }

    @Override public void addUserRestriction(String restriction) {
        mutating("addUserRestriction " + restriction);
        restrictions.add(restriction);
    }

    @Override public void clearUserRestriction(String restriction) {
        mutating("clearUserRestriction " + restriction);
        restrictions.remove(restriction);
    }

    @Override public void setApplicationHidden(String packageName, boolean hidden) {
        mutating("setApplicationHidden " + packageName + " " + hidden);
        if (hidden) this.hidden.add(packageName); else this.hidden.remove(packageName);
    }

    @Override public boolean isApplicationHidden(String packageName) { return hidden.contains(packageName); }

    public final Set<String> installed = new TreeSet<>();
    public final Set<String> uninstallBlocked = new TreeSet<>();
    /** What the installer answers for an uninstall; null removes the package. */
    public String uninstallAnswer;

    @Override public void setUninstallBlocked(String packageName, boolean blocked) {
        mutating("setUninstallBlocked " + packageName + " " + blocked);
        if (blocked) uninstallBlocked.add(packageName); else uninstallBlocked.remove(packageName);
    }

    @Override public boolean isInstalled(String packageName) { return installed.contains(packageName); }

    @Override public String uninstall(String packageName) {
        mutating("uninstall " + packageName);
        if (uninstallBlocked.contains(packageName)) return "status 1: DELETE_FAILED_DEVICE_POLICY_MANAGER";
        if (restrictions.contains("no_control_apps")) return "status 1: DELETE_FAILED_USER_RESTRICTED";
        if (uninstallAnswer == null) installed.remove(packageName);
        return uninstallAnswer;
    }

    @Override public void transferOwnership(String packageName, String className) {
        mutating("transferOwnership " + packageName + "/" + className);
        if (transferFails != null) throw transferFails;
        transferredTo = packageName + "/" + className;
        owner = false;
    }
}
