package dev.daysidestation.dayside.cap.mediaservice.shell;

import android.content.SharedPreferences;

/**
 * The speeds this phone remembered before home's settings layer ({@link LongFormPolicy#PREFS}):
 * "speed:" + a collection key, and the long-form default. Read when home has no answer, written
 * only when home did not save a choice, and emptied into home by LocalSpeedMigration.
 */
final class PrefsSpeedMemory implements ContextSpeed.Local {
    private final SharedPreferences prefs;

    PrefsSpeedMemory(SharedPreferences prefs) { this.prefs = prefs; }

    @Override public float get(String key, float fallback) { return prefs.getFloat(key, fallback); }
    @Override public void put(String key, float speed) { prefs.edit().putFloat(key, speed).apply(); }
    @Override public boolean has(String key) { return prefs.contains(key); }
    @Override public void remove(String key) { prefs.edit().remove(key).apply(); }
}
