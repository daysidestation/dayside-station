package dev.daysidestation.dayside.build;

import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;

/**
 * A device file's {@code keys:} block: what each remote or keyboard button does, one
 * line per button, read once at build time and turned into the kiosk's four key settings
 * (webview.backButton, webview.homeButton, webview.interceptKeys, webview.keyActions).
 * A device that has the block sets none of those four in {@code defaults:}: one place
 * says what a button does.
 *
 * <pre>
 * keys:
 *   Back: history-stay      # page, reload, ignore, history, history-stay
 *   Home: reload            # reload, page, ignore
 *   MediaRewind: start      # any other button: pass, page or start
 *   MediaPlayPause: pass
 * </pre>
 *
 * For any other button: {@code pass} lets the page have it as an ordinary key press (what
 * happens to a button the block does not name), {@code page} keeps it from the system and
 * hands it to the page as {@code dayside:key}, and {@code start} loads the start page.
 * D-pad and Enter always go to the page and cannot be listed.
 */
public final class KeyMapSource {
    /** The settings the block replaces. */
    public static final List<String> SETTINGS = Collections.unmodifiableList(Arrays.asList(
            "webview.backButton", "webview.homeButton", "webview.interceptKeys", "webview.keyActions"));
    /** webview-host KeyRouter.BACK_MODES. KeyMapSourceTest reads that source to keep these in step. */
    static final Set<String> BACK = set("page", "reload", "ignore", "history", "history-stay", "close");
    /** webview-host HomePress.MODES. */
    static final Set<String> HOME = set("reload", "page", "ignore");
    static final Set<String> OTHER = set("pass", "page", "start");
    /** The buttons webview-host KeyRouter names, besides Back. A "Key" and a key code names any other. */
    static final Set<String> NAMES = set("VolumeUp", "VolumeDown", "VolumeMute", "Menu", "Search",
            "MediaPlayPause", "MediaStop", "MediaNext", "MediaPrevious", "MediaRewind", "MediaFastForward",
            "MediaPlay", "MediaPause", "Camera", "MicMute");

    private KeyMapSource() { }

    private static Set<String> set(String... v) { return Collections.unmodifiableSet(new LinkedHashSet<>(Arrays.asList(v))); }

    /** The four settings for a {@code keys:} block, or an empty map without one. */
    public static Map<String, Object> parse(Object raw, String where) {
        Map<String, Object> out = new LinkedHashMap<>();
        if (raw == null) return out;
        if (!(raw instanceof Map)) throw new CatalogException(where + ": keys must be a map of button to action");
        List<String> page = new ArrayList<>();
        List<String> actions = new ArrayList<>();
        for (Map.Entry<?, ?> e : ((Map<?, ?>) raw).entrySet()) {
            String key = String.valueOf(e.getKey());
            if (!(e.getValue() instanceof String)) throw new CatalogException(where + ": keys '" + key + "' must be a word");
            String action = ((String) e.getValue()).trim();
            if ("Back".equals(key)) {
                if (!BACK.contains(action)) throw new CatalogException(where + ": keys Back must be one of " + BACK);
                out.put("webview.backButton", action);
            } else if ("Home".equals(key)) {
                if (!HOME.contains(action)) throw new CatalogException(where + ": keys Home must be one of " + HOME);
                out.put("webview.homeButton", action);
            } else {
                if (!NAMES.contains(key) && !key.matches("Key[0-9]{1,4}")) {
                    throw new CatalogException(where + ": keys '" + key + "' is not a button the kiosk names (Back, Home, "
                            + String.join(", ", NAMES) + ", or Key and a key code)");
                }
                if (!OTHER.contains(action)) throw new CatalogException(where + ": keys " + key + " must be one of " + OTHER);
                if ("page".equals(action)) page.add(key);
                if ("start".equals(action)) actions.add(key + "=start");
            }
        }
        out.put("webview.interceptKeys", String.join(",", page));
        out.put("webview.keyActions", String.join(",", actions));
        return out;
    }
}
