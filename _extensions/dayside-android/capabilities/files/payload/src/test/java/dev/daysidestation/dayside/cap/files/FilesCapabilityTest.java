package dev.daysidestation.dayside.cap.files;

import static org.junit.Assert.*;

import dev.daysidestation.dayside.core.CoreRuntime;
import dev.daysidestation.dayside.core.Router;
import dev.daysidestation.dayside.core.testing.FakeShell;
import dev.daysidestation.dayside.core.testing.TestCore;

import org.json.JSONArray;
import org.json.JSONObject;
import org.junit.After;
import org.junit.Before;
import org.junit.Rule;
import org.junit.Test;
import org.junit.rules.TemporaryFolder;

import java.io.File;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.util.HashMap;
import java.util.Map;

public class FilesCapabilityTest {
    @Rule public TemporaryFolder tmp = new TemporaryFolder();
    private CoreRuntime core;
    private File shared;
    private File secret;

    @Before public void setUp() throws Exception {
        shared = tmp.newFolder("RetroArch");
        new File(shared, "playlists").mkdir();
        Files.write(new File(shared, "playlists/Nintendo - SNES.lpl").toPath(), "{\"items\":[]}".getBytes(StandardCharsets.UTF_8));
        secret = tmp.newFile("secret.txt");
        Files.write(secret.toPath(), "no".getBytes(StandardCharsets.UTF_8));
        core = TestCore.create(tmp.newFolder("core"));
        core.add(new FilesCapability());
        core.prepare(new JSONObject());
        core.settings().set("files.roots", shared.getPath());
    }

    @After public void tearDown() { TestCore.releaseMainThread(); }

    private Router.Response get(String path, String param) {
        Map<String, String> q = new HashMap<>();
        if (param != null) q.put("path", param);
        return core.router().dispatch("GET", path, FakeShell.TOKEN, q, null);
    }

    private static JSONObject json(Router.Response r) throws Exception {
        return new JSONObject(new String(r.body, StandardCharsets.UTF_8));
    }

    @Test public void listsAFolderUnderARoot() throws Exception {
        Router.Response r = get("/files/list", shared.getPath() + "/playlists");
        assertEquals(200, r.status);
        JSONArray entries = json(r).getJSONArray("entries");
        assertEquals(1, entries.length());
        JSONObject e = entries.getJSONObject(0);
        assertEquals("Nintendo - SNES.lpl", e.getString("name"));
        assertFalse(e.getBoolean("dir"));
        assertEquals(12, e.getLong("size"));
        assertTrue(e.getLong("modifiedMs") > 0);
    }

    @Test public void readsAFileWithItsType() throws Exception {
        Router.Response r = get("/files/read", shared.getPath() + "/playlists/Nintendo - SNES.lpl");
        assertEquals(200, r.status);
        assertEquals("application/json", r.contentType);
        assertEquals("{\"items\":[]}", new String(r.body, StandardCharsets.UTF_8));
    }

    @Test public void nothingOutsideTheRootsIsServed() throws Exception {
        assertEquals(403, get("/files/read", secret.getPath()).status);
        assertEquals(403, get("/files/read", shared.getPath() + "/../secret.txt").status);
        assertEquals(403, get("/files/list", tmp.getRoot().getPath()).status);
        assertEquals(403, get("/files/read", "relative/path").status);
        assertEquals(403, get("/files/read", null).status);
    }

    @Test public void aSymlinkOutOfARootIsRefused() throws Exception {
        File link = new File(shared, "escape.txt");
        Files.createSymbolicLink(link.toPath(), secret.toPath());
        assertEquals(403, get("/files/read", link.getPath()).status);
    }

    @Test public void noRootsSharesNothing() throws Exception {
        core.settings().set("files.roots", "");
        assertEquals(403, get("/files/list", shared.getPath()).status);
        assertEquals(0, json(get("/files/roots", null)).getJSONArray("roots").length());
    }

    @Test public void missingAndWrongKindAnswerPlainly() throws Exception {
        assertEquals(404, get("/files/read", shared.getPath() + "/nope.srm").status);
        assertEquals(400, get("/files/read", shared.getPath() + "/playlists").status);
        assertEquals(400, get("/files/list", shared.getPath() + "/playlists/Nintendo - SNES.lpl").status);
    }

    @Test public void routesNeedTheToken() {
        Map<String, String> q = new HashMap<>();
        q.put("path", shared.getPath());
        assertEquals(401, core.router().dispatch("GET", "/files/list", "wrong", q, null).status);
    }
}
