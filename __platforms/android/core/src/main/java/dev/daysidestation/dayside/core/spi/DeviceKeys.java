package dev.daysidestation.dayside.core.spi;

import org.json.JSONArray;

/**
 * Provided by `biometric`: the keys this install enrolled with the home server, for the
 * This device page (notifications, GET /privacy). One object per enrolled key:
 * {purpose: "device"|"biometric", keyId, status: "pending"|"active"|"revoked"|"refused"}.
 * Empty before the first enrollment. Holds no key material.
 *
 * A consumer must cope with the provider being absent.
 */
public interface DeviceKeys {
    JSONArray keys();
}
