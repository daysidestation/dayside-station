package dev.daysidestation.dayside.core.station;

import java.util.regex.Pattern;

/** An address and port where the station may be. */
final class StationPlace {
    private static final Pattern HOME = Pattern.compile("(10\\.|192\\.168\\.|172\\.(1[6-9]|2\\d|3[01])\\.)[0-9.]+");
    final String address;
    final int port;

    StationPlace(String address, int port) { this.address = address; this.port = port; }

    static boolean home(String address) { return address != null && HOME.matcher(address).matches(); }
    boolean home() { return home(address); }

    @Override public boolean equals(Object o) {
        return o instanceof StationPlace && ((StationPlace) o).port == port && ((StationPlace) o).address.equals(address);
    }
    @Override public int hashCode() { return address.hashCode() * 31 + port; }
    @Override public String toString() { return address + ":" + port; }
}
