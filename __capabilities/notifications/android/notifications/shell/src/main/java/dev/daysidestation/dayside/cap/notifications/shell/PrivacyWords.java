package dev.daysidestation.dayside.cap.notifications.shell;

/**
 * The words on This device (PrivacyActivity) for what the payload's GET /privacy
 * answers. Pure, so every state's wording is checked in a JVM test.
 */
final class PrivacyWords {
    private PrivacyWords() { }

    static final String TITLE = "This device";
    static final String PRIVACY_TITLE = "Privacy & permissions";
    static final String LOCATION_TITLE = "Location sharing";
    static final String KEYS_TITLE = "This device's keys";
    static final String KEYS_NOTE = "Keys are confirmed on the home server, not on the device.";
    static final String ANDROID_SETTINGS = "Android settings";
    /** A row whose only off is Android's grant: its switch opens Android's screen. */
    static final String ANDROID_SWITCH = "changed in Android settings";
    static final String ANDROID_SWITCH_NOTE = "Android holds this one. The switch opens its screen in Android settings.";
    static final String GOES_TO = "Goes to: ";

    /** The focus of a permission's card: the path of its link, settings/permission/<id>. */
    static String entryFocus(String id) { return "permission/" + id; }

    /** The card a focus extra names: permission/<id>, location or keys; "" for anything else. */
    static String focus(String extra) {
        if (extra == null) return "";
        if ("location".equals(extra) || "keys".equals(extra)) return extra;
        if (extra.startsWith("permission/") && extra.substring("permission/".length()).matches("[a-z0-9-]{1,40}")) return extra;
        return "";
    }

    static String statement(String server) {
        String host = host(server);
        return "Dayside is self-hosted. What this phone sends goes to your home server"
                + (host.isEmpty() ? "" : " (" + host + ")") + ", never to Dayside. "
                + "Where something reaches anyone else, its row says who: Google for positions and call routing, OpenAI for memos.";
    }

    /** The host of an origin, or "" when it is not one. */
    static String host(String origin) {
        if (origin == null || origin.isEmpty()) return "";
        try {
            String h = new java.net.URI(origin).getHost();
            return h == null ? "" : h;
        } catch (java.net.URISyntaxException notAnOrigin) {
            return "";
        }
    }

    /** One entry: Off (switched off), Allowed (Android grants it) or Not allowed. */
    static String status(boolean switchable, boolean on, boolean granted) {
        return status(switchable, on, granted, false);
    }

    /** {@code onUse}: Android asks the first time the feature is used, so not granted yet is not a fault. */
    static String status(boolean switchable, boolean on, boolean granted, boolean onUse) {
        if (switchable && !on) return "Off";
        if (granted) return "Allowed";
        return onUse ? "Asked when used" : "Not allowed";
    }

    /** The location capability's state and detail (LocationStatus). */
    static String location(String state, String detail) {
        switch (state == null ? "" : state) {
            case "refused":
                if ("not_allowed".equals(detail)) return "Home isn't taking location from this phone yet. The household's setup has to allow it.";
                if ("device_token".equals(detail)) return "Home didn't accept this phone's sign-in. Location is kept on the phone until it does.";
                return "Home turned location from this phone down. Location is kept on the phone.";
            case "sending": return "Sending to your home server";
            case "off": return "Off";
            case "stopped": return "Not recording. Location has to be allowed all the time.";
            default: return "Not known yet";
        }
    }

    static String keyPurpose(String purpose) {
        if ("device".equals(purpose)) return "Device key";
        if ("biometric".equals(purpose)) return "Fingerprint key";
        if ("unlock".equals(purpose)) return "Admin unlock key";
        return "Key";
    }

    static String keyStatus(String status) {
        switch (status == null ? "" : status) {
            case "pending": return "Waiting to be confirmed on the home server.";
            case "active": return "Confirmed.";
            case "revoked": return "Turned off on the home server. The phone asks for a new one.";
            case "refused": return "The home server turned this key down.";
            default: return "Not known yet.";
        }
    }
}
