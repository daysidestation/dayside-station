package dev.daysidestation.dayside.cap.nfctap.shell;

import static org.junit.Assert.*;
import java.util.Arrays;
import java.util.List;
import org.json.JSONObject;
import org.junit.Test;

public class TagManagerModelTest {
    @Test public void scanActionFromMediaTab() throws Exception {
        List<String> labels = TagManagerModel.LABELS;
        assertEquals(Arrays.asList("Media","Person","Triggers"), labels);
        JSONObject request = TagManagerModel.read("04aa");
        assertEquals("manager", request.getString("op"));
        assertEquals("read", request.getString("action"));
        assertEquals("04aa", request.getString("uid"));
    }

    @Test public void newScanInvalidatesOldSearch() {
        TagManagerModel selection = new TagManagerModel();
        int old = selection.select("04aa");
        selection.select("04bb");
        String selectedUidAfterLateCallback = selection.current(old, "04aa") ? "04aa" : selection.uid;
        assertEquals("04bb", selectedUidAfterLateCallback);
        selection.select("04aa");
        assertFalse(selection.current(old, "04aa"));
    }

    @Test public void filteringKeepsOrderAndUnassignedSeparate() throws Exception {
        JSONObject list = new JSONObject("{tags:[{kind:'content',title:'Zoom',uid:'04aa'},"
                + "{kind:'unmapped',uid:'04ab'},{kind:'content',title:'Room',uid:'04bb'}]}");
        List<JSONObject> rows = TagManagerModel.rows(list,"content","OO");
        assertEquals(2, rows.size());
        assertEquals("04aa",rows.get(0).getString("uid"));
        assertEquals("04ab",TagManagerModel.rows(list,"unmapped","ab").get(0).getString("uid"));
    }

    @Test public void readFailuresGiveDistinctRemedies() throws Exception {
        assertTrue(TagManagerModel.readError(new JSONObject("{status:'denied'}")).contains("permission"));
        assertTrue(TagManagerModel.readError(new JSONObject("{status:'unsupported'}")).contains("support"));
        assertTrue(TagManagerModel.readError(null).contains("unavailable"));
    }

    @Test public void confirmationButtonsSendOnlyCurrentPositiveChoice() throws Exception {
        AdminModel shown = AdminModel.fromDetail(new JSONObject("{uid:'04aa',kind:'content',revision:'r',"
                + "editable:true,canRemove:true,mapping:{contentId:'plex:1',title:'Book',credit:'Author'}}"));
        assertTrue(shown.effects().contains("Author"));
        List<JSONObject> sent = new java.util.ArrayList<>();
        boolean[] current = {true};
        android.content.DialogInterface.OnClickListener buttons = AdminActivity.confirmationButtons(
                shown, "remove", null, () -> current[0], sent::add, () -> fail("invalid command"));
        buttons.onClick(null, android.content.DialogInterface.BUTTON_NEGATIVE);
        assertTrue(sent.isEmpty());
        buttons.onClick(null, android.content.DialogInterface.BUTTON_POSITIVE);
        assertEquals("remove", sent.get(0).getString("action"));
        assertEquals("04aa", sent.get(0).getString("uid"));
        current[0] = false;
        buttons.onClick(null, android.content.DialogInterface.BUTTON_POSITIVE);
        assertEquals(1, sent.size());
    }
}
