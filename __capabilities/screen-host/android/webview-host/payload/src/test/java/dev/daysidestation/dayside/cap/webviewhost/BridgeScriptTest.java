package dev.daysidestation.dayside.cap.webviewhost;

import static org.junit.Assert.*;

import org.junit.Test;

public class BridgeScriptTest {
    @Test public void earlyPianoSubscriptionSurvivesLateNavigationCallback() throws Exception {
        runShim("piano", "/piano-navigation.cjs");
    }

    @Test public void portalSubscriptionsCleanUpAndNeverReplayAnotherDocument() throws Exception {
        runShim("portal", "/portal-input.cjs");
    }

    private void runShim(String device, String resource) throws Exception {
        java.io.File fixture = new java.io.File(getClass().getResource(resource).toURI());
        Process node = new ProcessBuilder("node", fixture.getAbsolutePath()).redirectErrorStream(true).start();
        try (java.io.OutputStream stdin = node.getOutputStream()) {
            stdin.write(BridgeScript.shim("test-key", "fixture", device).getBytes(java.nio.charset.StandardCharsets.UTF_8));
        }
        assertTrue(node.waitFor(15, java.util.concurrent.TimeUnit.SECONDS));
        assertEquals(new String(node.getInputStream().readAllBytes(), java.nio.charset.StandardCharsets.UTF_8), 0, node.exitValue());
    }

    @Test public void theShimDefinesEveryContractMemberAndCarriesTheToken() {
        String js = BridgeScript.shim("tok-123", "p3-kiosk", "piano");
        for (String member : new String[] { "version:", "deviceId:", "capabilities:", "launch:", "screen:",
                "restartApp:", "reboot:", "setBackMode:", "volume:" }) {
            assertTrue("missing " + member, js.contains(member));
        }
        assertTrue("the key is spent on a token of this document's own, saying whether it is the top frame",
                js.contains("n.open(\"tok-123\",window.top===window?\"top\":\"frame\")"));
        assertTrue("asked for at the first call, then kept", js.contains("function t(){if(!T){"));
        assertTrue("every call presents the token, never the key", js.contains("n.call(t(),m,"));
        assertEquals("the key appears once: it is never passed with a call", 1, js.split("tok-123", -1).length - 1);
        assertTrue(js.contains("\"p3-kiosk\""));
        assertTrue(js.contains("\"piano\""));
        assertTrue(js.contains("window." + BridgeScript.NATIVE_NAME));
        assertTrue("installing twice must be harmless", js.contains("if(window.dayside)return;"));
    }

    @Test public void thePianoShimReachesTheDoctorAndNoLongerTheOldRepair() {
        String js = BridgeScript.shim("tok-123", "p3-kiosk", "piano");
        for (String member : new String[] { "doctor:", "checkDoctor:", "fixDoctor:", "maintenance:", "loopback:", "probe:", "speaker:" })
            assertTrue("missing " + member, js.contains(member));
        assertFalse(js.contains("startRepair"));
        assertFalse(js.contains("repairResult"));
    }

    @Test public void fixDoctorPassesTheRungAndTheConfirmationAndTheOtherToolsCallTheirOperations() {
        String js = BridgeScript.shim("tok-123", "p3-kiosk", "piano");
        assertTrue(js.contains("fixDoctor:function(from,confirm){return c('pianoDoctorFix',JSON.stringify({from:from||null,confirm:confirm===true}))==='true';}"));
        assertTrue(js.contains("tool('pianoLoopback')"));
        assertTrue(js.contains("c('pianoProbe')==='true'"));
        assertTrue(js.contains("tool('pianoSpeaker')"));
    }

    @Test public void theShimOffersThePageNothingBeyondTheContract() {
        String js = BridgeScript.shim("tok-123", "p3-kiosk", "piano");
        for (String absent : new String[] { "eval", "exec", "setting", "screenshot", "logcat", "html:", "unlock" }) {
            assertFalse("the page bridge must not offer " + absent, js.toLowerCase(java.util.Locale.ROOT).contains(absent));
        }
    }

    @Test public void valuesAreQuotedAsJavaScriptStrings() {
        String js = BridgeScript.shim("t", "v\"1", "d\\x");
        assertTrue(js.contains("\"v\\\"1\""));
        assertTrue(js.contains("\"d\\\\x\""));
    }

    @Test public void anEventIsACustomEventOnWindowWithTheDetail() {
        assertEquals("window.dispatchEvent(new CustomEvent(\"dayside:resume\",{detail:{\"awayMs\":5}}));",
                BridgeScript.event("resume", "{\"awayMs\":5}"));
    }

    @Test public void lineSeparatorsInADetailAreEscaped() {
        assertTrue(BridgeScript.event("key", "{\"code\":\"a b\"}").contains("a\\u2028b"));
    }

    @Test(expected = IllegalArgumentException.class)
    public void eventNamesAreLowerCaseLettersOnly() { BridgeScript.event("x');alert(1);//", "{}"); }

    // ── pinning media: only in a build that has media-service ─────────────────

    @Test public void withoutPinningTheShimHasNoPinMembers() {
        String js = BridgeScript.shim("tok-123", "p3-kiosk", "piano");
        assertFalse(js.contains("pinMedia"));
        assertFalse(js.contains("canPinMedia"));
        assertEquals(js, BridgeScript.shim("tok-123", "p3-kiosk", "piano", false));
    }

    @Test public void confirmOwnerIsOfferedOnlyWhereTheBuildCanAskTheOwner() {
        assertFalse(BridgeScript.shim("tok-123", "p1", "phone", true).contains("confirmOwner"));
        assertTrue(BridgeScript.shim("tok-123", "p1", "phone", true, true).contains(",confirmOwner:function(j){current();"));
    }

    @Test public void withPinningTheShimHasPinMediaAndCanPinMediaAndStillCarriesTheKeyOnce() {
        String js = BridgeScript.shim("tok-123", "p1-phone", "phone", true);
        assertTrue(js.contains("canPinMedia:function(){return c(\"canPinMedia\")===\"true\";}"));
        assertTrue(js.contains("pinMedia:function(j){"));
        assertTrue("the page gets an object with accepted, and a reason when it was refused",
                js.contains("{accepted:false,reason:\"refused\"}"));
        assertEquals(1, js.split("tok-123", -1).length - 1);
    }
}
