package dev.daylightstation.daylight.cap.midibridge;

import static org.junit.Assert.*;

import org.junit.Test;

import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.util.zip.GZIPOutputStream;

public class JamcorderTest {
    /** A saved answer from the router, names and addresses replaced: the piano was off its USB port. */
    private static byte[] saved() throws Exception {
        try (InputStream in = JamcorderTest.class.getResourceAsStream("/jamcorder-device-state.deflate")) {
            ByteArrayOutputStream out = new ByteArrayOutputStream();
            byte[] buf = new byte[4096];
            int n;
            while ((n = in.read(buf)) > 0) out.write(buf, 0, n);
            return out.toByteArray();
        }
    }

    @Test public void readsTheSavedAnswerAsTheRouterSendsIt() throws Exception {
        Jamcorder.State s = Jamcorder.parse(saved(), "deflate");
        assertTrue(s.reachable);
        assertFalse("usb is not among its active inputs", s.pianoOnUsb);
        assertEquals(1, s.bleClients);
        assertEquals(1437, s.uptimeS);
        assertNull(s.error);
    }

    @Test public void usbAmongTheActiveInputsIsThePianoOnItsPort() throws Exception {
        String json = new String(Jamcorder.decode(saved(), "deflate"), StandardCharsets.UTF_8)
                .replace("\"activeInputs\": [\n   \"uart\",", "\"activeInputs\": [\n   \"usb\", \"uart\",");
        assertTrue(json.contains("\"usb\", \"uart\""));
        ByteArrayOutputStream gz = new ByteArrayOutputStream();
        try (GZIPOutputStream out = new GZIPOutputStream(gz)) { out.write(json.getBytes(StandardCharsets.UTF_8)); }
        assertTrue("gzip is read too", Jamcorder.parse(gz.toByteArray(), "gzip").pianoOnUsb);
        assertTrue("and plain JSON", Jamcorder.parse(json.getBytes(StandardCharsets.UTF_8), null).pianoOnUsb);
    }

    @Test public void aClientWithNoSubscriptionIsNotCounted() {
        String json = "{\"bluetoothState\":{\"clients\":[{\"subscriptions\":[]},{\"subscriptions\":[{\"chrName\":\"Ble Midi\"}]}]}}";
        Jamcorder.State s = Jamcorder.parse(json.getBytes(StandardCharsets.UTF_8), null);
        assertEquals(1, s.bleClients);
        assertEquals(-1, s.uptimeS);
    }

    @Test public void anUnreadableBodyIsAnUnreachableRouterNotACrash() {
        Jamcorder.State s = Jamcorder.parse(new byte[] { 0x78, 0x01, 0x02 }, "deflate");
        assertFalse(s.reachable);
        assertNotNull(s.error);
    }

    @Test public void nothingListeningIsUnreachable() {
        Jamcorder.State s = Jamcorder.fetch("http://127.0.0.1:1", 500);
        assertFalse(s.reachable);
        assertNotNull(s.error);
    }

    @Test public void countsEveryClientAndTheLargestMtu() {
        String json = "{\"bluetoothState\":{\"clients\":[{\"mtu\":23,\"subscriptions\":[]},"
                + "{\"mtu\":185,\"subscriptions\":[{\"chrName\":\"Ble Midi\"}]}]}}";
        Jamcorder.State s = Jamcorder.parse(json.getBytes(StandardCharsets.UTF_8), null);
        assertEquals(2, s.bleClientsTotal);
        assertEquals(1, s.bleClients);
        assertEquals(185, s.bleMtu);
    }

    @Test public void aStaleCachePayloadHasAClientAtMtu23AndNoSubscription() {
        String json = "{\"bluetoothState\":{\"clients\":[{\"mtu\":23,\"subscriptions\":[]}]}}";
        Jamcorder.State s = Jamcorder.parse(json.getBytes(StandardCharsets.UTF_8), null);
        assertEquals(1, s.bleClientsTotal);
        assertEquals(0, s.bleClients);
        assertEquals(23, s.bleMtu);
    }

    @Test public void noClientsMeansMtuMinusOne() {
        Jamcorder.State s = Jamcorder.parse("{\"bluetoothState\":{\"clients\":[]}}".getBytes(StandardCharsets.UTF_8), null);
        assertEquals(0, s.bleClientsTotal);
        assertEquals(-1, s.bleMtu);
        assertEquals(-1, Jamcorder.State.unreachable("x").bleMtu);
    }

    @Test public void theSavedAnswerCountsItsClient() throws Exception {
        Jamcorder.State s = Jamcorder.parse(saved(), "deflate");
        assertEquals(1, s.bleClientsTotal);
    }

    @Test public void readsTheUsbCountsOfASilentPiano() {
        String json = "{\"midiConverters\":{\"activeInputs\":[\"usb\"]},\"midiMsgCounts\":{\"ble\":{\"in\":157,\"out\":0,\"usbOut\":157},"
                + "\"usb\":{\"in\":0,\"out\":157}}}";
        Jamcorder.State s = Jamcorder.parse(json.getBytes(StandardCharsets.UTF_8), null);
        assertTrue(s.pianoOnUsb);
        assertEquals(0, s.usbIn);
        assertEquals(157, s.usbOut);
    }

    @Test public void absentCountsAreMinusOne() {
        Jamcorder.State s = Jamcorder.parse("{}".getBytes(StandardCharsets.UTF_8), null);
        assertEquals(-1, s.usbIn);
        assertEquals(-1, s.usbOut);
        assertEquals(-1, new Jamcorder.State(true, true, 1, 5000, null).usbIn);
    }
}
