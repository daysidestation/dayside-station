package dev.daysidestation.dayside.core.station;

import java.io.IOException;
import java.net.InetAddress;
import java.net.Socket;
import java.util.function.Predicate;
import javax.net.ssl.SSLSocketFactory;

/**
 * The process's TLS sockets, less one kind: a connection to the station that did not go through the carrier.
 * Android's HttpsURLConnection goes straight on when every proxy it was given has failed, asked to or not, and away
 * from home straight on is whatever stands in front of the station outside. Nothing has been sent when it is refused.
 */
final class CarriedOnly extends SSLSocketFactory {
    private final SSLSocketFactory real;
    /** Whether this host is reached through the carrier or not at all. */
    private final Predicate<String> carried;

    CarriedOnly(SSLSocketFactory real, Predicate<String> carried) { this.real = real; this.carried = carried; }

    private void allow(String host, InetAddress to) throws IOException {
        if (carried.test(host) && (to == null || !to.isLoopbackAddress())) throw new java.net.ConnectException("no way to the station");
    }

    @Override public Socket createSocket(Socket s, String host, int port, boolean autoClose) throws IOException {
        allow(host, s.getInetAddress());
        return real.createSocket(s, host, port, autoClose);
    }
    @Override public Socket createSocket(String host, int port) throws IOException {
        allow(host, null);
        return real.createSocket(host, port);
    }
    @Override public Socket createSocket(String host, int port, InetAddress from, int fromPort) throws IOException {
        allow(host, null);
        return real.createSocket(host, port, from, fromPort);
    }
    @Override public Socket createSocket() throws IOException { return real.createSocket(); }
    @Override public Socket createSocket(InetAddress to, int port) throws IOException { return real.createSocket(to, port); }
    @Override public Socket createSocket(InetAddress to, int port, InetAddress from, int fromPort) throws IOException {
        return real.createSocket(to, port, from, fromPort);
    }
    @Override public String[] getDefaultCipherSuites() { return real.getDefaultCipherSuites(); }
    @Override public String[] getSupportedCipherSuites() { return real.getSupportedCipherSuites(); }
}
