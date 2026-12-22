package dev.daysidestation.dayside.build;

import static org.junit.Assert.*;

import org.junit.Rule;
import org.junit.Test;
import org.junit.rules.TemporaryFolder;

import java.io.File;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.util.List;

public class SpecialPermissionsTest {
    @Rule public TemporaryFolder tmp = new TemporaryFolder();

    private static final String FULL_SCREEN =
        "  - id: full-screen\n" +
        "    permission: android.permission.USE_FULL_SCREEN_INTENT\n" +
        "    check: fullScreenIntent\n" +
        "    label: \"Full-screen alerts\"\n" +
        "    why: \"Show alarms over the lock screen.\"\n" +
        "    uses: \"Alarms show over the lock screen.\"\n" +
        "    sendsTo: \"Stays on this phone.\"\n";
    private static final String BATTERY =
        "  - id: battery\n" +
        "    check: batteryUnrestricted\n" +
        "    label: \"Unrestricted battery\"\n" +
        "    why: \"Keep the link in Doze.\"\n" +
        "    uses: \"Notifications arrive while the screen is off.\"\n" +
        "    sendsTo: \"Stays on this phone.\"\n" +
        "    switch: true\n";

    private static final String PHONE =
        "id: phone\n" +
        "package: dev.daysidestation.dayside.phone\n" +
        "android: { minSdk: 26, targetSdk: 33 }\n" +
        "control: { port: 8780, lifelinePort: 8781, bind: none }\n" +
        "shell: { versionCode: 1, versionName: \"0.1\" }\n" +
        "capabilities: [notifications, push]\n";

    private File root(String pushSpecial, String notificationsSpecial) throws Exception {
        File root = tmp.newFolder("da");
        write(new File(root, "capabilities/notifications/capability.yml"),
                "entry: dev.daysidestation.dayside.cap.notifications.NotificationsCapability\n"
                + (notificationsSpecial == null ? "" : "specialPermissions:\n" + notificationsSpecial));
        write(new File(root, "capabilities/notifications/payload/build.gradle"), "");
        write(new File(root, "capabilities/push/capability.yml"),
                "entry: dev.daysidestation.dayside.cap.push.PushCapability\n"
                + "permissions: [android.permission.VIBRATE]\n"
                + (pushSpecial == null ? "" : "specialPermissions:\n" + pushSpecial));
        write(new File(root, "capabilities/push/payload/build.gradle"), "");
        write(new File(root, "devices/phone.yml"), PHONE);
        return root;
    }

    private static void write(File f, String text) throws Exception {
        f.getParentFile().mkdirs();
        Files.write(f.toPath(), text.getBytes(StandardCharsets.UTF_8));
    }

    private static String message(ThrowingRunnable r) {
        try { r.run(); } catch (CatalogException e) { return e.getMessage(); } catch (Exception e) { throw new AssertionError(e); }
        fail("expected CatalogException");
        return null;
    }

    interface ThrowingRunnable { void run() throws Exception; }

    @Test public void aDeclaredPermissionJoinsTheCapabilitysSetAndTheDeviceListsItsChecksInOrder() throws Exception {
        DeviceCatalog c = Catalogs.load(root(FULL_SCREEN + BATTERY, null));
        assertEquals(java.util.Arrays.asList("android.permission.VIBRATE", "android.permission.USE_FULL_SCREEN_INTENT"),
                c.capability("push").permissions);
        List<SpecialPermissionSpec> s = c.specialPermissions(c.device("phone"));
        assertEquals(2, s.size());
        assertEquals("full-screen", s.get(0).id);
        assertEquals("fullScreenIntent", s.get(0).check);
        assertEquals("Full-screen alerts", s.get(0).label);
        assertEquals("push", s.get(0).capability);
        assertNull(s.get(1).permission);
        assertEquals("Alarms show over the lock screen.", s.get(0).uses);
        assertEquals("Stays on this phone.", s.get(0).sendsTo);
        assertFalse("switch defaults to false", s.get(0).switchable);
        assertTrue(s.get(1).switchable);
    }

