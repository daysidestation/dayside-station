package dev.daylightstation.daylight.cap.midibridge;

import static org.junit.Assert.*;

import org.junit.Test;

public class DoctorCheckTest {
    /** Every layer passing. */
    static DoctorCheck healthy() {
        DoctorCheck c = new DoctorCheck();
        c.jamcorderUp = true;
        c.pianoOnUsb = true;
        c.bleConnected = true;
        c.jamcorderSeesTablet = true;
        c.echo = DoctorCheck.ECHO_OK;
        c.pageVisible = true;
        c.pageSubscribed = true;
        c.pageLastFrameAgoMs = 800;
        return c;
    }

    @Test public void allLayersPassingIsOk() {
        assertEquals("ok", DoctorCheck.verdictOf(healthy()));
    }

    @Test public void theFirstFailingLayerIsTheVerdict() {
        DoctorCheck c = healthy();
        c.jamcorderUp = false;
        c.pianoOnUsb = null;
        c.echo = DoctorCheck.ECHO_TIMEOUT;
        assertEquals("jamcorder-unreachable", DoctorCheck.verdictOf(c));
    }

    @Test public void pianoOffUsbWithHealthyBluetoothIsPianoOffUsbNotABluetoothFault() {
        DoctorCheck c = healthy();
        c.pianoOnUsb = false;
        c.echo = DoctorCheck.ECHO_TIMEOUT;   // the probe dies at the router
        assertEquals("piano-off-usb", DoctorCheck.verdictOf(c));
        assertFalse(DoctorCheck.fixable(DoctorCheck.verdictOf(c)));
        assertEquals("Turn the piano off and on again.", DoctorCheck.advice("piano-off-usb"));
    }

    @Test public void bluetoothVerdicts() {
        DoctorCheck down = healthy();
        down.bleConnected = false;
        assertEquals("ble-down", DoctorCheck.verdictOf(down));
        DoctorCheck noClient = healthy();
        noClient.jamcorderSeesTablet = false;
        assertEquals("ble-zombie", DoctorCheck.verdictOf(noClient));
        DoctorCheck noEcho = healthy();
        noEcho.echo = DoctorCheck.ECHO_NOT_SENT;
        assertEquals("ble-zombie", DoctorCheck.verdictOf(noEcho));
    }

    @Test public void noRouterAddressSkipsTheFirstTwoLayers() {
        DoctorCheck c = healthy();
        c.jamcorderUp = null;
        c.pianoOnUsb = null;
        c.jamcorderSeesTablet = null;
        assertEquals("ok", DoctorCheck.verdictOf(c));
    }

    @Test public void aVisiblePageThatStoppedPollingIsDeafAndAHiddenOneIsNotJudged() {
        DoctorCheck c = healthy();
        c.pageLastFrameAgoMs = DoctorCheck.PAGE_STALE_MS + 1;
        assertEquals("page-deaf", DoctorCheck.verdictOf(c));
        c.pageLastFrameAgoMs = 500;
        c.pageSubscribed = false;
        assertEquals("page-deaf", DoctorCheck.verdictOf(c));
        c.pageVisible = false;
        assertEquals("ok", DoctorCheck.verdictOf(c));
    }

    @Test public void aLinkedTabletWithClientsButNoSubscriptionIsAStaleCache() {
        DoctorCheck c = healthy();
        c.jamcorderSeesTablet = false;
        c.jamcorderClients = 1;
        c.jamcorderSubscribed = 0;
        c.echo = DoctorCheck.ECHO_TIMEOUT;
        assertEquals("ble-stale-cache", DoctorCheck.verdictOf(c));
        assertTrue(DoctorCheck.bluetooth("ble-stale-cache"));
        assertTrue(DoctorCheck.fixable("ble-stale-cache"));
        assertNull(DoctorCheck.advice("ble-stale-cache"));
    }

    @Test public void noClientAtAllStaysAZombie() {
        DoctorCheck c = healthy();
        c.jamcorderSeesTablet = false;
        c.jamcorderClients = 0;
        c.jamcorderSubscribed = 0;
        c.echo = DoctorCheck.ECHO_TIMEOUT;
        assertEquals("ble-zombie", DoctorCheck.verdictOf(c));
    }

    @Test public void aSubscribedClientWithNoEchoAndNoBondIsUnbonded() {
        DoctorCheck c = healthy();
        c.jamcorderClients = 1;
        c.jamcorderSubscribed = 1;
        c.echo = DoctorCheck.ECHO_TIMEOUT;
        c.tabletBonded = false;
        assertEquals("ble-unbonded", DoctorCheck.verdictOf(c));
        assertTrue(DoctorCheck.bluetooth("ble-unbonded"));
        assertTrue(DoctorCheck.fixable("ble-unbonded"));
        assertEquals("Tap Fix to pair the tablet with the piano again.", DoctorCheck.advice("ble-unbonded"));
    }

    @Test public void aSubscribedClientWithNoEchoButABondOrAnUnknownBondIsAZombie() {
        for (Boolean bonded : new Boolean[] { true, null }) {
            DoctorCheck c = healthy();
            c.jamcorderClients = 1;
            c.jamcorderSubscribed = 1;
            c.echo = DoctorCheck.ECHO_TIMEOUT;
            c.tabletBonded = bonded;
            assertEquals(String.valueOf(bonded), "ble-zombie", DoctorCheck.verdictOf(c));
        }
    }

    @Test public void aWorkingEchoIsOkWhateverTheBondSays() {
        DoctorCheck c = healthy();
        c.jamcorderClients = 1;
        c.jamcorderSubscribed = 1;
        c.tabletBonded = false;
        assertEquals("ok", DoctorCheck.verdictOf(c));
    }

    @Test public void theJamcorderBlockCarriesUpClientsSubscribedAndMtu() throws Exception {
        DoctorCheck c = healthy();
        c.jamcorderClients = 2;
        c.jamcorderSubscribed = 1;
        c.jamcorderMtu = 185;
        org.json.JSONObject j = c.jamcorderJson();
        assertTrue(j.getBoolean("up"));
        assertEquals(2, j.getInt("clients"));
        assertEquals(1, j.getInt("subscribed"));
        assertEquals(185, j.getInt("mtu"));
    }
}
