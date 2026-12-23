package dev.daysidestation.dayside.cap.mediaservice.shell;

import static org.junit.Assert.*;

import org.json.JSONObject;
import org.junit.Test;

import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;

/** The Sound sheet's rows (SoundSheet.rows): the screen's advertised channels, Master first, a Speaker row for output. */
public class SoundSheetTest {
    private static JSONObject view(String phoneVolume, String locks) throws Exception {
        return new JSONObject("{\"revision\":4,\"step\":5,\"locks\":" + locks + ",\"channels\":{"
                + "\"master\":{\"level\":70,\"muted\":false},\"video\":{\"level\":80,\"muted\":false},"
                + "\"music\":{\"level\":60,\"muted\":true},\"games\":{\"level\":70,\"muted\":false}},"
                + "\"advertisement\":{\"channels\":[\"video\",\"master\",\"music\",\"kazoo\"],\"step\":5,\"locks\":" + locks
                + ",\"phoneVolume\":\"" + phoneVolume + "\"}}");
    }

    private static List<String> ids(List<SoundSheet.Row> rows) {
        List<String> out = new ArrayList<>();
        for (SoundSheet.Row r : rows) out.add(r.channel);
        return out;
    }

    @Test public void exactlyTheAdvertisedChannelsMasterFirst() throws Exception {
        List<SoundSheet.Row> rows = SoundSheet.rows(view("master", "[]"));
        assertEquals("games is in the view but not advertised; kazoo is no channel",
                Arrays.asList("master", "video", "music"), ids(rows));
        SoundSheet.Row music = rows.get(2);
        assertEquals("Music", music.label);
        assertEquals(60, music.level);
        assertTrue(music.muted);
        assertEquals("Muted", music.levelText());
        assertEquals("70", rows.get(0).levelText());
        assertTrue(music.mutable);
    }

    @Test public void anOutputScreenGetsASpeakerRowFirst() throws Exception {
        List<SoundSheet.Row> rows = SoundSheet.rows(view("output", "[]"));
        assertEquals(Arrays.asList(SoundSheet.SPEAKER, "master", "video", "music"), ids(rows));
        SoundSheet.Row speaker = rows.get(0);
        assertEquals("Speaker", speaker.label);
        assertFalse("the speaker has no mute here", speaker.mutable);
        assertEquals("level unknown until home says it", "—", speaker.levelText());
    }

    @Test public void aLockedChannelSaysSoAndCannotBePressed() throws Exception {
        List<SoundSheet.Row> rows = SoundSheet.rows(view("master", "[\"video\"]"));
        SoundSheet.Row video = rows.get(1);
        assertTrue(video.locked);
        assertEquals("Locked", video.note());
        assertNull(rows.get(0).note());
    }

    @Test public void noMixNoRows() throws Exception {
        assertTrue(SoundSheet.rows(null).isEmpty());
        assertTrue(SoundSheet.rows(new JSONObject("{\"channels\":{}}")).isEmpty());
    }
}