    @Test public void theExpectedSetOfAPersonalBuildHoldsUseFullScreenIntent() throws Exception {
        DeviceCatalog c = Catalogs.load(root(FULL_SCREEN, null));
        DeviceSpec phone = c.device("phone");
        PersonalBuild.Expectation want = PersonalBuild.expectation(phone, c);
        assertTrue(want.permissions.contains("android.permission.USE_FULL_SCREEN_INTENT"));
        // A merged manifest without it fails the build.
        StringBuilder m = new StringBuilder("<manifest xmlns:android=\"http://schemas.android.com/apk/res/android\" package=\"dev.daysidestation.dayside.phone\">");
        for (String p : want.permissions) {
            if (!p.endsWith("USE_FULL_SCREEN_INTENT")) m.append("<uses-permission android:name=\"").append(p).append("\"/>");
        }
        m.append("<application android:usesCleartextTraffic=\"false\"><receiver android:name=\"dev.daysidestation.dayside.shell.BootReceiver\" android:exported=\"true\"/>")
                .append("<activity android:name=\"dev.daysidestation.dayside.shell.ProvisionActivity\" android:exported=\"true\" android:permission=\"android.permission.DUMP\"/>")
                .append("<activity android:name=\"dev.daysidestation.dayside.shell.MainActivity\" android:exported=\"true\"/></application></manifest>");
        List<String> failures = MergedManifestCheck.failures(m.toString(), phone, want, false);
        assertEquals(java.util.Collections.singletonList(
                "permission android.permission.USE_FULL_SCREEN_INTENT is on this device's list and not in the merged manifest"), failures);
    }

    @Test public void anUnknownCheckIsRefused() throws Exception {
        File root = root(FULL_SCREEN.replace("fullScreenIntent", "telepathy"), null);
        assertTrue(message(() -> Catalogs.load(root)).contains("unknown check 'telepathy'"));
    }

    @Test public void aDuplicateIdIsRefusedInOneCapabilityAndAcrossADevice() throws Exception {
        File same = root(FULL_SCREEN + FULL_SCREEN, null);
        assertTrue(message(() -> Catalogs.load(same)).contains("id 'full-screen' is listed twice"));
        tmp.delete();
        tmp.create();
        File across = root(FULL_SCREEN, FULL_SCREEN.replace("fullScreenIntent", "postNotifications"));
        String m = message(() -> Catalogs.load(across));
        assertTrue(m, m.contains("special permission 'full-screen' is declared by both 'notifications' and 'push'"));
    }

    @Test public void theShapeOfAnEntryIsChecked() throws Exception {
        String[][] cases = {
            { FULL_SCREEN.replace("id: full-screen", "id: Full_Screen"), "id must match" },
            { FULL_SCREEN.replace("    label: \"Full-screen alerts\"\n", ""), "label must be a non-empty string" },
            { FULL_SCREEN.replace("    why: \"Show alarms over the lock screen.\"\n", "    why: \"\"\n"), "why must be a non-empty string" },
            { FULL_SCREEN + "    extra: 1\n", "unknown key 'extra'" },
            { FULL_SCREEN.replace("    uses: \"Alarms show over the lock screen.\"\n", ""),
                    "capability 'push' specialPermissions 'full-screen' uses must be a non-empty string of at most 160" },
            { FULL_SCREEN.replace("    sendsTo: \"Stays on this phone.\"\n", ""),
                    "capability 'push' specialPermissions 'full-screen' sendsTo must be a non-empty string of at most 120" },
            { FULL_SCREEN.replace("Alarms show over the lock screen.", new String(new char[161]).replace('\0', 'a')), "uses must be" },
            { FULL_SCREEN.replace("Stays on this phone.", new String(new char[121]).replace('\0', 'a')), "sendsTo must be" },
            { FULL_SCREEN + "    switch: maybe\n", "'full-screen': switch must be true or false" },
            { FULL_SCREEN.replace("android.permission.USE_FULL_SCREEN_INTENT", "not a permission"), "permission must be a permission name" },
        };
        for (String[] c : cases) {
            tmp.delete();
            tmp.create();
            File root = root(c[0], null);
            String m = message(() -> Catalogs.load(root));
            assertTrue(m, m.contains(c[1]));
        }
    }

