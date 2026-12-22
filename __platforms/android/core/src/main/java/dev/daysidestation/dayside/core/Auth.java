package dev.daysidestation.dayside.core;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import dev.daysidestation.dayside.api.ShellServices;

/** Every control API request must present the device token in this header. */
public final class Auth {
    /** NanoHTTPD lower-cases header names. */
    public static final String HEADER = "x-dayside-token";
    private static final int MIN_LENGTH = 32;

    private final byte[] expected;
    private final ShellServices authority;

    static Auth live(ShellServices shell) { return new Auth(shell); }
    private Auth(ShellServices shell) { expected = null; authority = shell; }

    void watch(String token, Runnable abort) { if (authority != null) authority.watchControl(token, abort); }
    void forget(Runnable abort) { if (authority != null) authority.forgetControl(abort); }
    boolean allows(String method, String path, String token) {
        boolean recovery = path.startsWith("/debug/") || "POST".equals(method) && ("/payload".equals(path)
                || "/device-owner/release".equals(path) || path.startsWith("/lockdown/owner/")
                || "/payload/rollback".equals(path) || "/update".equals(path));
        return authority == null ? accepts(token) : authority.acceptsControl(token, recovery);
    }

    public Auth(String token) {
        if (token == null || token.length() < MIN_LENGTH) {
            throw new IllegalArgumentException("control token is missing or shorter than " + MIN_LENGTH + " characters");
        }
        authority = null;
        this.expected = token.getBytes(StandardCharsets.UTF_8);
    }

    public boolean accepts(String presented) {
        if (presented == null) return false;
        if (authority != null) return authority.acceptsControl(presented, false);
        return MessageDigest.isEqual(expected, presented.getBytes(StandardCharsets.UTF_8));
    }
}
