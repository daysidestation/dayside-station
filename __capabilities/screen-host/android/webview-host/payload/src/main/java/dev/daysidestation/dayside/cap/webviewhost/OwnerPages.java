package dev.daysidestation.dayside.cap.webviewhost;

import android.os.Handler;
import android.webkit.CookieManager;
import dev.daysidestation.dayside.core.CoreContext;
import dev.daysidestation.dayside.core.backend.Backend;
import dev.daysidestation.dayside.core.backend.BackendHttp;
import dev.daysidestation.dayside.core.backend.DeviceLost;
import dev.daysidestation.dayside.core.backend.OwnerCookie;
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
        /** An empty page, with the copies the WebView kept of others deleted. */
        void clear();
        void note(String message);
    }

    private final CoreContext core;
    private final Handler ui;
    private final Pages pages;
    /** Whether this process has asked home who its pages are signed in as. */
    private boolean asked;

    OwnerPages(CoreContext core, Handler ui, Pages pages) { this.core = core; this.ui = ui; this.pages = pages; }

    void open(String url) {
        if (DeviceLost.lost()) { pages.clear(); return; }
        final OwnerSession owner = asked ? null : session(false);
        if (owner == null) { pages.open(url); return; }
        asked = true;
        final boolean wait = owner.mustWait();
        final boolean[] opened = { !wait };
        final Runnable open = () -> {
            if (opened[0]) return;
            opened[0] = true;
            if (!DeviceLost.lost()) pages.openIntended();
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

    /** The device was marked lost: its owner is no longer signed in here. */
    void signOut() {
        try {
            CookieManager jar = CookieManager.getInstance();
            jar.setCookie(Backend.from(core).baseUrl(), OwnerSession.COOKIE + "=; Path=/; Max-Age=0; Secure; HttpOnly");
            jar.flush();
        } catch (RuntimeException notConfigured) { /* There was no page to be signed in to. */ }
        pages.clear();
    }

    /** Asks home whether a lost device was found. Its answer also signs the owner in again. */
    void askIfFound() {
        final OwnerSession owner = session(true);
        if (owner == null) return;
        Thread t = new Thread(() -> {
            OwnerSession.Outcome outcome = owner.signIn();
            // A device nobody owns is refused once it is found; one with an owner is signed in.
            boolean found = outcome == OwnerSession.Outcome.SIGNED_IN || outcome == OwnerSession.Outcome.KEPT
                    || (outcome == OwnerSession.Outcome.REFUSED && Backend.from(core).user().isEmpty());
            ui.post(() -> pages.note("lost device asked home: " + outcome.name().toLowerCase(Locale.ROOT)));
            if (found) DeviceLost.found();
        }, "dayside-lost-device");
        t.setDaemon(true);
        t.start();
    }

    /** The app's own requests carry what its pages have (OwnerCookie): the owner's session, or a household screen's pairing. */
    void lendSession() {
        OwnerCookie.provide(session(false) == null ? pairing() : new OwnerCookie.Session() {
            @Override public String origin() { return Backend.from(core).baseUrl(); }
            @Override public String cookies() { return CookieManager.getInstance().getCookie(origin()); }
            @Override public boolean renew() {
                OwnerSession owner = session(false);
                OwnerSession.Outcome outcome = owner == null ? OwnerSession.Outcome.NOT_OWNED : owner.signIn();
                return outcome == OwnerSession.Outcome.SIGNED_IN || outcome == OwnerSession.Outcome.KEPT;
            }
        });
    }

    /** Null on a device somebody owns. The jar holds no pairing until an administrator pairs the screen. */
    private OwnerCookie.Session pairing() {
        try {
            final Backend home = Backend.from(core);
            if (!home.user().isEmpty() || home.onEmulator() || !home.configured()) return null;
            final String origin = home.baseUrl();
            return OwnerCookie.screen(origin, () -> CookieManager.getInstance().getCookie(origin));
        } catch (RuntimeException | LinkageError notConfigured) {
            return null;
        }
    }

    /** Null on a device nobody owns, so nothing about its pages changes, unless anyDevice. */
    private OwnerSession session(boolean anyDevice) {
        try {
            final Backend home = Backend.from(core);
            final String credential = Backend.phoneCredential(core);
            if ((home.user().isEmpty() && !anyDevice) || home.onEmulator() || credential.isEmpty() || !home.configured()) return null;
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
            }, BackendHttp.fast(home::deviceHeader, 4_000, 10_000).evenWhenLost());
        } catch (RuntimeException | LinkageError notConfigured) {
            return null;
        }
    }
}
