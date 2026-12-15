package dev.daysidestation.dayside.cap.mediaservice.shell;

import static org.junit.Assert.*;

import java.io.File;
import java.nio.file.Files;

import org.junit.Rule;
import org.junit.Test;
import org.junit.rules.TemporaryFolder;

/** Home's last rate and quality per collection, kept across restarts (playback context plans 1 and 2). */
public class SettingsCacheTest {
    @Rule public TemporaryFolder tmp = new TemporaryFolder();

    @Test public void aRateSurvivesARestartAndARemovalToo() throws Exception {
        File f = new File(tmp.getRoot(), SettingsCache.FILE);
        SettingsCache c = new SettingsCache(f);
        c.put("album:a course", 1.5f);
        c.put("list:talks", 1.1f);
        c.remove("list:talks");
        SettingsCache again = new SettingsCache(f);
        assertEquals(1.5f, again.get("album:a course"), 0);
        assertNull(again.get("list:talks"));
    }

    @Test public void aQualitySurvivesARestart_besideTheRateOfTheSameKey() {
        File f = new File(tmp.getRoot(), SettingsCache.FILE);
        SettingsCache c = new SettingsCache(f);
        c.put("video:album:a course", 1.25f);
        c.qualities().put("video:album:a course", "240");
        c.qualities().put("video:list:films", "audio");
        c.qualities().remove("video:list:films");
        SettingsCache again = new SettingsCache(f);
        assertEquals("240", again.qualities().get("video:album:a course"));
        assertEquals(1.25f, again.get("video:album:a course"), 0);
        assertNull(again.qualities().get("video:list:films"));
    }

    @Test public void aQualityThatIsNotOneIsNotKept() {
        SettingsCache c = new SettingsCache(new File(tmp.getRoot(), SettingsCache.FILE));
        c.qualities().put("video:album:a course", "999p");
        assertNull(c.qualities().get("video:album:a course"));
    }

    @Test public void onlyTheNewestCollectionsAreKept() {
        SettingsCache c = new SettingsCache(new File(tmp.getRoot(), SettingsCache.FILE));
        for (int i = 0; i <= SettingsCache.MAX; i++) { c.put("album:" + i, 1.5f); c.qualities().put("album:" + i, "480"); }
        assertNull(c.get("album:0"));
        assertNull(c.qualities().get("album:0"));
        assertNotNull(c.get("album:" + SettingsCache.MAX));
        assertNotNull(c.qualities().get("album:" + SettingsCache.MAX));
    }

    @Test public void aDamagedFileIsAnEmptyCache() throws Exception {
        File f = new File(tmp.getRoot(), SettingsCache.FILE);
        Files.write(f.toPath(), "{not json".getBytes("UTF-8"));
        assertNull(new SettingsCache(f).get("album:a course"));
        assertNull(new SettingsCache(f).qualities().get("album:a course"));
    }
}
