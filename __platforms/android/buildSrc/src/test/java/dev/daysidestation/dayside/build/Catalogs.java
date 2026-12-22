package dev.daysidestation.dayside.build;

import java.io.File;

/** Loads a test project whose device files sit in its own devices/ folder. */
final class Catalogs {
    private Catalogs() {}

    static DeviceCatalog load(File root) { return DeviceCatalog.load(root, new File(root, "devices")); }
}
