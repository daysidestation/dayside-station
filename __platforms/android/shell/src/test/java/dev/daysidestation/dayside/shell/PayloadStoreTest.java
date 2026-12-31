package dev.daysidestation.dayside.shell;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotEquals;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;
import static org.junit.Assert.fail;

import java.io.File;
import java.nio.file.Files;

import org.junit.Before;
import org.junit.Rule;
import org.junit.Test;
import org.junit.rules.TemporaryFolder;

/**
 * A bug in the shell's payload state cannot be fixed by pushing a payload, so every
 * rule in PayloadStore has a test.
 */
public class PayloadStoreTest {

    @Rule public TemporaryFolder tmp = new TemporaryFolder();
    private PayloadStore store;
    private LoaderHarness harness;

    private File jar(String name) throws Exception {
        return harness.jar(name, name.startsWith("p0-baked") ? harness.baked : "payload:" + name);
    }

    @Before public void setUp() throws Exception {
        harness = new LoaderHarness(tmp.newFolder("payloads"));
        store = harness.existingStore();
    }

    @Test public void freshStoreHasNoPointers() {
        assertNull(store.current());
        assertNull(store.previous());
        assertTrue(store.available().isEmpty());
    }

    @Test public void activateSetsCurrentAndDemotesOldToPrevious() throws Exception {
        jar("p1.jar"); jar("p2.jar");
        store.activate("p1.jar");
        assertEquals("p1.jar", store.current());
        assertNull(store.previous());
        store.activate("p2.jar");
        assertEquals("p2.jar", store.current());
        assertEquals("p1.jar", store.previous());
    }

    @Test public void activateRefusesAMissingJar() throws Exception {
        try { store.activate("ghost.jar"); fail("expected IOException"); }
        catch (java.io.IOException expected) { }
        assertNull(store.current());
    }

    @Test public void reactivatingCurrentDoesNotClobberPrevious() throws Exception {
        jar("p1.jar"); jar("p2.jar");
        store.activate("p1.jar"); store.activate("p2.jar");
        store.activate("p2.jar"); // idempotent re-activate
        assertEquals("p1.jar", store.previous()); // NOT "p2.jar"
    }

    @Test public void rollbackSwapsCurrentAndPrevious() throws Exception {
        jar("p1.jar"); jar("p2.jar");
        store.activate("p1.jar"); store.activate("p2.jar");
        assertEquals("p1.jar", store.rollback());
        assertEquals("p1.jar", store.current());
        assertEquals("p2.jar", store.previous()); // the broken one is one step away, deliberately
    }

    @Test public void rollbackWithNothingToFallBackToReturnsNull() throws Exception {
        jar("p1.jar");
        store.activate("p1.jar");
        assertNull(store.rollback());
        assertEquals("p1.jar", store.current()); // untouched
    }

    @Test public void crashCounterTripsAtLimitInsideWindow() throws Exception {
        jar("p1.jar"); jar("p2.jar");
        store.activate("p1.jar"); store.activate("p2.jar");
        long t = 1_000_000L;
        store.recordBoot("p2.jar", t);
        store.recordBoot("p2.jar", t + 60_000);
        assertFalse("two boots is fine", store.shouldRollBack(t + 60_000));
        store.recordBoot("p2.jar", t + 120_000);
        assertTrue("third boot in 10 min = crash loop", store.shouldRollBack(t + 120_000));
    }

    @Test public void crashCounterIgnoresBootsOutsideTheWindow() throws Exception {
        jar("p1.jar"); jar("p2.jar");
        store.activate("p1.jar"); store.activate("p2.jar");
        long t = 1_000_000L;
        store.recordBoot("p2.jar", t);
        store.recordBoot("p2.jar", t + 1_000);
        // A third boot well after the window: the two old ones have aged out.
        long later = t + PayloadStore.CRASH_WINDOW_MS + 5_000;
        store.recordBoot("p2.jar", later);
        assertEquals(1, store.recentBoots("p2.jar", later));
        assertFalse(store.shouldRollBack(later));
    }

