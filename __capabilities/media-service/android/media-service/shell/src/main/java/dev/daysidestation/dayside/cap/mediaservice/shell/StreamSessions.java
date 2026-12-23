package dev.daysidestation.dayside.cap.mediaservice.shell;

import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;

/**
 * Stream sessions (spec S4): every neutral stream request (GET /api/v1/stream/:contentId) the phone
 * plays names a stream session of its own, carried on the item ({@link #EXTRA}). Leaving the item
 * releases it (home ends the stream and answers 410 for it afterwards); a return, or a 410, plays a
 * fresh copy with a new session. Read from the item, never from a URL. Pure.
 */
final class StreamSessions {
    private StreamSessions() { }

    /** The item's stream session id. */
    static final String EXTRA = "dayside.streamSession";
    /** The neutral request without its session: what a fresh session is named on. */
    static final String EXTRA_REQUEST = "dayside.streamRequest";

    /** A new stream session id: a uuid, the shape Plex adopts as its transcode's id. */
    static String newId() { return UUID.randomUUID().toString(); }

    /** The neutral request {@code request} naming stream session {@code id}. */
    static String urlFor(String request, String id) {
        return request + (request.indexOf('?') >= 0 ? "&" : "?") + "streamSession=" + id;
    }

    /** A released session and the item it streamed. */
    static final class Released {
        final String itemId, sessionId;
        Released(String itemId, String sessionId) { this.itemId = itemId; this.sessionId = sessionId; }
    }

    /** The sessions of the items the player has played; the ones to release are handed out once. Bounded. */
    static final class Ledger {
        static final int MAX = 20;
        private final Map<String, String> owner = new LinkedHashMap<>(); // session -> item

        synchronized void observe(String itemId, String sessionId) {
            if (itemId == null || sessionId == null || sessionId.isEmpty()) return;
            owner.remove(sessionId);
            owner.put(sessionId, itemId);
            while (owner.size() > MAX) owner.remove(owner.keySet().iterator().next());
        }

        /** The sessions of every item but {@code keepItemId}, released. */
        synchronized List<Released> leaving(String keepItemId) {
            List<Released> out = new ArrayList<>();
            for (java.util.Iterator<Map.Entry<String, String>> i = owner.entrySet().iterator(); i.hasNext(); ) {
                Map.Entry<String, String> e = i.next();
                if (!e.getValue().equals(keepItemId)) { out.add(new Released(e.getValue(), e.getKey())); i.remove(); }
            }
            return out;
        }

        /** Every session, released. */
        synchronized List<Released> all() {
            List<Released> out = new ArrayList<>();
            for (Map.Entry<String, String> e : owner.entrySet()) out.add(new Released(e.getValue(), e.getKey()));
            owner.clear();
            return out;
        }
    }
}
