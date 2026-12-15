package dev.daysidestation.dayside.cap.deviceowner.shell;

import static org.junit.Assert.*;

import dev.daysidestation.dayside.api.DeviceOwner;
import dev.daysidestation.dayside.cap.lockdown.shell.DaysideAdminReceiver;

import org.junit.Test;
import org.w3c.dom.Document;
import org.w3c.dom.Element;
import org.w3c.dom.NodeList;

import java.io.File;

import javax.xml.parsers.DocumentBuilderFactory;

public class DeviceOwnerShellContractTest {
    private static final String ANDROID = "http://schemas.android.com/apk/res/android";

    /** Gradle runs a module's unit tests with the module directory as the working directory. */
    private static Document xml(String path) throws Exception {
        DocumentBuilderFactory f = DocumentBuilderFactory.newInstance();
        f.setNamespaceAware(true);
        return f.newDocumentBuilder().parse(new File(path));
    }

    private static Element only(Document d, String tag) {
        NodeList list = d.getElementsByTagName(tag);
        assertEquals("exactly one <" + tag + ">", 1, list.getLength());
        return (Element) list.item(0);
    }

    private static Element named(Document d, String tag, String name) {
        NodeList list = d.getElementsByTagName(tag);
        for (int i = 0; i < list.getLength(); i++) {
            Element e = (Element) list.item(i);
            if (name.equals(e.getAttributeNS(ANDROID, "name"))) return e;
        }
        fail("no <" + tag + "> named " + name);
        return null;
    }

    @Test public void theAdminReceiverKeepsTheNameExistingDeviceOwnersWereSetWith() {
        // Android stores the device owner as package/class. The Portal has been owner with
        // this class since 2026-12-08; another name would leave it with an owner that does not exist.
        assertEquals("dev.daysidestation.dayside.cap.lockdown.shell.DaysideAdminReceiver", DaysideAdminReceiver.class.getName());
        assertEquals(DeviceOwner.ADMIN_RECEIVER, DaysideAdminReceiver.class.getName());
        assertEquals(DeviceOwner.RELEASE_RECEIVER, ReleaseOwnerReceiver.class.getName());
        assertTrue(android.app.admin.DeviceAdminReceiver.class.isAssignableFrom(DaysideAdminReceiver.class));
        assertTrue(android.app.admin.DeviceAdminService.class.isAssignableFrom(DaysideOwnerService.class));
        assertTrue(android.content.BroadcastReceiver.class.isAssignableFrom(ReleaseOwnerReceiver.class));
    }

    @Test public void theAdminReceiverAndOwnerServiceCanOnlyBeReachedByTheSystem() throws Exception {
        Document manifest = xml("src/main/AndroidManifest.xml");
        // Exported, because the system must reach them; guarded, so that nothing else can:
        // only the system holds BIND_DEVICE_ADMIN.
        for (Element e : new Element[] { named(manifest, "receiver", DeviceOwner.ADMIN_RECEIVER),
                named(manifest, "service", DaysideOwnerService.class.getName()) }) {
            assertEquals(e.getAttributeNS(ANDROID, "name"), "android.permission.BIND_DEVICE_ADMIN", e.getAttributeNS(ANDROID, "permission"));
            assertEquals("true", e.getAttributeNS(ANDROID, "exported"));
        }
        only(manifest, "service");
        assertEquals(2, manifest.getElementsByTagName("receiver").getLength());
    }

    @Test public void theReleaseReceiverCanOnlyBeReachedFromAdb() throws Exception {
        Element e = named(xml("src/main/AndroidManifest.xml"), "receiver", DeviceOwner.RELEASE_RECEIVER);
        // DUMP: held by the shell user (adb) and the system, never granted to an installed app by a prompt.
        assertEquals("android.permission.DUMP", e.getAttributeNS(ANDROID, "permission"));
        assertEquals("true", e.getAttributeNS(ANDROID, "exported"));
    }

    @Test public void thisHalfDeclaresNoActivityAndNoPermission() throws Exception {
        Document manifest = xml("src/main/AndroidManifest.xml");
        assertEquals(0, manifest.getElementsByTagName("activity").getLength());
        assertEquals(0, manifest.getElementsByTagName("activity-alias").getLength());
        assertEquals(0, manifest.getElementsByTagName("provider").getLength());
        assertEquals(0, manifest.getElementsByTagName("uses-permission").getLength());
    }

    @Test public void theAdminAsksForForceLockAndCanReceiveOwnership() throws Exception {
        Document admin = xml("src/main/res/xml/dayside_device_admin.xml");
        Element root = admin.getDocumentElement();
        assertEquals("device-admin", root.getTagName());
        // transferOwnership() refuses a target admin that does not declare this.
        only(admin, "support-transfer-ownership");
        Element policies = only(admin, "uses-policies");
        assertEquals("force-lock is the only policy asked for", 1, policies.getElementsByTagName("*").getLength());
        only(admin, "force-lock");
    }
}
