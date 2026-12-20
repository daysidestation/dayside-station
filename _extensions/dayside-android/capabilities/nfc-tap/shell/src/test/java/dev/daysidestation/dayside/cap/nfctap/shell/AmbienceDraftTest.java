package dev.daysidestation.dayside.cap.nfctap.shell;

import static org.junit.Assert.*;
import org.json.*;
import org.junit.Test;

public class AmbienceDraftTest {
    @Test public void changingLevelClearsTheme() throws Exception {
        JSONArray rooms = new JSONArray("[{id:'tv',levels:[{id:'silent',automatic:false,themes:[{id:'christmas'}]},{id:'active'}]},{id:'desk',levels:[{id:'silent'}]}]");
        JSONObject savedTrigger = new JSONObject("{action:'ambience',target:'tv',level:'silent',theme:'christmas'}");
        AmbienceDraft draft = new AmbienceDraft(rooms, savedTrigger);
        assertEquals("christmas", draft.fields().getString("theme"));
        draft.selectTheme("");
        assertThrows(IllegalArgumentException.class, () -> draft.fields());
        draft.selectLevel("active");
        JSONObject trigger = TagAssignmentEditor.build("action", draft.fields().put("contentId","plex:42")).getJSONObject("trigger");
        assertEquals(3, trigger.length());
        assertEquals("active", trigger.getString("level"));
        assertFalse(trigger.has("theme"));
        draft.selectRoom("desk");
        assertThrows(IllegalArgumentException.class, () -> draft.fields());
    }
}
