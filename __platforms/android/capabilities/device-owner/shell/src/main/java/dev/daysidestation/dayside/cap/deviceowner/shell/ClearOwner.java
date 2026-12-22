package dev.daysidestation.dayside.cap.deviceowner.shell;

/**
 * Giving device ownership up: DevicePolicyManager.clearDeviceOwnerApp, then a check that
 * it took. Android is behind an interface so the answers are tested on the JVM.
 *
 * Clearing ownership also removes the app as an active admin, and Android drops what
 * the owner set through the owner's own policies (user restrictions, lock-task
 * packages, persistent preferred activities). Packages a kiosk owner hid stay hidden:
 * on a kiosk, POST /device-owner/release first.
 */
final class ClearOwner {
    /** am broadcast prints these as result=N. */
    static final int RELEASED = -1;          // Activity.RESULT_OK
    static final int NOT_OWNER = 1;
    static final int FAILED = 2;

    interface Device {
        boolean isOwner();
        /** DevicePolicyManager.clearDeviceOwnerApp(own package). Throws what the system throws. */
        void clearDeviceOwnerApp();
    }

    static final class Result {
        final int code;
        final String message;
        Result(int code, String message) { this.code = code; this.message = message; }
    }

    private ClearOwner() { }

    static Result run(Device device) {
        if (!device.isOwner()) return new Result(NOT_OWNER, "not_device_owner: this app is not device owner; nothing was changed");
        try {
            device.clearDeviceOwnerApp();
        } catch (Throwable t) {
            return new Result(FAILED, "release_failed: " + t.getClass().getSimpleName() + ": " + t.getMessage());
        }
        if (device.isOwner()) return new Result(FAILED, "release_failed: clearDeviceOwnerApp returned and this app is still device owner");
        return new Result(RELEASED, "released: this app is no longer device owner or a device admin");
    }
}
