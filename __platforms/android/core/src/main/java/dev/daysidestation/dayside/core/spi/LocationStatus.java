package dev.daysidestation.dayside.core.spi;

import org.json.JSONObject;

/**
 * Provided by `location`: what the trail is doing now, for the This device page
 * (notifications, GET /privacy). The answer is the body of GET /location/status, whose
 * "state" is one of:
 *
 *   sending  the trail is armed and batches go to the home server
 *   off      switched off on This device, or location.trail is false
 *   stopped  not recording: location is not allowed all the time
 *   refused  the home server turned the batches down; "detail" says why
 *            (not_allowed: the household has not allowed this phone; device_token:
 *            the server did not accept the phone's token). The trail is kept on the phone.
 *
 * A consumer must cope with the provider being absent.
 */
public interface LocationStatus {
    JSONObject status();
}
