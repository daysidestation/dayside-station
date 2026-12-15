package dev.daylightstation.daylight.cap.webviewhost;

import static org.junit.Assert.*;

import dev.daylightstation.daylight.api.KioskController;
import dev.daylightstation.daylight.api.KioskHost;

import org.junit.Before;
import org.junit.Test;

import java.util.ArrayList;
import java.util.List;

/**
 * Each kiosk window gets its own binding to the one session. A window that is no longer
 * the session's host (a newer one attached while it was still going away) is not heard.
 */
public class KioskWindowBindingTest {
    /** A window, as the shell's KioskActivity is to the payload. */
    private static final class Window implements KioskHost {
        final String name;
        Window(String name) { this.name = name; }
        @Override public Object activity() { return this; }
        @Override public void attach(KioskController controller) { }
        @Override public void detach(KioskController expected) { }
        @Override public boolean resumed() { return false; }
        @Override public void showWhenLocked(boolean on) { }
        @Override public String toString() { return name; }
    }

    /** Stands in for KioskSession: attach makes a window its host, detach clears it. */
    private final class Session implements KioskController {
        @Override public void onHostAttached(KioskHost h) { current = h; calls.add("attached " + h); }
        @Override public void onHostDetached() { calls.add("detached " + current); current = null; }
        @Override public void onHostVisible(boolean v) { calls.add((v ? "visible " : "hidden ") + current); }
        @Override public void onHostResumed() { calls.add("resumed " + current); }
        @Override public void onHostPaused() { calls.add("paused " + current); }
        @Override public void onHostPermissionsResult(int code) { calls.add("permissions " + current); }
        @Override public void onHostWindowFocus(boolean f) { calls.add((f ? "focus " : "focus-lost ") + current); }
        @Override public boolean onHostKey(Object keyEvent) { calls.add("key " + current); return true; }
        @Override public void onHostNewIntent(Object intent) { calls.add("intent " + current); }
    }

    private KioskHost current, published;
    private final List<String> calls = new ArrayList<>();
    private final List<String> stale = new ArrayList<>();
    private final Session session = new Session();
    private final KioskWindowBinding.Owner owner = new KioskWindowBinding.Owner() {
        @Override public KioskHost currentHost() { return current; }
        @Override public KioskHost publishedHost() { return published; }
        @Override public void stale(String event, KioskHost from) { stale.add(event + " " + from); }
    };
    private final Window oldWindow = new Window("old"), newWindow = new Window("new");
    private KioskWindowBinding oldBinding, newBinding;

    @Before public void setUp() {
        oldBinding = new KioskWindowBinding(oldWindow, session, owner);
        newBinding = new KioskWindowBinding(newWindow, session, owner);
        published = oldWindow;
        oldBinding.onHostAttached(oldWindow);
        oldBinding.onHostVisible(true);
        oldBinding.onHostResumed();
        oldBinding.onHostWindowFocus(true);
        calls.clear();
    }

    /**
     * The drill with the display on: HOME creates and publishes the new window at once,
     * and the old one's onStop and onDestroy land after it has attached.
     */
    @Test public void theOldWindowsLateStopAndDestroyLeaveTheNewWindowsSessionAlone() {
        oldBinding.onHostPaused();
        published = newWindow;
        newBinding.onHostAttached(newWindow);
        newBinding.onHostVisible(true);
        newBinding.onHostResumed();
        newBinding.onHostWindowFocus(true);
        oldBinding.onHostWindowFocus(false);
        oldBinding.onHostVisible(false);
        oldBinding.onHostDetached();

        assertSame("the session still belongs to the new window", newWindow, current);
        assertEquals(List.of("paused old", "attached new", "visible new", "resumed new", "focus new"), calls);
        assertEquals(List.of("focus-lost old", "hidden old", "detached old"), stale);
    }

    @Test public void aStaleWindowsKeysIntentsAndResultsAreNotHeardEither() {
        published = newWindow;
        newBinding.onHostAttached(newWindow);
        calls.clear();
        assertFalse("not consumed: the old window's own handling applies", oldBinding.onHostKey(new Object()));
        oldBinding.onHostNewIntent(new Object());
        oldBinding.onHostPermissionsResult(7);
        oldBinding.onHostResumed();
        oldBinding.onHostPaused();
        assertTrue(calls.isEmpty());
        assertEquals(List.of("key old", "intent old", "permissions old", "resumed old", "paused old"), stale);
    }

    @Test public void aWindowThatGoesAwayWithNoSuccessorIsHeardInFull() {
        oldBinding.onHostPaused();
        oldBinding.onHostVisible(false);
        oldBinding.onHostDetached();
        assertNull(current);
        assertEquals(List.of("paused old", "hidden old", "detached old"), calls);
        assertTrue(stale.isEmpty());
    }

    @Test public void aNewWindowAfterAGapAttachesAsUsual() {
        oldBinding.onHostDetached();
        published = newWindow;
        newBinding.onHostAttached(newWindow);
        newBinding.onHostVisible(true);
        assertSame(newWindow, current);
        assertEquals(List.of("detached old", "attached new", "visible new"), calls);
        assertTrue(stale.isEmpty());
    }

    @Test public void theOldWindowRetryingItsAttachCannotTakeTheSessionBack() {
        published = newWindow;
        newBinding.onHostAttached(newWindow);
        oldBinding.onHostAttached(oldWindow);
        assertSame(newWindow, current);
        assertEquals(List.of("attached old"), stale);
    }

    @Test public void anUnpublishedWindowMayAttachWhenTheSessionHasNoLiveHost() {
        // The session's host is no longer the published window (it was withdrawn): the
        // window that is still up is better than none.
        published = null;
        newBinding.onHostAttached(newWindow);
        assertSame(newWindow, current);
        assertTrue(stale.isEmpty());
    }

    /** The session keys its bindings weakly by window: a binding must not keep its window alive. */
    @Test public void aBindingDoesNotKeepItsWindowAlive() throws Exception {
        java.util.Map<KioskHost, KioskWindowBinding> bindings = new java.util.WeakHashMap<>();
        Window gone = new Window("gone");
        java.lang.ref.WeakReference<Window> ref = new java.lang.ref.WeakReference<>(gone);
        bindings.put(gone, new KioskWindowBinding(gone, session, owner));
        gone = null;
        // Up to 10 s of collections, with allocation pressure: a slow GC must not flake this.
        for (int i = 0; i < 200 && ref.get() != null; i++) {
            byte[][] pressure = new byte[64][];
            for (int j = 0; j < pressure.length; j++) pressure[j] = new byte[64 * 1024];
            System.gc();
            Thread.sleep(50);
        }
        assertNull("the window was collected", ref.get());
        assertTrue(bindings.isEmpty());
    }

    @Test public void aBindingKnowsItsWindow() {
        assertSame(oldWindow, oldBinding.host());
    }
}
