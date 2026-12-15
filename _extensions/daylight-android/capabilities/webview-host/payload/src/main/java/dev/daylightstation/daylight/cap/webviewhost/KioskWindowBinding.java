package dev.daylightstation.daylight.cap.webviewhost;

import dev.daylightstation.daylight.api.KioskController;
import dev.daylightstation.daylight.api.KioskHost;

/**
 * What one kiosk window is attached to: the session, heard only while this window is the
 * session's host. Android can create a new kiosk Activity (HOME, display on) and publish
 * it before the old one is destroyed; the old one's late onStop and onDestroy must not
 * reach the session, which by then belongs to the new window, or they tear it down and
 * leave the kiosk in front with no page.
 *
 * Every method is called on the main thread, as KioskController's are. Pure: no Android.
 */
final class KioskWindowBinding implements KioskController {
    interface Owner {
        /** The window the session is attached to now, or null. */
        KioskHost currentHost();
        /** The kiosk window the shell publishes now, or null. */
        KioskHost publishedHost();
        /** A callback from a window that is no longer the session's host was dropped. */
        void stale(String event, KioskHost from);
    }

    /**
     * Weak: the session keeps its bindings in a WeakHashMap keyed by window, and a strong
     * reference here would keep every window it ever attached alive.
     */
    private final java.lang.ref.WeakReference<KioskHost> host;
    private final KioskController session;
    private final Owner owner;

    KioskWindowBinding(KioskHost host, KioskController session, Owner owner) {
        this.host = new java.lang.ref.WeakReference<>(host);
        this.session = session;
        this.owner = owner;
    }

    /** The window, or null once it has been collected. */
    KioskHost host() { return host.get(); }

    /** This window is the session's host. */
    private boolean current(String event) {
        KioskHost h = host.get();
        if (h != null && owner.currentHost() == h) return true;
        owner.stale(event, h);
        return false;
    }

    /**
     * A new window takes the session over. Refused only to an older window trying to take
     * it back (the shell retrying its attach) while the session's host is the published one.
     */
    @Override public void onHostAttached(KioskHost h) {
        KioskHost mine = host.get();
        KioskHost cur = owner.currentHost();
        if (mine == null || cur != null && cur != mine && owner.publishedHost() == cur) {
            owner.stale("attached", mine);
            return;
        }
        session.onHostAttached(mine);
    }

    @Override public void onHostDetached() { if (current("detached")) session.onHostDetached(); }

    @Override public void onHostVisible(boolean visible) {
        if (current(visible ? "visible" : "hidden")) session.onHostVisible(visible);
    }

    @Override public void onHostResumed() { if (current("resumed")) session.onHostResumed(); }

    @Override public void onHostPaused() { if (current("paused")) session.onHostPaused(); }

    @Override public void onHostPermissionsResult(int requestCode) {
        if (current("permissions")) session.onHostPermissionsResult(requestCode);
    }

    @Override public void onHostWindowFocus(boolean focused) {
        if (current(focused ? "focus" : "focus-lost")) session.onHostWindowFocus(focused);
    }

    /** A stale window's key is not consumed: the old window handles it as it would with no controller. */
    @Override public boolean onHostKey(Object keyEvent) { return current("key") && session.onHostKey(keyEvent); }

    @Override public void onHostNewIntent(Object intent) { if (current("intent")) session.onHostNewIntent(intent); }
}
