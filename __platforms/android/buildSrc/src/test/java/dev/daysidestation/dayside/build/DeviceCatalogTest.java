package dev.daysidestation.dayside.build;

import static org.junit.Assert.*;

import org.junit.Rule;
import org.junit.Test;
import org.junit.rules.TemporaryFolder;

import java.io.File;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;

public class DeviceCatalogTest {
    @Rule public TemporaryFolder tmp = new TemporaryFolder();

    private static final String PORTAL =
        "id: portal\n" +
        "package: dev.daysidestation.dayside.portal\n" +
        "android: { minSdk: 26, targetSdk: 28 }\n" +
        "control: { port: 8780, lifelinePort: 8781 }\n" +
        "shell: { versionCode: 1, versionName: \"0.1\" }\n" +
        "capabilities: [debug-tools]\n" +
        "defaults:\n  debug.execEnabled: false\n";

    private File root() throws Exception {
        File root = tmp.newFolder("da");
        write(new File(root, "capabilities/debug-tools/capability.yml"),
              "entry: dev.daysidestation.dayside.cap.debugtools.DebugToolsCapability\n");
        write(new File(root, "capabilities/debug-tools/payload/build.gradle"), "");
        return root;
    }

    private static void write(File f, String text) throws Exception {
        f.getParentFile().mkdirs();
        Files.write(f.toPath(), text.getBytes(StandardCharsets.UTF_8));
    }

    private static String message(Runnable r) {
        try { r.run(); } catch (CatalogException e) { return e.getMessage(); }
        fail("expected CatalogException");
        return null;
    }

    @Test public void loadsADeviceAndItsCapabilities() throws Exception {
        File root = root();
        write(new File(root, "devices/portal.yml"), PORTAL);
        DeviceCatalog c = Catalogs.load(root);
        DeviceSpec d = c.device("portal");
        assertEquals("dev.daysidestation.dayside.portal", d.packageName);
        assertEquals(26, d.minSdk);
        assertEquals(28, d.targetSdk);
        assertEquals(8780, d.controlPort);
        assertEquals(8781, d.lifelinePort);
        assertEquals(1, d.shellVersionCode);
        assertEquals(java.util.Arrays.asList("debug-tools"), d.capabilities);
        assertEquals(Boolean.FALSE, d.defaults.get("debug.execEnabled"));
        assertTrue(c.capability("debug-tools").hasPayload);
        assertFalse(c.capability("debug-tools").hasShell);
        assertEquals(1, c.devices().size());
    }

    @Test public void emptyTreeLoadsAsEmptyCatalog() throws Exception {
        assertTrue(Catalogs.load(tmp.newFolder("empty")).devices().isEmpty());
    }

    @Test public void filesStartingWithUnderscoreAreNotDevices() throws Exception {
        File root = root();
        write(new File(root, "devices/_example.yml"), PORTAL);
        assertTrue(Catalogs.load(root).devices().isEmpty());
    }

    /** The template as its header says to use it: copied under its id, with the repo's own capabilities. */
    @Test public void theTemplateLoadsWhenCopied() throws Exception {
        File android = new File(System.getProperty("user.dir")).getCanonicalFile();
        while (android != null && !new File(android, "devices/_example.yml").isFile()) android = android.getParentFile();
        assertNotNull("run from inside __platforms/android", android);
        File repo = android.getParentFile().getParentFile();
        java.util.Map<String, File> capabilities = new java.util.TreeMap<>();
        for (String owners : new String[] { "__capabilities", "__app_modules" }) {
            try (java.util.stream.Stream<java.nio.file.Path> files = Files.find(new File(repo, owners).toPath(), 6,
                    (p, a) -> p.endsWith("capability.yml") && "android".equals(p.getParent().getParent().getFileName().toString()))) {
                files.forEach(p -> capabilities.put(p.getParent().getFileName().toString(), p.getParent().toFile()));
            }
        }
        File devices = tmp.newFolder("household");
        Files.copy(new File(android, "devices/_example.yml").toPath(), new File(devices, "example.yml").toPath());
        assertTrue(DeviceCatalog.load(capabilities, devices).device("example").capabilities.contains("webview-host"));
    }

    private File rootWithKiosk() throws Exception {
        File root = root();
        write(new File(root, "capabilities/webview-host/capability.yml"),
              "entry: dev.daysidestation.dayside.cap.webviewhost.WebViewHostCapability\n");
        write(new File(root, "capabilities/webview-host/payload/build.gradle"), "");
        return root;
    }

