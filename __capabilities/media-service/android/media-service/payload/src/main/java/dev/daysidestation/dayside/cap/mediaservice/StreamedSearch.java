package dev.daysidestation.dayside.cap.mediaservice;

import org.json.JSONArray;
import org.json.JSONObject;

import java.util.ArrayList;
import java.util.Arrays;
import java.util.HashSet;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Set;
import java.util.function.LongSupplier;

/**
 * One phone search as home streams it (GET /api/v1/content/query/search/stream): every
 * source's items in the order they arrived, which sources have answered, failed or are still
 * out, and when the first item and Plex's answer came. Thread-safe: the stream's reader feeds
 * it ({@link #accept}), the port's callers wait on it ({@link #awaitChange}) and read copies.
 *
 * The household's own lists (list, query) start first at home and arrive first; nothing here
 * waits on a slow source to show what has come.
 */
final class StreamedSearch {
    /** The sources the phone asks, the household's own first. */
    static final List<String> TEXT_SOURCES = Arrays.asList("readalong", "singalong", "local", "text");
    static final List<String> SOURCES = new ArrayList<>();
    static {
        SOURCES.add("list");
        SOURCES.add("query");
        SOURCES.addAll(TEXT_SOURCES);
        SOURCES.add("plex");
    }
    static final String PLEX = "plex";

    private final LongSupplier clock;
    private final long startedAt;
    private final List<JSONObject> items = new ArrayList<>();
    private final Set<String> pending = new LinkedHashSet<>(SOURCES);
    private final Set<String> failed = new HashSet<>();
    private final List<JSONArray> books = new ArrayList<>();
    private int held;
    private int seq;
    private boolean complete, ended, cancelled, heard;
    private Exception failure;
    private long firstItemMs = -1, plexMs = -1;
    private boolean topExpected;
    private JSONArray top;
    private final List<String> headings = new ArrayList<>();

    StreamedSearch(LongSupplier clock) {
        this.clock = clock;
        this.startedAt = clock.getAsLong();
    }

    /** One event from the stream. True when it changed what a caller would draw. */
    synchronized boolean accept(JSONObject event) {
        if (ended || event == null) return false;
        String kind = Json.str(event, "event");
        boolean plexWasOut = pending.contains(PLEX);
        boolean changed = false;
        switch (kind) {
            case "pending": {
                JSONArray asked = event.optJSONArray("sources");
                if (asked != null) {
                    // Only the sources home will run are waited for (one it does not have is not "late").
                    Set<String> out = new LinkedHashSet<>();
                    for (int i = 0; i < asked.length(); i++) out.add(asked.optString(i));
                    pending.retainAll(out);
                }
                topExpected = event.optBoolean("top", false);
                break;
            }
            case "top": {
                // The leading rows, chosen once by home, and the order of the groups below them.
                top = event.optJSONArray("items");
                if (top == null) top = new JSONArray();
                JSONArray order = event.optJSONArray("groups");
                headings.clear();
                for (int i = 0; order != null && i < order.length(); i++) headings.add(order.optString(i));
                changed = true;
                break;
            }
            case "results": {
                JSONArray its = event.optJSONArray("items");
                for (int i = 0; its != null && i < its.length(); i++) {
                    JSONObject item = its.optJSONObject(i);
                    if (item == null) continue;
                    items.add(item);
                    if (firstItemMs < 0) firstItemMs = clock.getAsLong() - startedAt;
                }
                updatePending(event);
                changed = true;
                break;
            }
            case "source_error":
                failed.add(Json.str(event, "source"));
                pending.remove(Json.str(event, "source"));
                updatePending(event);
                changed = true;
                break;
            case "complete":
                complete = true;
                pending.clear();
                ended = true;
                changed = true;
                break;
            case "error":
                // Home's search itself failed: nothing more comes. Not an answer (heard stays as it was).
                ended = true;
                if (failure == null) failure = new java.io.IOException("search stream error");
                bump();
                return true;
            default:
                break;
        }
        if (plexWasOut && !pending.contains(PLEX) && plexMs < 0) plexMs = clock.getAsLong() - startedAt;
        if (changed) { heard = true; bump(); }
        return changed;
    }

    /** A results event says which sources are still out: the rest have answered (partial batches keep theirs). */
    private void updatePending(JSONObject event) {
        JSONArray out = event.optJSONArray("pending");
        if (out == null) return;
        Set<String> still = new HashSet<>();
        for (int i = 0; i < out.length(); i++) still.add(out.optString(i));
        pending.retainAll(still);
    }

