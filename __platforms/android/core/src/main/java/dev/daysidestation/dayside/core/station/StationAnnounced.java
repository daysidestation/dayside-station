package dev.daysidestation.dayside.core.station;

import java.io.ByteArrayOutputStream;
import java.net.DatagramPacket;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.net.MulticastSocket;
import java.net.NetworkInterface;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.Locale;
import java.util.TreeSet;

/**
 * Asks the home network where the station is (mDNS service _dayside._tcp). Each answer is only
 * a claim: its address and ports still have to pass the certificate check. The question asks for
 * an answer to this socket alone, so Android needs no multicast lock. The rules are those of
 * __platforms/linux/terminal/announced.mjs.
 */
final class StationAnnounced {
    private static final String[] SERVICE = { "_dayside", "_tcp", "local" };
    private static final int PTR = 12, SRV = 33, MOST = 16;

    private StationAnnounced() { }

    static byte[] question() {
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        out.write(new byte[] { 0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0 }, 0, 12);
        for (String part : SERVICE) {
            byte[] name = part.getBytes(StandardCharsets.US_ASCII);
            out.write(name.length);
            out.write(name, 0, name.length);
        }
        out.write(new byte[] { 0, 0, PTR, (byte) 0x80, 1 }, 0, 5);
        return out.toByteArray();
    }

    /** The ports a server gives for the station, lowest first. Anything malformed gives none. */
    static List<Integer> portsIn(byte[] m, int length) {
        TreeSet<Integer> ports = new TreeSet<>();
        try {
            int[] at = { 12 };
            for (int n = u16(m, 4, length); n > 0; n--) { name(m, at, length); at[0] += 4; }
            for (int n = u16(m, 6, length) + u16(m, 8, length) + u16(m, 10, length); n > 0; n--) {
                String name = name(m, at, length);
                int data = at[0] + 10;
                if (u16(m, at[0], length) == SRV && name.endsWith("." + String.join(".", SERVICE))) {
                    int port = u16(m, data + 4, length);
                    if (port > 0) ports.add(port);
                }
                at[0] = data + u16(m, at[0] + 8, length);
            }
        } catch (IndexOutOfBoundsException malformed) {
            return Collections.emptyList();
        }
        List<Integer> out = new ArrayList<>(ports);
        return out.size() > 4 ? out.subList(0, 4) : out;
    }

    private static int u16(byte[] m, int at, int length) {
        if (at < 0 || at + 2 > length) throw new IndexOutOfBoundsException();
        return (m[at] & 0xff) << 8 | (m[at + 1] & 0xff);
    }

    /** A name; at[0] moves past it. Names may point back into the message. */
    private static String name(byte[] m, int[] at, int length) {
        StringBuilder out = new StringBuilder();
        int i = at[0], end = -1;
        for (int step = 0; step < 64; step++) {
            if (i < 0 || i >= length) throw new IndexOutOfBoundsException();
            int size = m[i] & 0xff;
            if (size >= 0xc0) {
                if (end < 0) end = i + 2;
                i = u16(m, i, length) & 0x3fff;
                continue;
            }
            if (size == 0) {
                at[0] = end < 0 ? i + 1 : end;
                return out.toString().toLowerCase(Locale.ROOT);
            }
            if (i + 1 + size > length) throw new IndexOutOfBoundsException();
            if (out.length() > 0) out.append('.');
            out.append(new String(m, i + 1, size, StandardCharsets.ISO_8859_1));
            i += size + 1;
        }
        throw new IndexOutOfBoundsException();
    }

    /** Asks from one of this device's own addresses, and listens for a little over a second. */
    static List<StationPlace> ask(String own, int waitMs) {
        List<StationPlace> found = new ArrayList<>();
        try (MulticastSocket socket = new MulticastSocket(new InetSocketAddress(own, 0))) {
            NetworkInterface card = NetworkInterface.getByInetAddress(InetAddress.getByName(own));
            if (card != null) socket.setNetworkInterface(card);
            byte[] q = question();
            socket.send(new DatagramPacket(q, q.length, InetAddress.getByName("224.0.0.251"), 5353));
            long end = System.nanoTime() + waitMs * 1_000_000L;
            byte[] buffer = new byte[9000];
            for (long left = waitMs; left > 0 && found.size() < MOST; left = (end - System.nanoTime()) / 1_000_000L) {
                socket.setSoTimeout((int) left);
                DatagramPacket answer = new DatagramPacket(buffer, buffer.length);
                socket.receive(answer);
                for (int port : portsIn(buffer, answer.getLength())) {
                    StationPlace place = new StationPlace(answer.getAddress().getHostAddress(), port);
                    if (!found.contains(place) && found.size() < MOST) found.add(place);
                }
            }
        } catch (Exception noMoreAnswers) { /* The wait is over, or this network has no multicast. */ }
        return found;
    }
}
