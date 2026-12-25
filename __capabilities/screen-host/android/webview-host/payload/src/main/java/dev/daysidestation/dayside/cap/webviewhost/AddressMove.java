package dev.daysidestation.dayside.cap.webviewhost;

import android.content.Context;
import android.os.Handler;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import dev.daysidestation.dayside.core.kiosk.Origins;
import java.io.File;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.util.function.Consumer;

/**
 * A screen that moved to another address (webview.previousUrl). A browser keeps what pages saved
 * apart by address, so it is copied to the new one once, before the first page opens there. The
 * old copy stays, and nothing already saved at the new address is replaced. A page asked for at
 * the old address opens at the new one. The Linux screens' version is
 * __platforms/linux/terminal/carry.mjs. Main thread only, but for {@link #now}.
 */
final class AddressMove {
    /** A page is not kept waiting longer than this. The copy is then tried again at the next load. */
    private static final long WAIT_MS = 8000;

    private final Handler ui;
    private final Consumer<String> note;
    private boolean busy;

    AddressMove(Handler ui, Consumer<String> note) { this.ui = ui; this.note = note; }

    /** The same page at the start page's address when {@code url} is at the previous one; otherwise {@code url}. */
    static String now(String url, String previous, String start) {
        String old = Origins.of(previous), current = Origins.of(start);
        if (url == null || old == null || current == null || old.equals(current) || !old.equals(Origins.of(url))) return url;
        String rest = url.trim().substring(url.trim().indexOf("://") + 3);
        int end = rest.length();
        for (char stop : new char[] { '/', '?', '#' }) {
            int i = rest.indexOf(stop);
            if (i >= 0 && i < end) end = i;
        }
        return current + rest.substring(end);
    }

    /** What is written once the copy is made, or null when there is nothing to copy. */
    static String record(String previous, String start) {
        String old = Origins.of(previous), current = Origins.of(start);
        return old == null || current == null || old.equals(current) ? null : old + " " + current;
    }

    static boolean done(File file, String record) {
        try { return record.equals(new String(Files.readAllBytes(file.toPath()), StandardCharsets.UTF_8)); }
        catch (Exception notYet) { return false; }
    }

    /** Runs {@code open} once what was saved is at the new address, or at once when there is nothing to do. */
    @android.annotation.SuppressLint("SetJavaScriptEnabled")
    void before(Context window, String previous, String start, Runnable open) {
        final String record = record(previous, start);
        final File file = window == null ? null : new File(window.getFilesDir(), "address-move.txt");
        if (record == null || file == null || busy || done(file, record)) { open.run(); return; }
        busy = true;
        final WebView[] aside = { null };
        final Runnable finish = () -> {
            if (!busy) return;
            busy = false;
            if (aside[0] != null) aside[0].destroy();
            open.run();
        };
        try {
            WebView page = aside[0] = new WebView(window);
            page.getSettings().setJavaScriptEnabled(true);
            page.getSettings().setDomStorageEnabled(true);
            // Two empty pages, each at one address. Neither is fetched, so this needs no network.
            show(page, Origins.of(previous), () -> page.evaluateJavascript("Object.entries(localStorage)", saved -> {
                if (!busy) return;
                if (saved == null || !saved.startsWith("[")) { note.accept("saved settings not read at the previous address"); finish.run(); return; }
                show(page, Origins.of(start), () -> page.evaluateJavascript(add(saved), added -> {
                    if (!busy) return;
                    if (added != null && added.matches("\\d+")) {
                        try { Files.write(file.toPath(), record.getBytes(StandardCharsets.UTF_8)); }
                        catch (Exception again) { /* Copied again at the next start, which changes nothing. */ }
                        note.accept("kept " + added + " saved settings from the previous address");
                    } else note.accept("saved settings not copied to the new address");
                    finish.run();
                }));
            }));
            ui.postDelayed(finish, WAIT_MS);
        } catch (RuntimeException noWebView) {
            note.accept("saved settings not copied: " + noWebView);
            finish.run();
        }
    }

    private static void show(WebView page, String origin, Runnable shown) {
        final boolean[] once = { false };
        page.setWebViewClient(new WebViewClient() {
            @Override public void onPageFinished(WebView view, String url) {
                if (!once[0]) { once[0] = true; shown.run(); }
            }
        });
        page.loadDataWithBaseURL(origin + "/", "<!doctype html>", "text/html", "utf-8", null);
    }

    /** {@code saved} is the JSON the browser itself made of the old entries. */
    static String add(String saved) {
        return "(()=>{let n=0;for(const [k,v] of " + saved + ")if(localStorage.getItem(k)===null){localStorage.setItem(k,v);n++}return n})()";
    }
}