    /** The stream ended: by home's complete, a dropped link or {@code why} (null for a plain end). */
    synchronized void end(Exception why) {
        if (ended) return;
        ended = true;
        if (why != null && failure == null) failure = why;
        bump();
    }

    /** The search was replaced or the screen left it: waiters return, nothing more is read. */
    synchronized void cancel() {
        cancelled = true;
        ended = true;
        bump();
    }

    /** One more answer (an author's books) is on its way: the search is not done until it is released. */
    synchronized void hold() { held++; }

    /** An author's books, appended to Books, then the hold released. */
    synchronized void release(JSONArray found) {
        if (found != null && found.length() > 0) books.add(found);
        held = Math.max(0, held - 1);
        bump();
    }

    private void bump() {
        seq++;
        notifyAll();
    }

    /** Waits until something changed after {@code afterSeq}, the search ended or {@code waitMs} passed. */
    synchronized int awaitChange(int afterSeq, long waitMs) {
        long deadline = System.currentTimeMillis() + Math.max(0, waitMs);
        while (seq == afterSeq && !done()) {
            long left = deadline - System.currentTimeMillis();
            if (left <= 0) break;
            try { wait(left); } catch (InterruptedException e) { Thread.currentThread().interrupt(); break; }
        }
        return seq;
    }

    /** Waits until the search is done or {@code waitMs} passed. */
    synchronized void awaitDone(long waitMs) {
        long deadline = System.currentTimeMillis() + Math.max(0, waitMs);
        while (!done()) {
            long left = deadline - System.currentTimeMillis();
            if (left <= 0) return;
            try { wait(left); } catch (InterruptedException e) { Thread.currentThread().interrupt(); return; }
        }
    }

    /** Home will send the leading rows and has not yet: nothing is drawn, so nothing drawn moves. */
    synchronized boolean awaitingTop() { return topExpected && top == null && !ended; }

    /** The leading rows home chose, in order; empty when it sent none (an older home). */
    synchronized JSONArray top() { return top == null ? new JSONArray() : top; }

    /** Home's headings in the order the groups are drawn; empty when it sent none. */
    synchronized List<String> headings() { return new ArrayList<>(headings); }

    /** Everything that will come has come: the stream ended and no author's books are still out. */
    synchronized boolean done() { return cancelled || (ended && held == 0); }

    synchronized int seq() { return seq; }

    synchronized boolean complete() { return complete; }

    synchronized boolean cancelled() { return cancelled; }

    synchronized boolean ended() { return ended; }

    /** Why the stream could not be read, when it failed before home said complete. */
    synchronized Exception failure() { return failure; }

    synchronized boolean anyItems() { return !items.isEmpty(); }

    /** Whether home said anything at all (an event other than pending). */
    synchronized boolean heard() { return heard; }

    /** Plex answered (with or without items) or failed. */
    synchronized boolean plexDone() { return !pending.contains(PLEX); }

    /** Plex failed, or the stream ended with Plex still out. */
    synchronized boolean plexLate() { return failed.contains(PLEX) || (ended && !complete && pending.contains(PLEX)); }

    /** A text source failed, or the stream ended with one still out. */
    synchronized boolean textLate() {
        for (String s : TEXT_SOURCES) if (failed.contains(s) || (ended && !complete && pending.contains(s))) return true;
        return false;
    }

    /** Milliseconds from the start to the first item, or -1. */
    synchronized long firstItemMs() { return firstItemMs; }

    /** Milliseconds from the start to Plex's answer (or failure), or -1. */
    synchronized long plexMs() { return plexMs; }

    /** {items:[...]} in arrival order (a copy). */
    synchronized JSONObject found() {
        JSONArray all = new JSONArray();
        for (JSONObject i : items) all.put(i);
        try { return new JSONObject().put("items", all); } catch (Exception never) { throw new IllegalStateException(never); }
    }

    /** Plex's items alone, in arrival order (to find authors among them). */
    synchronized JSONObject plexFound() {
        JSONArray all = new JSONArray();
        for (JSONObject i : items) if (Json.str(i, "id").startsWith(PLEX + ":")) all.put(i);
        try { return new JSONObject().put("items", all); } catch (Exception never) { throw new IllegalStateException(never); }
    }

    /** Authors' books that came, in arrival order. */
    synchronized List<JSONArray> books() { return new ArrayList<>(books); }
}
