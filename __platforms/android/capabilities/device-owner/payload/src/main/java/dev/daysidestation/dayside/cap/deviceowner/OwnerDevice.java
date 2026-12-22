package dev.daysidestation.dayside.cap.deviceowner;

/**
 * The device-policy calls this capability makes, behind an interface for JVM tests. The
 * real one is {@link AndroidOwnerDevice}. Reads answer false where they cannot be made.
 */
interface OwnerDevice {
    boolean adminActive();
    boolean isOwner();
    /** False on a device that can never have a device admin or a device owner (the Shield). */
    boolean adminFeature();
    void lockNow();
    void reboot();

    /**
     * Add (or, for an SSID already there, update) one WPA2 network the device joins by
     * itself when it is in range. Device owner only. Returns null when it was saved, else why not.
     */
    String saveWifi(String ssid, String psk);

    /** The SSIDs of the saved networks this app can see, or null when the system does not say. */
    java.util.List<String> savedWifi();

    /**
     * Network names in range, strongest first. As device owner this app grants itself the
     * location permission scanning needs; with location off the system lists nothing.
     */
    default java.util.List<String> scanWifi() { return new java.util.ArrayList<>(); }
}