    @Test public void theDeviceConfigCarriesTheListAsJson() throws Exception {
        DeviceCatalog c = Catalogs.load(root(FULL_SCREEN, null));
        String src = DeviceConfigSource.render(c.device("phone"), c, "p1");
        assertTrue(src, src.contains("SPECIAL_PERMISSIONS = \"[{\\\"id\\\":\\\"full-screen\\\",\\\"check\\\":\\\"fullScreenIntent\\\","));
        assertTrue(src, src.contains("\\\"uses\\\":\\\"Alarms show over the lock screen.\\\","
                + "\\\"sendsTo\\\":\\\"Stays on this phone.\\\",\\\"switch\\\":false,"));
        assertTrue(src.contains("\\\"capability\\\":\\\"push\\\"}]\";"));
        String none = DeviceConfigSource.render(c.device("phone"), java.util.Collections.<String>emptyList(), "p1");
        assertTrue(none.contains("SPECIAL_PERMISSIONS = \"[]\";"));
    }

    /** requires: names the switches of the same capability the entry is checked under. */
    @Test public void anEntryMayRequireSwitchesOfItsCapabilityAndTheDeviceConfigCarriesThem() throws Exception {
        DeviceCatalog c = Catalogs.load(root(FULL_SCREEN + "    requires: [battery]\n" + BATTERY, null));
        List<SpecialPermissionSpec> s = c.specialPermissions(c.device("phone"));
        assertEquals(java.util.Arrays.asList("battery"), s.get(0).requires);
        assertEquals("requires defaults to none", java.util.Collections.emptyList(), s.get(1).requires);
        String src = DeviceConfigSource.render(c.device("phone"), c, "p1");
        assertTrue(src, src.contains("\\\"switch\\\":false,\\\"onUse\\\":false,\\\"requires\\\":[\\\"battery\\\"],"));
        assertTrue(src, src.contains("\\\"switch\\\":true,\\\"onUse\\\":false,\\\"requires\\\":[],"));
    }

    @Test public void requiresNamesOnlyAnotherSwitchableEntryOfTheSameCapability() throws Exception {
        String[][] cases = {
            { FULL_SCREEN + "    requires: battery\n" + BATTERY, "'full-screen': requires must be a list of ids" },
            { FULL_SCREEN + "    requires: [nowhere]\n" + BATTERY, "'full-screen': requires 'nowhere' is not a switchable entry of this capability" },
            { FULL_SCREEN + "    requires: [battery]\n" + BATTERY.replace("    switch: true\n", ""),
                    "'full-screen': requires 'battery' is not a switchable entry of this capability" },
            { BATTERY + "    requires: [battery]\n", "'battery': requires 'battery' is not a switchable entry of this capability" },
        };
        for (String[] c : cases) {
            tmp.delete();
            tmp.create();
            File root = root(c[0], null);
            String m = message(() -> Catalogs.load(root));
            assertTrue(m, m.contains(c[1]));
        }
    }

    @Test public void onUseIsCarriedAndDefaultsToFalse() {
        assertFalse(DeviceCatalog.specialPermissions(new org.yaml.snakeyaml.Yaml().load(
                "- {id: battery, check: batteryUnrestricted, label: B, why: W, uses: U, sendsTo: S}"), "push").get(0).onUse);
        assertTrue(DeviceCatalog.specialPermissions(new org.yaml.snakeyaml.Yaml().load(
                "- {id: microphone, check: microphone, label: M, why: W, uses: U, sendsTo: S, onUse: true}"), "quick-input").get(0).onUse);
    }

    @Test public void theClosedListMatchesTheRuntimeChecks() {
        // shell-kit SpecialPermissionChecks.CHECKS holds the same names (its own test checks the same list).
        assertEquals(java.util.Arrays.asList("postNotifications", "fullScreenIntent", "batteryUnrestricted", "nfcOn",
                "biometricEnrolled", "fineLocation", "backgroundLocation", "activityRecognition", "locationOn",
                "microphone", "camera", "nearbyDevices", "installApps", "appOnly"),
                new java.util.ArrayList<>(SpecialPermissionSpec.CHECKS));
    }
}