    @Test public void theKeysBlockBecomesTheKioskKeySettings() throws Exception {
        File root = rootWithKiosk();
        write(new File(root, "devices/portal.yml"), PORTAL.replace("[debug-tools]", "[debug-tools, webview-host]")
                + "keys:\n  Back: history-stay\n  Home: reload\n  MediaRewind: start\n");
        DeviceSpec d = Catalogs.load(root).device("portal");
        assertEquals("history-stay", d.defaults.get("webview.backButton"));
        assertEquals("reload", d.defaults.get("webview.homeButton"));
        assertEquals("MediaRewind=start", d.defaults.get("webview.keyActions"));
        assertEquals("", d.defaults.get("webview.interceptKeys"));
        assertEquals(false, d.defaults.get("debug.execEnabled"));
    }

    @Test public void aButtonIsSaidInOnePlaceOnly() throws Exception {
        File root = rootWithKiosk();
        write(new File(root, "devices/portal.yml"), PORTAL.replace("[debug-tools]", "[debug-tools, webview-host]")
                + "  webview.keyActions: \"MediaRewind=start\"\nkeys:\n  Back: reload\n");
        assertTrue(message(() -> Catalogs.load(root)).contains("'webview.keyActions' is set by keys:"));
    }

    @Test public void theKeysBlockNeedsTheKiosk() throws Exception {
        File root = rootWithKiosk();
        write(new File(root, "devices/portal.yml"), PORTAL + "keys:\n  Back: reload\n");
        assertTrue(message(() -> Catalogs.load(root)).contains("keys needs the 'webview-host' capability"));
    }

    @Test public void rejectsAnUnknownCapability() throws Exception {
        File root = root();
        write(new File(root, "devices/portal.yml"), PORTAL.replace("[debug-tools]", "[debug-tools, synth]"));
        assertTrue(message(() -> Catalogs.load(root)).contains("unknown capability 'synth'"));
    }

    @Test public void rejectsAnIdThatDoesNotMatchTheFileName() throws Exception {
        File root = root();
        write(new File(root, "devices/shield.yml"), PORTAL);
        assertTrue(message(() -> Catalogs.load(root)).contains("id 'portal' must match file name 'shield'"));
    }

    @Test public void rejectsMinSdkAboveTargetSdk() throws Exception {
        File root = root();
        write(new File(root, "devices/portal.yml"), PORTAL.replace("minSdk: 26", "minSdk: 30"));
        assertTrue(message(() -> Catalogs.load(root)).contains("minSdk 30 is above targetSdk 28"));
    }

    @Test public void rejectsEqualControlAndLifelinePorts() throws Exception {
        File root = root();
        write(new File(root, "devices/portal.yml"), PORTAL.replace("lifelinePort: 8781", "lifelinePort: 8780"));
        assertTrue(message(() -> Catalogs.load(root)).contains("control.port and control.lifelinePort must differ"));
    }

    @Test public void rejectsAMissingRequiredKey() throws Exception {
        File root = root();
        write(new File(root, "devices/portal.yml"), PORTAL.replace("package: dev.daysidestation.dayside.portal\n", ""));
        assertTrue(message(() -> Catalogs.load(root)).contains("portal.yml: missing 'package'"));
    }

    @Test public void rejectsACapabilityWithAPayloadButNoEntry() throws Exception {
        File root = root();
        write(new File(root, "capabilities/debug-tools/capability.yml"), "notes: none\n");
        assertTrue(message(() -> Catalogs.load(root)).contains("capability 'debug-tools' has a payload but no 'entry'"));
    }

    @Test public void rejectsANonStringEntryEvenWithoutAPayload() throws Exception {
        File root = root();
        write(new File(root, "capabilities/overlay/capability.yml"), "entry: 5\n");
        assertTrue(message(() -> Catalogs.load(root)).contains("capability 'overlay': 'entry' must be a string"));
    }

    @Test public void rejectsANonScalarDefault() throws Exception {
        File root = root();
        write(new File(root, "devices/portal.yml"), PORTAL.replace("debug.execEnabled: false", "debug.execEnabled: [1]"));
        assertTrue(message(() -> Catalogs.load(root)).contains("defaults 'debug.execEnabled' must be a string, boolean or integer"));
    }

