package dev.daysidestation.dayside.build;

import java.io.File;
import java.util.Map;
import java.util.TreeMap;

/** Loads a test project whose capabilities and device files sit in its own folders. */
final class Catalogs {
    private Catalogs() {}

    static DeviceCatalog load(File root) {
        Map<String, File> dirs = new TreeMap<>();
        File[] found = new File(root, "capabilities").listFiles(d -> new File(d, "capability.yml").isFile());
        if (found != null) for (File dir : found) dirs.put(dir.getName(), dir);
        return DeviceCatalog.load(dirs, new File(root, "devices"));
    }
}
