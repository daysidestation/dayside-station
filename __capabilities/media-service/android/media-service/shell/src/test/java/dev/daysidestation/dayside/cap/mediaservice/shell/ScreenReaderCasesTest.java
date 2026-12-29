package dev.daysidestation.dayside.cap.mediaservice.shell;

import static org.junit.Assert.*;

import dev.daysidestation.dayside.shellkit.ScreenSnapshot;
import java.io.File;
import java.nio.file.Files;
import org.json.JSONArray;
import org.json.JSONObject;
import org.junit.Test;

/** What the remote draws of a song and a film, from the cases every viewer is held to (reader-cases.json, `says` and `actions`). */
public class ScreenReaderCasesTest {
    @Test public void aSongAndAFilmReadAsTheyDoOnTheWeb() throws Exception {
        File file = new File("../../../../../shared/contracts/device-activity/reader-cases.json");
        JSONArray cases = new JSONArray(new String(Files.readAllBytes(file.toPath()), java.nio.charset.StandardCharsets.UTF_8));
        int run = 0;
        for (int i = 0; i < cases.length(); i++) {
            JSONObject c = cases.getJSONObject(i), row = c.getJSONObject("snapshot").getJSONArray("activities").optJSONObject(0);
            if (!c.has("says") || !"media.playback".equals(row.optString("schema"))) continue;
            run++;
            JSONObject said = c.getJSONObject("says").getJSONObject(row.getString("id"));
            JSONArray player = c.getJSONObject("actions").getJSONArray("player");
            ScreenSnapshot shown = ScreenSnapshot.parse(new JSONObject().put("ok", true).put("status", 200)
                    .put("snapshot", new JSONObject(row.getJSONObject("payload").toString()).put("actions", player)));
            assertEquals(said.getString("title"), shown.currentEntry().title);
            assertEquals(said.getString("picture"), shown.currentEntry().thumbnail);
            assertTrue(said.getString("line").startsWith(shown.state + " · "));
            for (String word : new String[] {"play", "pause", "skipNext", "skipPrev", "move"}) {
                boolean offered = false;
                for (int k = 0; k < player.length(); k++) offered |= word.equals(player.getString(k));
                assertEquals(c.getString("name") + ": " + word, offered, shown.takes(word));
            }
        }
        assertEquals(2, run);
    }
}
