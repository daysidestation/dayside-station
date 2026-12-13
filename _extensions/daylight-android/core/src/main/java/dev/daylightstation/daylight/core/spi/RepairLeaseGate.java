package dev.daylightstation.daylight.core.spi;

import org.json.JSONObject;

/**
 * The tablet's repair lease, as other capabilities' Bluetooth routes see it. Provided by
 * `midi-bridge`, which owns the lease. A route that changes the link asks first.
 */
public interface RepairLeaseGate {
    /**
     * Null when the route may run: no lease is held, {@code leaseOwner} holds it, or
     * {@code force} overrides it (logged). Otherwise the body for a 409:
     * {"ok":false,"code":"busy","lease":{…}}.
     */
    JSONObject refusal(String leaseOwner, boolean force, String route);
}
