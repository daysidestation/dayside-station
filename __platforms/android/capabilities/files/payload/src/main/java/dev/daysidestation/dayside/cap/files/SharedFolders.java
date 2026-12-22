package dev.daysidestation.dayside.cap.files;

import java.io.File;
import java.io.IOException;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;

/**
 * The folders this device shares, and the one rule that matters: a path is served only
 * when its canonical form is a root or lies under one. Canonical paths resolve "..",
 * symlinks and duplicate separators, so none of them can step outside a root.
 */
final class SharedFolders {
    private final List<String> roots;

    private SharedFolders(List<String> roots) { this.roots = roots; }

    /** From the files.roots setting: absolute folders separated by commas. Blank entries are skipped. */
    static SharedFolders parse(String setting) {
        List<String> out = new ArrayList<>();
        if (setting != null) {
            for (String raw : setting.split(",")) {
                String r = raw.trim();
                if (r.isEmpty() || !r.startsWith("/")) continue;
                try { out.add(new File(r).getCanonicalPath()); } catch (IOException ignored) { }
            }
        }
        return new SharedFolders(Collections.unmodifiableList(out));
    }

    List<String> roots() { return roots; }

    /** The canonical file for a requested path, or null when it is relative, blank or outside every root. */
    File resolve(String requested) {
        if (requested == null || !requested.startsWith("/")) return null;
        String canonical;
        try { canonical = new File(requested).getCanonicalPath(); } catch (IOException e) { return null; }
        for (String root : roots) {
            if (canonical.equals(root) || canonical.startsWith(root.endsWith("/") ? root : root + "/")) {
                return new File(canonical);
            }
        }
        return null;
    }
}