    @Test public void crashLoopWithoutPreviousAlsoRequiresRecovery() throws Exception {
        jar("p1.jar");
        store.activate("p1.jar");
        for (int i = 0; i < 5; i++) store.recordBoot("p1.jar", 1_000_000L + i);
        assertTrue(store.shouldRollBack(1_000_010L));
    }

    @Test public void cleanStopResetsTheCrashCounter() throws Exception {
        jar("p1.jar"); jar("p2.jar");
        store.activate("p1.jar"); store.activate("p2.jar");
        for (int i = 0; i < 3; i++) store.recordBoot("p2.jar", 1_000_000L + i);
        assertTrue(store.shouldRollBack(1_000_003L));
        store.markCleanStop("p2.jar");
        assertFalse("an orderly stop is not a crash", store.shouldRollBack(1_000_003L));
    }

    @Test public void commitAcceptsMatchingShaAndRefusesMismatch() throws Exception {
        File part = new File(store.dir(), "dl.part");
        Files.write(part.toPath(), "hello".getBytes());
        String good = PayloadStore.sha256(part);
        harness.jar("dl.part.proof", harness.proof("hello"));
        store.commit(part, "p9.jar", good);
        assertTrue(new File(store.dir(), "p9.jar").isFile());
        assertFalse(part.exists());

        File bad = new File(store.dir(), "dl2.part");
        Files.write(bad.toPath(), "hello".getBytes());
        try { store.commit(bad, "p10.jar", "deadbeef"); fail("expected sha mismatch"); }
        catch (java.io.IOException expected) { }
        assertFalse("a rejected drop leaves no file behind", new File(store.dir(), "p10.jar").exists());
        assertFalse(bad.exists());
    }

    @Test public void commitRefusesAMissingSha() throws Exception {
        File part = new File(store.dir(), "dl.part");
        Files.write(part.toPath(), "x".getBytes());
        try { store.commit(part, "p.jar", null); fail("unverified drops must be refused"); }
        catch (java.io.IOException expected) { }
    }

    @Test public void availableListsOnlyJarsSorted() throws Exception {
        jar("b.jar"); jar("a.jar");
        Files.write(new File(store.dir(), "current").toPath(), "a.jar".getBytes());
        assertEquals(java.util.Arrays.asList("a.jar", "b.jar"), store.available());
    }

    @Test public void availableLeavesOutCrashCountersAndPointers() throws Exception {
        jar("p0-baked-v1.jar"); jar("p-0123456789ab.jar");
        store.activate("p0-baked-v1.jar");
        store.activate("p-0123456789ab.jar");
        store.recordBoot("p0-baked-v1.jar", 1_000_000L);
        store.recordBoot("p-0123456789ab.jar", 1_000_000L);
        store.recordShellStamp("1");
        assertTrue(new File(store.dir(), "boots.p0-baked-v1.jar").isFile());
        assertEquals(java.util.Arrays.asList("p-0123456789ab.jar", "p0-baked-v1.jar"), store.available());
    }

    @Test public void theShellStampIsRememberedAcrossInstances() throws Exception {
        assertNull(store.shellStamp());
        store.recordShellStamp("7");
        assertEquals("7", harness.existingStore().shellStamp());
    }

    @Test public void aPushedPayloadIsNamedAfterItsHash() {
        assertEquals("p-0123456789ab.jar",
                PayloadStore.pushedName("0123456789ABCDEF0123456789abcdef0123456789abcdef0123456789abcdef"));
    }

    @Test public void commitNeverWritesABakedOrBookkeepingName() throws Exception {
        for (String name : new String[] { "p0-baked.jar", "p0-baked-v2.jar", "boots.p1.jar", "current" }) {
            File part = new File(store.dir(), "dl.part");
            Files.write(part.toPath(), "hello".getBytes());
            try { store.commit(part, name, PayloadStore.sha256(part)); fail("expected a refusal for " + name); }
            catch (java.io.IOException expected) { }
            assertFalse(name, new File(store.dir(), name).exists());
        }
    }