    @Test public void rejectsAVersionNameThatCouldBreakOutOfGeneratedJava() throws Exception {
        File root = root();
        write(new File(root, "devices/portal.yml"), PORTAL.replace("versionName: \"0.1\"", "versionName: '0.1\"; int x = 1; //'"));
        assertTrue(message(() -> Catalogs.load(root)).contains("shell.versionName"));
        write(new File(root, "devices/portal.yml"), PORTAL.replace("versionName: \"0.1\"", "versionName: \"0.1 beta\""));
        assertTrue(message(() -> Catalogs.load(root)).contains("must match [A-Za-z0-9._-]+"));
        write(new File(root, "devices/portal.yml"), PORTAL.replace("versionName: \"0.1\"", "versionName: \"0.1-foundation_2\""));
        assertEquals("0.1-foundation_2", Catalogs.load(root).device("portal").shellVersionName);
    }

    @Test public void rejectsAnIdThatIsAnAndroidSourceSetName() throws Exception {
        for (String reserved : new String[] { "debug", "release", "main", "test" }) {
            File root = tmp.newFolder("reserved-" + reserved);
            write(new File(root, "capabilities/debug-tools/capability.yml"),
                  "entry: dev.daysidestation.dayside.cap.debugtools.DebugToolsCapability\n");
            write(new File(root, "capabilities/debug-tools/payload/build.gradle"), "");
            write(new File(root, "devices/" + reserved + ".yml"), PORTAL.replace("id: portal", "id: " + reserved));
            assertTrue(reserved, message(() -> Catalogs.load(root)).contains("id '" + reserved + "' is reserved"));
        }
        assertTrue(DeviceCatalog.RESERVED_IDS.contains("androidTest"));
    }

    @Test public void rejectsTwoDevicesWithTheSamePackage() throws Exception {
        File root = root();
        write(new File(root, "devices/portal.yml"), PORTAL);
        write(new File(root, "devices/shield.yml"), PORTAL.replace("id: portal", "id: shield"));
        String m = message(() -> Catalogs.load(root));
        assertTrue(m, m.contains("package 'dev.daysidestation.dayside.portal' is used by both"));
        assertTrue(m, m.contains("portal") && m.contains("shield"));
    }

    @Test public void aDeviceFileCannotInstantiateArbitraryJavaTypes() throws Exception {
        File root = root();
        write(new File(root, "devices/portal.yml"), PORTAL + "extra: !!java.io.File /nonexistent\n");
        assertTrue(message(() -> Catalogs.load(root)).contains("portal.yml: not valid YAML"));
    }

    @Test public void rejectsACapabilityWhoseRequirementIsNotListed() throws Exception {
        File root = root();
        write(new File(root, "capabilities/volume-keys/capability.yml"),
              "entry: a.b.VolumeKeys\nrequires: [accessibility]\n");
        write(new File(root, "capabilities/volume-keys/payload/build.gradle"), "");
        write(new File(root, "capabilities/accessibility/capability.yml"), "permissions: []\n");
        write(new File(root, "devices/portal.yml"), PORTAL.replace("[debug-tools]", "[debug-tools, volume-keys]"));
        assertTrue(message(() -> Catalogs.load(root)).contains("capability 'volume-keys' requires 'accessibility'"));
    }

    @Test public void rejectsANativeCapabilityOnADeviceWithoutAbis() throws Exception {
        File root = root();
        write(new File(root, "capabilities/synth/capability.yml"), "entry: a.b.Synth\nnative: true\n");
        write(new File(root, "capabilities/synth/payload/build.gradle"), "");
        write(new File(root, "devices/portal.yml"), PORTAL.replace("[debug-tools]", "[debug-tools, synth]"));
        assertTrue(message(() -> Catalogs.load(root)).contains("capability 'synth' has native code; 'abis' must not be empty"));
    }

    @Test public void readsExtraPermissionsAndForegroundServiceTypes() throws Exception {
        File root = root();
        write(new File(root, "devices/portal.yml"), PORTAL
                + "permissions: [android.permission.VIBRATE]\nforegroundServiceTypes: [microphone, location]\n");
        DeviceSpec d = Catalogs.load(root).device("portal");
        assertEquals(java.util.Arrays.asList("android.permission.VIBRATE"), d.extraPermissions);
        assertEquals(java.util.Arrays.asList("microphone", "location"), d.foregroundServiceTypes);
    }

    // ── control.bind ──────────────────────────────────────────────────────────

    @Test public void aDeviceListensOnTheLanUnlessItsFileSaysLoopback() throws Exception {
        File root = root();
        write(new File(root, "devices/portal.yml"), PORTAL);
        assertEquals("lan", Catalogs.load(root).device("portal").controlBind);
        write(new File(root, "devices/portal.yml"),
                PORTAL.replace("lifelinePort: 8781 }", "lifelinePort: 8781, bind: loopback }"));
        assertEquals("loopback", Catalogs.load(root).device("portal").controlBind);
        // A device nobody operates remotely: no control server and no lifeline.
        write(new File(root, "devices/portal.yml"),
                PORTAL.replace("lifelinePort: 8781 }", "lifelinePort: 8781, bind: none }"));
        assertEquals("none", Catalogs.load(root).device("portal").controlBind);
    }

