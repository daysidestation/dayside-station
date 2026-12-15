package dev.daysidestation.dayside.core.spi;

import org.json.JSONObject;

/**
 * Playback and capture that run on the instrument's side of the bridge: the sequencer
 * owns when recorded notes sound, and the recorder owns when played notes are stamped,
 * so neither depends on the page's main thread. Provided by midi-bridge; the page
 * reaches it through webview-host.
 *
 * Every call names an owner (the page's bridge token). Whatever an owner starts is
 * released when {@link #release} is called for it, so a page that goes away cannot
 * leave the piano playing.
 */
public interface PianoTransport {
    /**
     * Runs one command ({@code seq.*} or {@code rec.*}) and answers with a JSON object
     * that always carries {@code ok}.
     */
    JSONObject call(String owner, String method, JSONObject arg);

    /** The owner's page is gone: stop what it started and release every note it holds. */
    void release(String owner);

    /** State frames ({@code seq.state}, {@code seq.ended}, {@code rec.state}) as they happen. */
    void listen(Listener l);

    void unlisten(Listener l);

    interface Listener {
        void frame(JSONObject frame);
    }
}
