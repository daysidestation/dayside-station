package dev.daysidestation.dayside.cap.mediaservice;

import org.json.JSONObject;

/**
 * Server-sent events read line by line, pure. Home's search stream sends each event as
 * {@code data: <json>} and a blank line, the event's name inside the JSON
 * ({@code {"event":"results", ...}}). A comment line ({@code :}) and the {@code event:},
 * {@code id:} and {@code retry:} fields are ignored; several {@code data:} lines of one event
 * are joined with a newline, as the SSE format says. An event whose data is not a JSON object
 * is dropped.
 */
final class SseEvents {
    interface Sink {
        void event(JSONObject event) throws Exception;
    }

    private final Sink sink;
    private final StringBuilder data = new StringBuilder();
    private boolean any;

    SseEvents(Sink sink) { this.sink = sink; }

    /** One line, without its line end (a trailing CR is dropped too). */
    void line(String raw) throws Exception {
        if (raw == null) return;
        String line = raw.endsWith("\r") ? raw.substring(0, raw.length() - 1) : raw;
        if (line.isEmpty()) { dispatch(); return; }
        if (line.startsWith(":")) return;
        int colon = line.indexOf(':');
        String field = colon < 0 ? line : line.substring(0, colon);
        if (!"data".equals(field)) return;
        String value = colon < 0 ? "" : line.substring(colon + 1);
        if (value.startsWith(" ")) value = value.substring(1);
        if (any) data.append('\n');
        data.append(value);
        any = true;
    }

    /** The end of the stream: an event not yet ended by a blank line is still delivered. */
    void end() throws Exception { dispatch(); }

    private void dispatch() throws Exception {
        if (!any) return;
        String text = data.toString();
        data.setLength(0);
        any = false;
        JSONObject event;
        try { event = new JSONObject(text); } catch (Exception notJson) { return; }
        sink.event(event);
    }
}
