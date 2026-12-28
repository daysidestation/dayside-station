package dev.daysidestation.dayside.shellkit;

import android.content.Context;
import android.content.SharedPreferences;

import org.json.JSONArray;
import org.json.JSONObject;

import java.util.HashMap;
import java.util.Map;
import java.util.regex.Pattern;

/**
 * Home's screens list names the older ids that now mean one screen ({@code aliases} on its row). The one place that
 * keeps the list ({@code dayside.home} "screens") and that reads an older id as the screen it became.
 *
 * <p>Every new list corrects what the phone saved: the remote's screen, the chosen targets, the watched players and the
 * widgets. An id that comes from outside (a notification or a widget drawn before the list) goes through {@link #now}.
 * With no list the saved ids stay as they are.
 */
public final class ScreenAliases {
    private static final String HOME = "dayside.home", LIST = "screens";
    /** The files that hold a chosen screen: the remote's, Now playing's, Browse's, the widgets' and the widget cards'. */
    private static final String[] FILES = { ScreenMemory.PREFS, "dayside.nowplaying", "dayside.browse",
            DrivingRadioSettings.PLAYLIST_PREFS, SpeakerWidgetState.PREFS };
    /** The keys in them whose value is a screen's id. */
    private static final Pattern HOLDS_ID = Pattern.compile("device|target|play\\.target\\.(id|over)|button\\.\\d+\\.target|w\\.\\d+\\.device");

    private ScreenAliases() { }

    /** Each older id in this list and the row it means now. */
    static Map<String, JSONObject> in(String list) {
        Map<String, JSONObject> out = new HashMap<>();
        if (list == null || list.isEmpty()) return out;
        try {
            JSONArray rows = new JSONArray(list);
            for (int i = 0; i < rows.length(); i++) {
                JSONObject row = rows.optJSONObject(i);
                JSONArray older = row == null || row.optString("id").isEmpty() ? null : row.optJSONArray("aliases");
                for (int k = 0; older != null && k < older.length(); k++) {
                    String id = older.optString(k);
                    if (!id.isEmpty() && !id.equals(row.optString("id"))) out.put(id, row);
                }
            }
        } catch (Exception unreadable) { /* no list: nothing is known to have moved */ }
        return out;
    }

    /** The id this screen has now; the same id when the last list says nothing of it. */
    public static String now(Context c, String id) {
        if (id == null || id.isEmpty() || TargetPicker.LOCAL.equals(id)) return id;
        SharedPreferences home = c.getSharedPreferences(HOME, Context.MODE_PRIVATE);
        JSONObject row = home == null ? null : in(home.getString(LIST, "")).get(id);
        return row == null ? id : row.optString("id");
    }

    /** Keeps home's list, and corrects every saved screen it names by an older id. */
    public static void save(Context c, String list) {
        if (list == null) return;
        SharedPreferences home = c.getSharedPreferences(HOME, Context.MODE_PRIVATE);
        if (!list.equals(home.getString(LIST, ""))) home.edit().putString(LIST, list).apply();
        Map<String, JSONObject> older = in(list);
        if (older.isEmpty()) return;
        boolean widgets = false;
        int corrected = 0;
        for (String file : FILES) {
            int n = correct(c.getSharedPreferences(file, Context.MODE_PRIVATE), older);
            corrected += n;
            widgets |= n > 0 && (file.equals(DrivingRadioSettings.PLAYLIST_PREFS) || file.equals(SpeakerWidgetState.PREFS));
        }
        corrected += WatchList.correct(c, older);
        if (corrected == 0) return;
        UiTelemetry.note(c, "Remote", "screens.merged", "corrected", corrected);
        if (widgets) PlaylistWidgetState.redraw(c);
        WatchList.tell();
    }

    /** Corrects one file; how many saved ids changed. What an older id was last seen doing is dropped: it is not this screen's. */
    static int correct(SharedPreferences prefs, Map<String, JSONObject> older) {
        SharedPreferences.Editor edit = prefs.edit();
        int changed = 0;
        boolean dropped = false;
        for (Map.Entry<String, ?> saved : prefs.getAll().entrySet()) {
            String key = saved.getKey();
            if (key.startsWith(ScreenMemory.KEY) && older.containsKey(key.substring(ScreenMemory.KEY.length()))) {
                edit.remove(key);
                dropped = true;
            }
            JSONObject row = HOLDS_ID.matcher(key).matches() && saved.getValue() instanceof String ? older.get(saved.getValue()) : null;
            if (row == null) continue;
            changed++;
            String id = row.optString("id"), name = row.optString("name", id);
            edit.putString(key, id);
            if (key.equals("device")) edit.putString("name", name);
            else if (key.equals("target")) edit.putString("name:" + id, name);
            else if (key.equals(SplitPlayButton.PREF_TARGET)) {
                edit.putString(SplitPlayButton.PREF_TARGET_NAME, name).putString(SplitPlayButton.PREF_TARGET_SHORT, row.optString("shortName"))
                        .putString(SplitPlayButton.PREF_TARGET_PREP, row.optString("preposition"));
            } else if (key.startsWith("button.")) edit.putString(key + "Name", name);
        }
        if (changed > 0 || dropped) edit.apply();
        return changed;
    }
}
