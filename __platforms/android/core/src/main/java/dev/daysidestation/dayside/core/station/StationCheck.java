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

/** What answers at a place. Only a valid certificate for the station's name proves anything. */
interface StationCheck {
    /** NONE: another machine or nothing. HERE: the station's certificate, not serving. READY: serving. */
    enum Answer { NONE, HERE, READY }

    Answer at(StationPlace place, int timeoutMs);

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
                    StringBuilder status = new StringBuilder();
                    for (int c; status.length() < 12 && (c = in.read()) >= 0; ) status.append((char) c);
                    return status.toString().matches("HTTP/1\\.[01] 200") ? Answer.READY : Answer.HERE;
                }
            } catch (Exception refused) {
                return proved ? Answer.HERE : Answer.NONE;
            } finally {
                if (end != null) end.cancel(false);
            }
        };
    }
}
