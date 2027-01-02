package dev.daysidestation.dayside.cap.webviewhost;

import android.os.Handler;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebView;

import androidx.webkit.ScriptHandler;
import androidx.webkit.WebViewCompat;
import androidx.webkit.WebViewFeature;

import dev.daysidestation.dayside.core.MainThread;
import dev.daysidestation.dayside.core.OperatorInput;

import org.json.JSONObject;

import java.io.ByteArrayInputStream;
import java.nio.charset.StandardCharsets;
import java.util.Collections;

/**
 * A {@link Rehearsal} in the page's window: the script that runs before the page's own code, its requests, and its end.
 * RestrictedApi: as where KioskSession puts in the bridge.
 */
@android.annotation.SuppressLint("RestrictedApi")
final class RehearsedWindow {
    interface Window {
        /** The page on show, or null. Main thread. */
        WebView page();
        boolean inFront();
        /** Some screen of this app is in front. */
        boolean oursInFront();
        /** When somebody last touched another screen of this app, or 0. */
        long touchedElsewhereAt();
        boolean screenOn();
        /** The window is this device's front and stays: a kiosk. */
        boolean stays();
        /** Opens it, or brings it forward, and waits until it is in front. */
        boolean bringUp();
        LoadTracker.Result load(String url) throws Exception;
        void loadStart();
        void close();
        /** A rehearsal began or ended. Main thread. */
        void changed();
        void note(String message);
    }

    static final class Refused extends Exception {
        Refused(String word) { super(word); }
    }

    private static final long LOOK_MS = 5_000L;
    /** Long enough for what a page sends as it leaves. */
    private static final long LEAVES_MS = 400L;
    private static final long LEFT_MS = 8_000L;
    private static final String NO_STORE = "no-store";

    final Rehearsal rules = new Rehearsal();
    private final Handler ui;
    private final Window window;
    private ScriptHandler script;       // main thread
    private boolean closeAfter;         // main thread
    private final Runnable look = this::look;

    RehearsedWindow(Handler ui, Window window) {
        this.ui = ui;
        this.window = window;
    }

    /** Opens the page to be looked at, with `first` run in every frame before the frame's own code. Control thread. */
    synchronized LoadTracker.Result open(String url, String first, JSONObject answers) throws Exception {
        long elsewhere = window.touchedElsewhereAt();
        if (elsewhere > 0) rules.person(elsewhere);
        String why = rules.refusal(System.currentTimeMillis());
        if (why != null) throw new Refused(why);
        // It wakes nothing: a dark television may be dark because everybody is asleep.
        if (!window.screenOn()) throw new Refused("screen_off");
        // Never over a game or another app. Over this app's own home it may open, and closes again after.
        boolean opened = !window.inFront();
        if (opened && !window.oursInFront()) throw new Refused("not_in_foreground");
        if (!WebViewFeature.isFeatureSupported(WebViewFeature.DOCUMENT_START_SCRIPT)) throw new Refused("cannot_rehearse");
        if (opened && !window.bringUp()) throw new Refused("no_kiosk_activity");
        // The page that is there is somebody's: it goes first, and what it saves on its way out is not stopped.
        if (!rules.active()) {
            MainThread.call(() -> { leave(); return null; }, 5_000);
            Thread.sleep(LEAVES_MS);
            // A window that has just opened may still be loading its start page. Had that one the same address, it would
            // pass for the rehearsed page, without the script.
            MainThread.waitFor(this::left, LEFT_MS);
        }
        MainThread.call(() -> {
            WebView page = window.page();
            if (page == null) throw new Refused("no_kiosk_activity");
            boolean going = rules.active();
            rules.begin(url, answers, System.currentTimeMillis());
            unhook();
            try { hook(page, first); } catch (RuntimeException | LinkageError unsupported) {
                rules.gone();
                throw new Refused("cannot_rehearse");
            }
            if (!going) closeAfter = opened && !window.stays();
            ui.removeCallbacks(look);
            ui.postDelayed(look, LOOK_MS);
            window.changed();
            return null;
        }, 5_000);
        window.note("rehearsal began");
        LoadTracker.Result loaded;
        try { loaded = window.load(url); } catch (Exception failed) { end("it did not load"); throw failed; }
        if (!loaded.ok) end("it did not load");
        return loaded;
    }

    /** True when there was one. Any thread. */
    boolean end(String why) {
        if (!rules.active()) return false;
        window.note("rehearsal over: " + why);
        ui.post(() -> {
            if (!rules.active()) return;
            if (closeAfter) { over(); window.close(); return; }
            // The rules hold until the page has gone. Then the real one comes.
            leave();
            ui.postDelayed(() -> { if (rules.active()) { over(); rules.gone(); window.loadStart(); } }, LEAVES_MS);
        });
        return true;
    }

    /** A touch, a key or a note. Any thread. */
    void input() {
        long now = System.currentTimeMillis();
        if (OperatorInput.now()) rules.used(now);
        else if (rules.person(now)) end("somebody is at the device");
    }

    /** Another page is about to load, so that one is real. Main thread. */
    void loading(String url) { if (rules.active() && !rules.isPage(url)) over(); }

    /** The WebView goes, and the script with it. Main thread. */
    void gone() {
        script = null;
        if (!rules.active()) { rules.gone(); return; }
        over();
        rules.gone();
    }

    /** What the page gets instead of the network, or null. Not the main thread. */
    WebResourceResponse instead(WebResourceRequest request) {
        if (request.isForMainFrame()) rules.pageAsked();
        String url = String.valueOf(request.getUrl()), answer = rules.answer(url);
        if (answer != null) return response(200, "OK", answer);
        return rules.stops(request.getMethod(), url) ? response(403, "Stopped", "{}") : null;
    }

    private static WebResourceResponse response(int status, String reason, String json) {
        return new WebResourceResponse("application/json", "utf-8", status, reason,
                Collections.singletonMap("Cache-Control", NO_STORE), new ByteArrayInputStream(json.getBytes(StandardCharsets.UTF_8)));
    }

    private void leave() {
        WebView page = window.page();
        if (page != null) page.loadUrl("about:blank");
    }

    /** Whether the page that was there has gone. Not the main thread. */
    private boolean left() {
        try {
            return MainThread.call(() -> {
                WebView page = window.page();
                return page == null || "about:blank".equals(page.getUrl()) && page.getProgress() == 100;
            }, 2_000);
        } catch (Exception busy) { return false; }
    }

    private void over() {
        unhook();
        rules.ending();
        ui.removeCallbacks(look);
        window.changed();
    }

    private void look() {
        if (!rules.active()) return;
        if (rules.over(System.currentTimeMillis())) end("nobody asked for anything");
        else ui.postDelayed(look, LOOK_MS);
    }

    private void hook(WebView page, String first) {
        script = WebViewCompat.addDocumentStartJavaScript(page, first, Collections.singleton("*"));
    }

    private void unhook() {
        ScriptHandler was = script;
        script = null;
        if (was != null) was.remove();
    }
}
