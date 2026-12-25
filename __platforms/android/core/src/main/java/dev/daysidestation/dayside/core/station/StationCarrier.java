package dev.daysidestation.dayside.core.station;

import java.io.Closeable;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.net.ServerSocket;
import java.net.Socket;
import java.nio.charset.StandardCharsets;
import java.util.Collections;
import java.util.Locale;
import java.util.Set;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.RejectedExecutionException;

/**
 * Carries the app's connections to the station: an HTTP CONNECT proxy on this device only. It
 * reaches nothing but the station, and cannot read what it carries: the page or the caller
 * makes its own TLS connection through it and checks the certificate itself.
 */
final class StationCarrier implements Closeable {
    private static final int DIAL_MS = 5000, REQUEST_MS = 5000, REQUEST_MAX = 8192;

    private final String target;
    private final StationFinder finder;
    private final ExecutorService pool;
    private final ServerSocket door;
    private final Set<Socket> open = Collections.newSetFromMap(new ConcurrentHashMap<>());

    StationCarrier(String host, int port, StationFinder finder, ExecutorService pool) throws IOException {
        this.target = (host + ":" + port).toLowerCase(Locale.ROOT);
        this.finder = finder;
        this.pool = pool;
        this.door = new ServerSocket(0, 64, InetAddress.getByAddress(new byte[] { 127, 0, 0, 1 }));
        pool.execute(this::listen);
    }

    int port() { return door.getLocalPort(); }

    private void listen() {
        while (!door.isClosed()) {
            try {
                Socket client = door.accept();
                open.add(client);
                try { pool.execute(() -> serve(client)); } catch (RejectedExecutionException stopping) { drop(client); }
            } catch (IOException closed) { /* The loop ends when the door does. */ }
        }
    }

    private void serve(Socket client) {
        Socket onward = null;
        try {
            client.setSoTimeout(REQUEST_MS);
            client.setTcpNoDelay(true);
            String[] request = head(client.getInputStream()).split(" ", 3);
            if (!request[0].equals("CONNECT")) { answer(client, "404 Not Found"); return; }
            if (request.length < 3 || !request[1].toLowerCase(Locale.ROOT).equals(target)) { answer(client, "403 Forbidden"); return; }
            onward = reach();
            if (onward == null) { answer(client, "502 Bad Gateway"); return; }
            client.setSoTimeout(0);
            client.getOutputStream().write("HTTP/1.1 200 Connection Established\r\n\r\n".getBytes(StandardCharsets.US_ASCII));
            final Socket there = onward;
            pool.execute(() -> copy(client, there));
            // Once the station has said everything, neither side has more to do.
            copy(there, client);
        } catch (Exception broken) { /* Both are closed below. */
        } finally {
            if (onward != null) drop(onward);
            drop(client);
        }
    }

    /** The request line. The rest of the head is read and ignored; nothing past it is touched. */
    private static String head(InputStream in) throws IOException {
        StringBuilder all = new StringBuilder();
        for (int c; (c = in.read()) >= 0; ) {
            all.append((char) c);
            if (c == '\n' && all.length() >= 4 && all.substring(all.length() - 4).equals("\r\n\r\n")) return all.substring(0, all.indexOf("\r\n"));
            if (all.length() > REQUEST_MAX) break;
        }
        throw new IOException("no request");
    }

    private static void answer(Socket client, String status) throws IOException {
        client.getOutputStream().write(("HTTP/1.1 " + status + "\r\nContent-Length: 0\r\nConnection: close\r\n\r\n").getBytes(StandardCharsets.US_ASCII));
    }

    /** A connection to the station wherever it is, looking once more when the last place stopped answering. */
    private Socket reach() {
        for (int turn = 0; turn < 2 && !door.isClosed(); turn++) {
            StationPlace place = finder.find();
            if (place == null) return null;
            Socket socket = new Socket();
            open.add(socket);
            try {
                socket.setTcpNoDelay(true);
                socket.setKeepAlive(true);
                socket.connect(new InetSocketAddress(place.address, place.port), DIAL_MS);
                return socket;
            } catch (IOException gone) {
                drop(socket);
                finder.lost();
            }
        }
        return null;
    }

    /** Copies until the end, then tells the other side there is no more. A broken side closes both. */
    private void copy(Socket from, Socket to) {
        byte[] buffer = new byte[32 * 1024];
        try {
            InputStream in = from.getInputStream();
            OutputStream out = to.getOutputStream();
            for (int n; (n = in.read(buffer)) >= 0; ) out.write(buffer, 0, n);
            to.shutdownOutput();
        } catch (IOException broken) {
            drop(from);
            drop(to);
        }
    }

    private void drop(Socket socket) {
        open.remove(socket);
        try { socket.close(); } catch (IOException closed) { }
    }

    @Override public void close() {
        try { door.close(); } catch (IOException closed) { }
        for (Socket socket : open) drop(socket);
    }
}