    private static final String URL = "http://192.0.2.1/update.jar";

    private PayloadLoader boot() throws Exception {
        PayloadLoader loader = harness.loader("1");
        loader.boot().get(5, java.util.concurrent.TimeUnit.SECONDS);
        return loader;
    }

    private void push(PayloadLoader loader, String version) throws Exception {
        loader.requestSwap(URL, harness.offer(URL, "good:" + version));
        loader.awaitIdle(5000);
    }

    @Test public void signedSubsetSurvivesRestartAndRollback() throws Exception {
        PayloadLoader loader = boot();
        assertNull(store.previous());
        harness.modules = "base";
        push(loader, "subset");
        assertEquals("subset", loader.active().version());
        loader.shutdown();
        harness.modules = "base,screen";
        loader = boot();
        assertEquals("subset", loader.active().version());
        push(loader, "full");
        assertEquals("full", loader.active().version());
        loader.requestRollback();
        loader.awaitIdle(5000);
        assertEquals("subset", loader.active().version());
        loader.shutdown();
    }

    @Test public void rejectBeforeUnloadingEvenWithCorrectTransportDigest() throws Exception {
        PayloadLoader loader = boot();
        String sha = harness.offer(URL, "good:new");
        String proof = harness.proof("good:new");
        harness.modules = "base,screen,removed";
        String broader = harness.proof("good:new");
        harness.modules = "base,screen,screen";
        String duplicate = harness.proof("good:new");
        harness.modules = "base";
        harness.declarations = "permission:Camera," + LoaderHarness.APPLICATION;
        String extra = harness.proof("good:new");
        harness.declarations = "activity:Screen";
        String missingPolicy = harness.proof("good:new");
        harness.declarations += "," + LoaderHarness.APPLICATION;
        harness.api = "b".repeat(64);
        String wrongApi = harness.proof("good:new");
        for (String invalid : new String[] { null, "", broader, duplicate, extra, missingPolicy, wrongApi,
                proof.replace("screen", "other"), proof + "\nextra" }) {
            harness.remote.put(URL + ".proof", invalid);
            loader.requestSwap(URL, sha);
            loader.awaitIdle(5000);
            assertEquals("baked", loader.active().version());
            assertNull(store.previous());
            assertFalse(new File(store.dir(), PayloadStore.pushedName(sha)).exists());
        }
        assertEquals(1, harness.opened.size());
        assertEquals(0, harness.opened.get(0).stops.get());
        loader.shutdown();
    }

    @Test public void rejectsOtherSignerAndMismatchedBytes() throws Exception {
        byte[] proof = harness.proof("good:new").getBytes(java.nio.charset.StandardCharsets.US_ASCII);
        try {
            PayloadStore.PayloadDescriptor.verify(proof, LoaderHarness.signer().getPublic());
            fail("accepted another signer");
        } catch (java.io.IOException expected) { }
        PayloadLoader loader = boot();
        String sha = harness.offer(URL, "good:substituted");
        harness.remote.put(URL + ".proof", harness.proof("good:new"));
        loader.requestSwap(URL, sha);
        loader.awaitIdle(5000);
        assertEquals("baked", loader.active().version());
        assertEquals(1, harness.opened.size());
        loader.shutdown();
    }

    @Test public void restartRechecksCurrentAndReextractsCorruptBakedBytes() throws Exception {
        PayloadLoader loader = boot();
        push(loader, "update");
        harness.jar(loader.bakedName(), "good:corrupt");
        Files.delete(new File(store.dir(), store.current() + ".proof").toPath());
        loader.requestRestart();
        loader.awaitIdle(5000);
        assertEquals("baked", loader.active().version());
        assertEquals(3, harness.opened.size());
        assertNull(store.previous());
        loader.shutdown();
    }

    @Test public void manualRollbackRejectsBroaderPrevious() throws Exception {
        PayloadLoader loader = boot();
        push(loader, "one");
        push(loader, "two");
        String prev = store.previous();
        harness.modules += ",removed";
        harness.jar(prev, "good:removed");
        loader.requestRollback();
        loader.awaitIdle(5000);
        assertEquals("baked", loader.active().version());
        assertNull(store.previous());
        assertEquals(4, harness.opened.size());
        loader.shutdown();
    }