    @Test public void rejectsAControlBindThatIsNotLanOrLoopback() throws Exception {
        File root = root();
        for (String bad : new String[] { "bind: everywhere", "bind: 0.0.0.0", "bind: 7", "bind: \"\"" }) {
            write(new File(root, "devices/portal.yml"),
                    PORTAL.replace("lifelinePort: 8781 }", "lifelinePort: 8781, " + bad + " }"));
            assertTrue(bad, message(() -> Catalogs.load(root)).contains("control.bind must be 'lan', 'loopback' or 'none'"));
        }
    }

    // ── appLinks ──────────────────────────────────────────────────────────────

    private File rootWithNotifications() throws Exception {
        File root = root();
        write(new File(root, "capabilities/notifications/capability.yml"), "entry: x.Y\n");
        write(new File(root, "capabilities/notifications/payload/build.gradle"), "");
        return root;
    }

    @Test public void readsTheAppLinksHostAsWritten() throws Exception {
        File root = rootWithNotifications();
        write(new File(root, "devices/portal.yml"), PORTAL.replace("[debug-tools]", "[debug-tools, notifications]")
                + "appLinks: { host: \"{portal_link_host}\" }\n");
        assertEquals("{portal_link_host}", Catalogs.load(root).device("portal").appLinksHost);
        write(new File(root, "devices/portal.yml"), PORTAL);
        assertEquals("", Catalogs.load(root).device("portal").appLinksHost);
    }

    @Test public void appLinksNeedTheCapabilityThatReceivesThem() throws Exception {
        File root = rootWithNotifications();
        write(new File(root, "devices/portal.yml"), PORTAL + "appLinks: { host: \"{portal_link_host}\" }\n");
        assertTrue(message(() -> Catalogs.load(root)).contains("appLinks needs the 'notifications' capability"));
    }

    @Test public void rejectsAnAppLinksHostThatIsNotAString() throws Exception {
        File root = rootWithNotifications();
        for (String bad : new String[] { "appLinks: { host: 7 }\n", "appLinks: { }\n", "appLinks: { host: \"\" }\n", "appLinks: [x]\n" }) {
            write(new File(root, "devices/portal.yml"), PORTAL.replace("[debug-tools]", "[debug-tools, notifications]") + bad);
            String m = message(() -> Catalogs.load(root));
            assertTrue(bad + " -> " + m, m.contains("appLinks"));
        }
    }

    // ── gameCores ─────────────────────────────────────────────────────────────

    private File rootWithGames() throws Exception {
        File root = root();
        write(new File(root, "capabilities/one-tap-actions/capability.yml"), "entry: x.Y\n");
        write(new File(root, "capabilities/one-tap-actions/payload/build.gradle"), "");
        return root;
    }

    @Test public void readsTheGameCoresToPack() throws Exception {
        File root = rootWithGames();
        write(new File(root, "devices/portal.yml"), PORTAL.replace("[debug-tools]", "[debug-tools, one-tap-actions]")
                + "gameCores: { abis: [arm64-v8a], cores: [snes9x, genesis_plus_gx] }\n");
        DeviceSpec d = Catalogs.load(root).device("portal");
        assertEquals(java.util.Arrays.asList("snes9x", "genesis_plus_gx"), d.gameCores);
        assertEquals(java.util.Arrays.asList("arm64-v8a"), d.gameCoreAbis);
        write(new File(root, "devices/portal.yml"), PORTAL);
        assertTrue(Catalogs.load(root).device("portal").gameCores.isEmpty());
    }

    @Test public void rejectsGameCoresItCannotPack() throws Exception {
        File root = rootWithGames();
        String games = PORTAL.replace("[debug-tools]", "[debug-tools, one-tap-actions]");
        String[][] cases = {
            { games + "gameCores: { abis: [arm64-v8a] }\n", "needs both" },
            { games + "gameCores: { abis: [x86], cores: [snes9x] }\n", "abi 'x86'" },
            { games + "gameCores: { abis: [arm64-v8a], cores: [\"../evil\"] }\n", "must match" },
            { PORTAL + "gameCores: { abis: [arm64-v8a], cores: [snes9x] }\n", "needs the 'one-tap-actions' capability" },
        };
        for (String[] c : cases) {
            write(new File(root, "devices/portal.yml"), c[0]);
            String m = message(() -> Catalogs.load(root));
            assertTrue(c[0] + " -> " + m, m.contains(c[1]));
        }
    }

