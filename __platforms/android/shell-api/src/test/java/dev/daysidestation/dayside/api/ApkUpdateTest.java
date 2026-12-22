package dev.daysidestation.dayside.api;

import static org.junit.Assert.*;

import org.junit.Rule;
import org.junit.Test;
import org.junit.rules.TemporaryFolder;

import java.io.File;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;

public class ApkUpdateTest {
    @Rule public TemporaryFolder tmp = new TemporaryFolder();

    private static final String OWN = "dev.daysidestation.dayside.example";

    private static final class FakeInstaller implements ApkUpdate.Installer {
        ApkUpdate.ApkInfo apk = new ApkUpdate.ApkInfo(OWN, 8);
        boolean owner;
        final List<String> calls = new ArrayList<>();
        @Override public ApkUpdate.ApkInfo inspect(File f) { calls.add("inspect"); return apk; }
        @Override public String ownPackage() { return OWN; }
        @Override public long installedVersionCode() { return 7; }
        @Override public int commit(File f) { calls.add("commit " + f.isFile()); return 12; }
        @Override public boolean installsSilently() { return owner; }
    }

    private static final ApkUpdate.Fetcher BYTES = (url, dest) -> {
        Files.write(dest.toPath(), "an apk".getBytes(StandardCharsets.UTF_8));
        return dest.length();
    };

    @Test public void theChecksOnTheirOwn() {
        assertNull(ApkUpdate.apkRefusal(OWN, 8, OWN, 7));
        assertNull("the same version may be installed again", ApkUpdate.apkRefusal(OWN, 7, OWN, 7));
        assertTrue(ApkUpdate.apkRefusal(OWN, 6, OWN, 7).startsWith("older_version"));
        assertTrue(ApkUpdate.apkRefusal(OWN + ".other", 8, OWN, 7).startsWith("wrong_package"));
        assertTrue(ApkUpdate.apkRefusal(null, 8, OWN, 7).startsWith("not_an_apk"));
        assertNull(ApkUpdate.shaRefusal(null, "abc"));
        assertNull(ApkUpdate.shaRefusal("ABC", "abc"));
        assertNotNull(ApkUpdate.shaRefusal("abc", "abd"));
        assertNotNull(ApkUpdate.shaRefusal("abc", null));
        assertTrue(ApkUpdate.wellFormedSha256("c2c0d5b0e5e4a2e8f3d5b6f7e8c9d0a1b2c3d4e5f60718293a4b5c6d7e8f9012"));
        assertFalse(ApkUpdate.wellFormedSha256("abc123"));
        assertFalse(ApkUpdate.wellFormedSha256(null));
    }

    @Test public void aMatchingApkIsCommittedAfterVerifiedAndTheStagedFileIsDeleted() throws Exception {
        File dir = tmp.newFolder();
        File probe = new File(dir, "probe");
        BYTES.fetch("", probe);
        FakeInstaller installer = new FakeInstaller();
        installer.owner = true;
        File staged = new File(dir, "update.apk");
        ApkUpdate.Committed c = ApkUpdate.run("http://192.0.2.1/a.apk", ApkUpdate.sha256Of(probe), staged, BYTES, installer,
                () -> installer.calls.add("verified"));
        assertEquals(Arrays.asList("inspect", "verified", "commit true"), installer.calls);
        assertEquals(12, c.sessionId);
        assertTrue(c.silent);
        assertFalse(staged.exists());
    }

    @Test public void aRefusedApkIsNeverCommitted() throws Exception {
        File staged = new File(tmp.newFolder(), "update.apk");
        FakeInstaller other = new FakeInstaller();
        other.apk = new ApkUpdate.ApkInfo("com.example.other", 99);
        try {
            ApkUpdate.run("http://192.0.2.1/a.apk", null, staged, BYTES, other, () -> fail("not verified"));
            fail("expected a refusal");
        } catch (ApkUpdate.Refused refused) {
            assertTrue(refused.getMessage().startsWith("wrong_package"));
        }
        assertEquals(Arrays.asList("inspect"), other.calls);
        assertFalse(staged.exists());

        FakeInstaller mismatch = new FakeInstaller();
        try {
            ApkUpdate.run("http://192.0.2.1/a.apk", "c2c0d5b0e5e4a2e8f3d5b6f7e8c9d0a1b2c3d4e5f60718293a4b5c6d7e8f9012", staged, BYTES,
                    mismatch, () -> fail("not verified"));
            fail("expected a refusal");
        } catch (ApkUpdate.Refused refused) {
            assertTrue(refused.getMessage().startsWith("sha256_mismatch"));
        }
        assertTrue("a wrong hash is refused before the APK is read", mismatch.calls.isEmpty());
    }
}
