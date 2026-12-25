package dev.daysidestation.dayside.cap.audiorecorder;

import static org.junit.Assert.*;

import dev.daysidestation.dayside.core.CoreRuntime;
import dev.daysidestation.dayside.core.spi.PianoKioskTools;
import dev.daysidestation.dayside.core.testing.TestCore;

import org.json.JSONObject;
import org.junit.Rule;
import org.junit.Test;
import org.junit.rules.TemporaryFolder;

public class AudioRecorderCapabilityTest {
    @Rule public TemporaryFolder tmp = new TemporaryFolder();

    @Test public void answersNotReadyWithNoMicrophoneAndStopsTwice() throws Exception {
        CoreRuntime core = TestCore.create(tmp.newFolder());
        AudioRecorderCapability capability = new AudioRecorderCapability();
        core.add(capability);
        core.start(new JSONObject("{}"));
        assertEquals("not_ready", TestCore.post(core, "/recorder/start").getString("error"));
        assertEquals("not_ready", TestCore.get(core, "/recorder").getString("error"));
        assertFalse(core.services().find(PianoKioskTools.Recorder.class).request("start").getBoolean("ok"));
        assertFalse(TestCore.get(core, "/status").getJSONObject("recorder").getBoolean("recording"));
        capability.stop();
        capability.stop();
    }
}