    @Test public void rejectsAnUnknownForegroundServiceType() throws Exception {
        File root = root();
        write(new File(root, "devices/portal.yml"), PORTAL + "foregroundServiceTypes: [telepathy]\n");
        assertTrue(message(() -> Catalogs.load(root)).contains("unknown foregroundServiceType 'telepathy'"));
    }

    @Test public void aCapabilityFileCannotInstantiateArbitraryJavaTypes() throws Exception {
        File root = root();
        write(new File(root, "capabilities/debug-tools/capability.yml"),
              "entry: dev.daysidestation.dayside.cap.debugtools.DebugToolsCapability\nextra: !!java.io.File /nonexistent\n");
        assertTrue(message(() -> Catalogs.load(root)).contains("capability 'debug-tools': not valid YAML"));
    }

    private File rootWithSynthAndGuard() throws Exception {
        File root = root();
        write(new File(root, "capabilities/synth/capability.yml"), "entry: a.b.Synth\n");
        write(new File(root, "capabilities/synth/payload/build.gradle"), "");
        write(new File(root, "capabilities/audio-guard/capability.yml"), "entry: a.b.AudioGuard\nstartsAfter: [synth]\n");
        write(new File(root, "capabilities/audio-guard/payload/build.gradle"), "");
        return root;
    }

    @Test public void rejectsADeviceThatListsACapabilityBeforeTheOneItStartsAfter() throws Exception {
        File root = rootWithSynthAndGuard();
        write(new File(root, "devices/portal.yml"),
              PORTAL.replace("capabilities: [debug-tools]", "capabilities: [debug-tools, audio-guard, synth]"));
        assertTrue(message(() -> Catalogs.load(root)).contains("capability 'synth' must be listed before 'audio-guard'"));
    }

    @Test public void acceptsTheRightOrderAndADeviceWithoutTheEarlierCapability() throws Exception {
        File root = rootWithSynthAndGuard();
        write(new File(root, "devices/portal.yml"),
              PORTAL.replace("capabilities: [debug-tools]", "capabilities: [synth, debug-tools, audio-guard]"));
        assertEquals(java.util.Arrays.asList("synth", "debug-tools", "audio-guard"), Catalogs.load(root).device("portal").capabilities);
        // startsAfter orders, it does not require: a device may guard its audio with no synth at all.
        write(new File(root, "devices/portal.yml"),
              PORTAL.replace("capabilities: [debug-tools]", "capabilities: [audio-guard, debug-tools]"));
        assertEquals(2, Catalogs.load(root).device("portal").capabilities.size());
    }

    @Test public void rejectsStartsAfterNamingAnUnknownCapability() throws Exception {
        File root = root();
        write(new File(root, "capabilities/audio-guard/capability.yml"), "entry: a.b.AudioGuard\nstartsAfter: [synthh]\n");
        write(new File(root, "capabilities/audio-guard/payload/build.gradle"), "");
        assertTrue(message(() -> Catalogs.load(root)).contains("startsAfter unknown capability 'synthh'"));
    }

    /** The real tree: the piano lists synth ahead of audio-guard, and the build would refuse the reverse. */
    @Test public void theRealAudioGuardDeclaresThatItStartsAfterTheSynth() throws Exception {
        File owners = new File("../../../__capabilities").getCanonicalFile();
        java.util.Map<String, File> dirs = new java.util.TreeMap<>();
        for (String name : new String[] { "audio-guard", "synth" }) dirs.put(name, new File(owners, name + "/android/" + name));
        File none = new File(root(), "devices");
        assertEquals(java.util.Collections.singletonList("synth"), DeviceCatalog.load(dirs, none).capability("audio-guard").startsAfter);
    }

    /** The app's name comes from the device file (D16); without one it is "Dayside". */
    @Test public void theLabelComesFromTheDeviceFile() throws Exception {
        File root = root();
        write(new File(root, "devices/portal.yml"), PORTAL);
        assertEquals("Dayside", Catalogs.load(root).device("portal").label);
        write(new File(root, "devices/portal.yml"), PORTAL + "label: Kitchen\n");
        assertEquals("Kitchen", Catalogs.load(root).device("portal").label);
        write(new File(root, "devices/portal.yml"), PORTAL + "label: \"\"\n");
        File bad = root;
        assertTrue(message(() -> Catalogs.load(bad)).contains("label"));
    }
}
