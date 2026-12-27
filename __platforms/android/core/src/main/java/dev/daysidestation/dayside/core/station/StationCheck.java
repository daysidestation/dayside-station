package dev.daysidestation.dayside.core.station;

import java.io.InputStream;
import java.net.InetSocketAddress;
import java.net.Socket;
import java.nio.charset.StandardCharsets;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.ScheduledFuture;
import java.util.concurrent.TimeUnit;
import javax.net.ssl.SSLParameters;
import javax.net.ssl.SSLSocket;
import javax.net.ssl.SSLSocketFactory;

/**
 * What answers at a place. Only a valid certificate for the station's name proves anything, and only the station's own
 * answer to the health request says that it serves: a sign-in page or a refusal in front of it holds the certificate too.
 */
interface StationCheck {
    /** NONE: another machine, nothing, or something that turns this device away. HERE: the certificate, not serving. READY: serving. */
    enum Answer { NONE, HERE, READY }

    Answer at(StationPlace place, int timeoutMs);

    int ANSWER_MAX = 16 * 1024;

    /** The station's own health answer: 200, and its words. */
    static boolean own(CharSequence said) {
        String all = said.length() < 40 || said.charAt(said.length() - 1) != '}' ? "" : said.toString();
        return all.matches("(?s)HTTP/1\\.[01] 200.*") && all.contains("\"ok\":true") && all.contains("\"server\":");
    }

    static StationCheck certificate(String host, SSLSocketFactory tls, ScheduledExecutorService timer) {
        return (place, timeoutMs) -> {
            boolean proved = false;
            ScheduledFuture<?> end = null;
            try (Socket plain = new Socket()) {
                // One deadline for all of it: a machine that answers a byte at a time cannot hold this up.
                end = timer.schedule(() -> { try { plain.close(); } catch (Exception closed) { } }, timeoutMs, TimeUnit.MILLISECONDS);
                plain.connect(new InetSocketAddress(place.address, place.port), timeoutMs);
                plain.setSoTimeout(timeoutMs);
                try (SSLSocket secure = (SSLSocket) tls.createSocket(plain, host, place.port, true)) {
                    SSLParameters rules = secure.getSSLParameters();
                    rules.setEndpointIdentificationAlgorithm("HTTPS");
                    secure.setSSLParameters(rules);
                    secure.startHandshake();
                    proved = true;
                    secure.getOutputStream().write(("GET /api/v1/health/live HTTP/1.1\r\nHost: " + host
                            + "\r\nConnection: close\r\n\r\n").getBytes(StandardCharsets.US_ASCII));
                    InputStream in = secure.getInputStream();
                    StringBuilder said = new StringBuilder();
                    for (int c; said.length() < ANSWER_MAX && !own(said) && (c = in.read()) >= 0; ) said.append((char) c);
                    if (own(said)) return Answer.READY;
                    // A restart: the proxy's 5xx, or a connection cut off. Anything else was said by something else.
                    return said.length() < 12 || said.toString().matches("(?s)HTTP/1\\.[01] 5.*") ? Answer.HERE : Answer.NONE;
                }
            } catch (Exception refused) {
                return proved ? Answer.HERE : Answer.NONE;
            } finally {
                if (end != null) end.cancel(false);
            }
        };
    }
}