    @Test public void crashLoopCannotBounceToAnIncompatiblePayload() throws Exception {
        PayloadLoader first = boot();
        push(first, "crasher");
        first.shutdown();
        for (int i = 0; i < PayloadStore.CRASH_LIMIT; i++) store.recordBoot(store.current(), System.currentTimeMillis());
        harness.modules += ",removed";
        harness.jar("p-removed.jar", "good:removed");
        harness.jar("previous", "p-removed.jar");
        harness.modules = "base,screen";
        PayloadLoader next = boot();
        assertEquals("baked", next.active().version());
        assertNull(harness.last("p-removed.jar"));
        assertNull(store.previous());
        next.shutdown();
    }

    @Test public void anotherDevicesFolderNeedsACleanInstallEvenWithSameVersion() throws Exception {
        PayloadLoader first = boot();
        first.shutdown();
        harness.device = "tester";
        PayloadLoader blocked = boot();
        assertNull(blocked.active());
        assertTrue(blocked.status().getString("lastError").contains("clean install"));
        assertTrue(blocked.requestRestart().startsWith("refused"));
        assertTrue(blocked.requestSwap(URL, harness.offer(URL, "good:blocked")).startsWith("refused"));
        harness = new LoaderHarness(tmp.newFolder());
        harness.device = "tester";
        PayloadLoader clean = boot();
        assertEquals("baked", clean.active().version());
        assertNull(clean.store().previous());
        clean.shutdown();
    }

    @Test public void addingOrRemovingACapabilityKeepsStateAndStartsTheNewBakedPayload() throws Exception {
        PayloadLoader loader = boot();
        push(loader, "pushed");
        String pushed = store.current();
        loader.shutdown();
        File state = new File(store.dir(), "state");
        assertTrue(state.isDirectory() || state.mkdirs());
        File kept = new File(state, "settings.json");
        Files.write(kept.toPath(), "kept".getBytes(java.nio.charset.StandardCharsets.UTF_8));

        for (String modules : new String[] {"base,recorder,screen", "base,screen"}) {
            harness.modules = modules;
            harness.baked = "good:" + modules.length();
            // The same version code twice: the change of capabilities alone is enough.
            PayloadLoader updated = boot();
            assertEquals("" + modules.length(), updated.active().version());
            assertNotEquals(pushed, updated.store().current());
            assertNull(updated.store().previous());
            assertEquals("kept", new String(Files.readAllBytes(kept.toPath()), java.nio.charset.StandardCharsets.UTF_8));
            // Updates over the network work again, and stay on the next start.
            push(updated, "after");
            assertEquals("after", updated.active().version());
            updated.shutdown();
            PayloadLoader restarted = boot();
            assertEquals("after", restarted.active().version());
            restarted.shutdown();
        }
    }

    @Test public void aStoreOlderThanSelectionsKeepsItsStateAndStartsTheBakedPayload() throws Exception {
        PayloadLoader first = boot();
        push(first, "old");
        String unproven = store.current();
        first.shutdown();
        File state = new File(store.dir(), "state");
        assertTrue(state.isDirectory() || state.mkdirs());
        File kept = new File(state, "positions.json");
        Files.write(kept.toPath(), "kept".getBytes(java.nio.charset.StandardCharsets.UTF_8));
        Files.delete(new File(store.dir(), "selection").toPath());

        PayloadLoader updated = boot();
        assertEquals("baked", updated.active().version());
        assertNotEquals(unproven, store.current());
        assertNull(store.previous());
        assertEquals("kept", new String(Files.readAllBytes(kept.toPath()), java.nio.charset.StandardCharsets.UTF_8));
        updated.shutdown();
    }

