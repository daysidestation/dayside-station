package dev.daysidestation.dayside.core.spi;

/** Provided by `device-owner`, whose shell half declares the device-admin receiver. */
public interface DeviceAdminAccess {
    boolean adminActive();

    boolean isOwner();

    /** False on a device that can never have a device admin or a device owner (the Shield). */
    boolean adminFeature();

    /** DevicePolicyManager.lockNow(). Needs an active admin. */
    void lockNow();

    /** Throws UnsupportedException("device owner required") unless this app is device owner. */
    void reboot();
}
