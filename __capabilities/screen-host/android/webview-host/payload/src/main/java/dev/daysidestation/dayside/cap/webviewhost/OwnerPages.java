package dev.daysidestation.dayside.cap.webviewhost;

import android.os.Handler;
import android.webkit.CookieManager;
import dev.daysidestation.dayside.core.CoreContext;
import dev.daysidestation.dayside.core.backend.Backend;
import dev.daysidestation.dayside.core.backend.BackendHttp;
import java.util.Locale;

/**
 * Opens the first page of a process signed in as the device's owner (OwnerSession). Home not
 * answering never keeps a page back for longer than OwnerSession.WAIT_MS. Main thread only.
 */
final class OwnerPages {
    /** The kiosk's WebView. Each call is a no-op once there is no page to act on. */
    interface Pages {
        void open(String url);
        /** Opens the page wanted now: a load since the first one has its own place in line. */
        void openIntended();
        void reload();
        void note(String message);
    }

    private final CoreContext core;
    private final Handler ui;
    private final Pages pages;
    /** Whether this process has asked home who its pages are signed in as. */
    private boolean asked;

    OwnerPages(CoreContext core, Handler ui, Pages pages) { this.core = core; this.ui = ui; this.pages = pages; }

    void open(String url) {
        final OwnerSession owner = asked ? null : session();
        if (owner == null) { pages.open(url); return; }
        asked = true;
        final boolean wait = owner.mustWait();
        final boolean[] opened = { !wait };
        final Runnable open = () -> {
            if (opened[0]) return;
            opened[0] = true;
            pages.openIntended();
        };
        if (!wait) pages.open(url);
        else ui.postDelayed(open, OwnerSession.WAIT_MS);
        Thread t = new Thread(() -> {
            final OwnerSession.Outcome outcome = owner.signIn();
            ui.post(() -> {
                pages.note("owner session: " + outcome.name().toLowerCase(Locale.ROOT));
                // Asked again at the next load when home could not say.
                if (outcome == OwnerSession.Outcome.UNREACHABLE) asked = false;
                if (!opened[0]) { ui.removeCallbacks(open); open.run(); }
                else if (outcome == OwnerSession.Outcome.SIGNED_IN) pages.reload();
            });
        }, "dayside-owner-session");
        t.setDaemon(true);
        t.start();
    }

    /** Null on a device nobody owns, so nothing about its pages changes. */
    private OwnerSession session() {
        try {
            final Backend home = Backend.from(core);
            final String credential = Backend.phoneCredential(core);
            if (home.user().isEmpty() || home.onEmulator() || credential.isEmpty() || !home.configured()) return null;
            final String origin = home.baseUrl();
            return new OwnerSession(new OwnerSession.Site() {
                @Override public boolean owned() { return true; }
                @Override public String origin() { return origin; }
                @Override public String credential() { return credential; }
                @Override public String cookies() { return CookieManager.getInstance().getCookie(origin); }
                @Override public void setCookie(String cookie) {
                    CookieManager jar = CookieManager.getInstance();
                    jar.setCookie(origin, cookie);
                    jar.flush();
                }
            }, BackendHttp.fast(home::deviceHeader, 4_000, 10_000));
        } catch (RuntimeException | LinkageError notConfigured) {
            return null;
        }
    }
}
