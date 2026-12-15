package dev.daysidestation.dayside.core.spi;

import java.util.List;

/**
 * Provided by `device-owner`: Wi-Fi as device owner, for a screen of another capability (the
 * native home's parent menu) to join a network on the spot. The password is never stored by
 * the caller, logged or returned.
 */
public interface OwnerWifi {
    /** Network names in range, strongest first, without repeats; empty when the system lists none to this app. */
    List<String> scan();

    /** Save a WPA network and let it be joined. Null when done, else why not (never quoting the password). */
    String join(String ssid, String password);
}