    @Test public void staleReadOnlyPartAndTamperedBakedFileCannotBlockRestart() throws Exception {
        PayloadLoader loader = boot();
        harness.jar(loader.bakedName(), "good:tampered");
        assertTrue(harness.jar(loader.bakedName() + ".part", "partial").setReadOnly());
        loader.requestRestart();
        loader.awaitIdle(5000);
        assertEquals("baked", loader.active().version());
        assertNull(store.previous());
        loader.shutdown();
    }

    @Test public void missingBakedAssetCannotBeReplacedWithAFirstPush() throws Exception {
        harness.baked = null;
        PayloadLoader loader = boot();
        push(loader, "substitute");
        assertNull(loader.active());
        assertTrue(harness.opened.isEmpty());
        loader.shutdown();
    }

    @Test public void applicationPolicy() throws Exception {
        String certificate = System.getenv("TEST_SHELL_CERTIFICATE");
        PayloadStore.ShellSelection shell;
        PayloadStore.PayloadDescriptor candidate;
        if (certificate == null) {
            shell = harness.selection();
            harness.declarations = "activity:Screen,application:" + "b".repeat(64);
            candidate = harness.selection().baked;
        } else {
            // The native recovery probe supplies two actual Gradle proofs and the
            // public certificate returned by apksigner for the synthetic shell.
            java.security.PublicKey key = java.security.cert.CertificateFactory.getInstance("X.509")
                    .generateCertificate(new java.io.ByteArrayInputStream(certificate.getBytes())).getPublicKey();
            shell = new PayloadStore.ShellSelection(key, System.getenv("TEST_SHELL_PROOF").getBytes());
            candidate = PayloadStore.PayloadDescriptor.verify(System.getenv("TEST_PAYLOAD_PROOF").getBytes(), key);
        }
        assertEquals(shell.baked.identity, candidate.identity);
        assertEquals(shell.baked.api, candidate.api);
        assertEquals(shell.baked.modules, candidate.modules);
        java.util.Set<String> installed = new java.util.HashSet<>(shell.baked.declarations);
        java.util.Set<String> requested = new java.util.HashSet<>(candidate.declarations);
        installed.removeIf(d -> d.startsWith("application:"));
        requested.removeIf(d -> d.startsWith("application:"));
        boolean compatible = PayloadStore.compatible(candidate, shell);
        System.out.println("RECOVERY_RESULT=" + new org.json.JSONObject()
                .put("generated", certificate != null).put("compatible", compatible).put("otherDeclarationsEqual", installed.equals(requested)));
        assertEquals(installed, requested);
        assertFalse(compatible);
    }

    @Test public void interruptedRotation() throws Exception {
        LoaderHarness h = new LoaderHarness(store.dir());
        PayloadLoader first = h.loader("1");
        first.boot().get();
        first.shutdown();

        // Death just after demotion: both pointers still name the old, removed contribution.
        h.modules += ",removed";
        h.jar("p-removed.jar", "good:removed");
        h.modules = "base,screen";
        h.jar("current", "p-removed.jar");
        h.jar("previous", "p-removed.jar");
        h.jar("current.tmp", "p-interrupted.jar");
        PayloadLoader next = h.loader("1");
        next.boot().get();
        boolean opened = h.last("p-removed.jar") != null;
        System.out.println("RECOVERY_RESULT=" + new org.json.JSONObject()
                .put("active", next.active().version()).put("removedModuleLoaded", opened));
        next.shutdown();
    }

    @Test public void powerCutsAreNotCrashesEvenWhenTheClockStartsOverEachTime() throws Exception {
        jar("p1.jar"); store.activate("p1.jar");
        for (int i = 0; i < 5; i++) {
            store.deviceStarted("run-" + i);
            store.recordBoot("p1.jar", 1_000_000L);
            assertEquals(1, store.recentBoots("p1.jar", 1_000_000L));
        }
        // Without a restart of the device they do count, and a device that cannot name its run clears nothing.
        store.deviceStarted("run-4"); store.recordBoot("p1.jar", 1_000_001L);
        store.deviceStarted(null); store.recordBoot("p1.jar", 1_000_002L);
        assertTrue(store.shouldRollBack(1_000_002L));
    }
}
