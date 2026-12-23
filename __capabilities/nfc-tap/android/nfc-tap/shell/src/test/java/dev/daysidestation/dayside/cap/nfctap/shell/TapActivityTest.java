package dev.daysidestation.dayside.cap.nfctap.shell;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertNull;

import org.junit.Test;

public class TapActivityTest {
    @Test public void thePortIsNamedNfc() {
        assertEquals("nfc", TapActivity.PORT);
    }

    @Test public void aTagIdIsLowerCaseHex() {
        assertEquals("04a1b2c3d4e5f6", TapActivity.hex(new byte[] { 0x04, (byte) 0xA1, (byte) 0xB2, (byte) 0xC3, (byte) 0xD4, (byte) 0xE5, (byte) 0xF6 }));
    }

    @Test public void noIdOrAnImplausibleOneIsNull() {
        assertNull(TapActivity.hex(null));
        assertNull(TapActivity.hex(new byte[0]));
        assertNull(TapActivity.hex(new byte[17]));
    }

    @Test public void anIntentThatIsNotATagDispatchHasNoUid() {
        assertNull(TapActivity.uidOf(null));
    }

    @Test public void smartCardsSkipInspectionAndDebounceBothTechnologies() {
        ManagerReader reader = new ManagerReader();
        java.util.List<String> events = new java.util.ArrayList<>();
        Runnable inspect = () -> events.add("sticker");
        Runnable feedback = () -> events.add("smart");
        reader.routeTag(new String[]{"android.nfc.tech.NfcA"}, 0, feedback, inspect);
        for (String radio : new String[]{"NfcA", "NfcB"}) {
            String[] techs = {"android.nfc.tech." + radio, "android.nfc.tech.IsoDep"};
            reader.routeTag(techs, 100, feedback, inspect);
            reader.routeTag(techs, 200, feedback, inspect);
        }
        assertEquals(java.util.Arrays.asList("sticker", "smart"), events);
    }

    @Test public void ignoreUnsupportedCard() {
        assertEquals(false, ManagerReader.accepts(true, false, null, null));
        assertEquals(false, ManagerReader.accepts(true, true, "https", "tap"));
        assertEquals(true, ManagerReader.accepts(true, true, null, null));
        assertEquals(true, ManagerReader.accepts(false, false, "dayside", "tap"));
    }

    @Test public void leaveRestoresNormalScan() {
        ManagerReader reader = new ManagerReader();
        java.util.List<String> reads = new java.util.ArrayList<>();
        reader.enter(reads::add);
        java.util.List<String> taps = new java.util.ArrayList<>();
        java.util.function.Consumer<String> scan = uid -> TapActivity.route(
                () -> ManagerReader.intercept(uid, null), () -> taps.add(uid));
        scan.accept("04aa");
        assertEquals(java.util.Collections.singletonList("04aa"), reads);
        assertEquals(0, taps.size());
        reader.stop();
        scan.accept("04bb");
        assertEquals(0, taps.size());
        reader.enter(reads::add);
        reader.stop();
        reader.leave();
        scan.accept("04bb");
        assertEquals(java.util.Collections.singletonList("04bb"), taps);
        assertEquals(java.util.Arrays.asList("04aa", "04bb"), reads);
    }

    @Test public void aLaterScanInvalidatesPendingPreviewAndUnlockEvenForSameUid() {
        TapActivity.Scan first = new TapActivity.Scan("04aa", null);
        TapActivity.Scan next = new TapActivity.Scan("04aa", null);
        assertEquals(false, first.current(next, "04aa"));
        assertEquals(false, next.current(next, "04bb"));
        assertEquals(true, next.current(next, "04aa"));
    }

    @Test public void confirmedRunOnly() throws Exception {
        AdminModel model = AdminModel.fromDetail(new org.json.JSONObject(
                "{uid:'aa',kind:'action',revision:'r',editable:true,mapping:{trigger:{action:'clear',target:'a'}}}"));
        int confirmedRunCount = 0;
        for (boolean confirmed : new boolean[]{false, true}) {
            org.json.JSONObject command = model.command("run", null, confirmed);
            if (command != null) {
                assertEquals(true, command.getBoolean("confirmed"));
                assertEquals("r", command.getString("revision"));
                assertEquals("aa", command.getString("uid"));
                confirmedRunCount++;
            }
        }
        assertEquals(1, confirmedRunCount);
    }

    @Test public void cancelLeavesRevisionUntouched() throws Exception {
        AdminModel model = AdminModel.fromDetail(new org.json.JSONObject(
                "{uid:'aa',kind:'unmapped',revision:'old',editable:true,canMap:true,mapping:null}"));
        org.json.JSONObject assignment = TagAssignmentEditor.build("person", new org.json.JSONObject("{personId:'p'}"));
        int writesAfterCancel = model.command("save", assignment, false) == null ? 0 : 1;
        assertEquals(0, writesAfterCancel);
        assertEquals("old", model.command("save", assignment, true).getString("revision"));
    }
}
