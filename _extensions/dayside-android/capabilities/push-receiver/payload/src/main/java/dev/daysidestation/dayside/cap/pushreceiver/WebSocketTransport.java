package dev.daysidestation.dayside.cap.pushreceiver;

import org.java_websocket.client.WebSocketClient;
import org.java_websocket.handshake.ServerHandshake;

import java.net.URI;

/**
 * The link's socket: Java-WebSocket, shipped by the push-receiver shell half. wss checks
 * the server's certificate and host name. A peer that stops answering (a network that
 * went away without a close) is found by the library's ping within a minute and a half.
 */
final class WebSocketTransport implements PushLink.Transport {
    private static final int LOST_AFTER_SEC = 90;
    private final String pinnedUrl;

    WebSocketTransport(String origin) { pinnedUrl = busUrl(origin); }

    @Override public PushLink.Connection open(String url, PushLink.Events events) throws Exception {
        if (pinnedUrl == null || !pinnedUrl.equals(url)) throw new SecurityException("untrusted push URL");
        final WebSocketClient client = new WebSocketClient(new URI(url)) {
            @Override public void onOpen(ServerHandshake handshake) {
                if (handshake.getHttpStatus() != 101) { close(); return; }
                events.opened();
            }
            @Override public void onMessage(String message) { events.message(message); }
            @Override public void onClose(int code, String reason, boolean remote) {
                events.closed("code " + code + (remote ? " from home" : ""));
            }
            // A close always follows an error; the error's text can hold the address.
            @Override public void onError(Exception ex) { }
        };
        client.setConnectionLostTimeout(LOST_AFTER_SEC);
        client.connect();
        return new PushLink.Connection() {
            @Override public boolean send(String text) {
                try {
                    if (!client.isOpen()) return false;
                    client.send(text);
                    return true;
                } catch (RuntimeException closing) {
                    return false;
                }
            }

            @Override public void close() {
                try { client.close(); } catch (RuntimeException ignored) { }
            }
        };
    }

    /** The bus's address for a backend origin: ws(s)://host[:port]/ws. */
    static String busUrl(String origin) {
        if (origin == null || origin.isEmpty()) return null;
        if (origin.startsWith("https://")) return "wss://" + origin.substring("https://".length()) + "/ws";
        return null;
    }
}
