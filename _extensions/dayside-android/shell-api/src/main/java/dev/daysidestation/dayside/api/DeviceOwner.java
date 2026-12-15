package dev.daysidestation.dayside.api;

/**
 * The names of the device-owner capability's components, for the code that cannot see
 * its shell half: the lockdown payload, the device-owner payload and the shell's lifeline
 * address the admin component by name.
 */
public final class DeviceOwner {
    private DeviceOwner() { }

    /**
     * The device-admin receiver: the device-owner component on a device provisioned to
     * this app or one ownership was transferred to (the Portal, since 2026-12-08). Android
     * stores the owner as package/class, so this name must never change: a renamed class
     * leaves the device with an owner component that no longer exists. It keeps the
     * package it had when the receiver belonged to the lockdown capability for that reason.
     */
    public static final String ADMIN_RECEIVER = "dev.daysidestation.dayside.cap.lockdown.shell.DaysideAdminReceiver";

    /** The receiver that gives device ownership up, reachable only from adb (it is guarded by DUMP). */
    public static final String RELEASE_RECEIVER = "dev.daysidestation.dayside.cap.deviceowner.shell.ReleaseOwnerReceiver";

    /** The action the release receiver answers. */
    public static final String RELEASE_ACTION = "dev.daysidestation.dayside.action.RELEASE_DEVICE_OWNER";
}
