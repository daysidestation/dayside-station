package dev.daysidestation.dayside.cap.quickinput.shell;

import org.json.JSONArray;
import org.json.JSONObject;
import org.junit.Test;
import java.nio.file.*;
import static org.junit.Assert.*;

public class ZoomInviteTest {
    @Test public void sharesClassifierCasesWithWeb() throws Exception {
        Path root = Paths.get("").toAbsolutePath();
        while (root != null && !Files.exists(root.resolve("__capabilities/device-dispatch/api.contract.yml"))) root = root.getParent();
        assertNotNull(root);
        JSONArray cases = new JSONArray(new String(Files.readAllBytes(root.resolve(
                "__capabilities/device-dispatch/shared/zoomInviteCases.json")), "UTF-8"));
        for (int i = 0; i < cases.length(); i++) {
            JSONObject row = cases.getJSONObject(i);
            ZoomInvite invite = ZoomInvite.classify(row.getString("text"));
            assertEquals("case " + i, row.getString("kind"), invite.kind);
            assertEquals(row.optString("url", null), invite.url);
        }
    }
}
