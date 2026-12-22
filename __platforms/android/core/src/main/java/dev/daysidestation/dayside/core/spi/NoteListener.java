package dev.daysidestation.dayside.core.spi;

/** Subscribed on the NoteBus. Every method has an empty default. */
public interface NoteListener {
    default void noteOn(int note, int velocity, long epochMs) { }
    default void noteOn(int note, int velocity, long epochMs, int channel) { noteOn(note, velocity, epochMs); }
    default void inputReset() { }
    default void noteOff(int note, long epochMs) { }
    default void controlChange(int controller, int value) { }
    default void controlChange(int controller, int value, int channel) { controlChange(controller, value); }
    /** With the event's epoch ms, the same clock as a note's. -1 when unknown. */
    default void controlChange(int controller, int value, int channel, long epochMs) { controlChange(controller, value, channel); }
}
