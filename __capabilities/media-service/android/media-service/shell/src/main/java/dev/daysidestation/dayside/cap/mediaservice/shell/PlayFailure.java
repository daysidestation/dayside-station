package dev.daysidestation.dayside.cap.mediaservice.shell;

import dev.daysidestation.dayside.api.PayloadPort;

/**
 * One failed attempt to start playback. Media3 and logs may leave the phone.
 * The destination is only for this app's Now playing screen.
 */
final class PlayFailure {
    final String code;
    private final String reason;
    private final int status;
    private final String answer;
    private final String host;

    private PlayFailure(String code, String reason, int status, String answer, String host) {
        this.code = code;
        this.reason = reason;
        this.status = status;
        this.answer = answer;
        this.host = host;
    }

    static PlayFailure from(Throwable error) {
        if (!(error instanceof BrowseAnswer.Failed)) {
            String code = error instanceof PayloadPort.NotReadyException ? "starting" : "";
            return new PlayFailure(code, "", 0, "", "");
        }
        BrowseAnswer.Failed failed = (BrowseAnswer.Failed) error;
        // A replaceable payload cannot put arbitrary text in a log or on a car controller.
        String code = failed.getMessage() == null ? "" : failed.getMessage().trim();
        switch (code) {
            case "backend_refused": case "not_found": case "bad_request": case "starting":
            case "unreachable": case "forbidden": case "refused": break;
            default: code = "";
        }
        String reason = failed.reason;
        switch (reason) {
            case "timeout": case "home-error": case "unreachable": case "refused":
            case "not-found": case "bad-request": break;
            default: reason = "";
        }
        int status = failed.status >= 400 && failed.status < 600 ? failed.status : 0;
        String answer = "api".equals(failed.answer) || "other".equals(failed.answer) ? failed.answer : "";
        String host = failed.host;
        if (host.length() > 253 || !host.matches("[A-Za-z0-9][A-Za-z0-9.-]*")) host = "";
        return new PlayFailure(code, reason, status, answer, host);
    }

    // Now playing has one status line. Put a useful action before the station name
    // so even a long address cannot push it out of view.
    String line(boolean online, boolean retry) {
        String message;
        if (status == 401 || status == 403) {
            message = !"api".equals(answer) ? "Check VPN" : status == 401 ? "Sign-in required" : "Access denied";
        } else if (status == 429) message = "Too many requests";
        else if (status == 404) message = "Not found";
        else if (status == 408 || "timeout".equals(reason)) message = "Request timed out";
        else if (status >= 500 || "home-error".equals(reason)) message = "Service error";
        else if (status >= 400) message = "Request failed";
        else if ("refused".equals(reason)) message = "Access denied";
        else if ("unreachable".equals(reason) || "unreachable".equals(code)) message = online ? "Can't reach home" : "Offline";
        else return "";
        return (status == 0 ? "" : status + " · ") + message + (retry ? " · Retry" : "") + (host.isEmpty() ? "" : " · " + host);
    }

    Object[] fields(boolean online) {
        return new Object[]{"code", code, "reason", reason, "httpStatus", status, "answer", answer, "online", online};
    }
}
