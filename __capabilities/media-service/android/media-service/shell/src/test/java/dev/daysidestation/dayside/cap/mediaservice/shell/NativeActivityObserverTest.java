package dev.daysidestation.dayside.cap.mediaservice.shell;

import static org.junit.Assert.*;
import androidx.media3.common.MediaItem;
import androidx.media3.common.Player;
import dev.daysidestation.dayside.api.PayloadPort;
import java.io.File;
import java.lang.reflect.Proxy;
import java.nio.file.Files;
import org.json.JSONArray;
import org.json.JSONObject;
import org.junit.Test;

public class NativeActivityObserverTest {
    @Test public void callbackThroughShellPortAndServiceExit() throws Exception {
        MediaItem song = new MediaItem.Builder().setMediaId("song").build();
        int[] state = {Player.STATE_IDLE};
        long[] now = {80};
        Player player = (Player) Proxy.newProxyInstance(Player.class.getClassLoader(),new Class<?>[]{Player.class},
            (proxy,method,args) -> {
                switch (method.getName()) {
                    case "getCurrentMediaItem": return song;
                    case "getPlaybackState": return state[0];
                    case "getCurrentPosition": return 0L;
                    case "getDuration": return -1L;
                    case "getVolume": return 0f;
                    case "isPlaying": return true;
                    case "getShuffleModeEnabled": return false;
                    case "getRepeatMode": return Player.REPEAT_MODE_OFF;
                    default: throw new AssertionError(method.getName());
                }
            });
        JSONArray sent = new JSONArray();
        PayloadPort port = PayloadPort.named(PayloadMedia.PORT);
        PayloadPort.Handler capture = raw -> {
            sent.put(new JSONObject(raw));
            return "{}";
        };
        port.attach(capture);
        try {
            PayloadMedia media = new PayloadMedia();
            NativeActivityObserver observer = new NativeActivityObserver(player, "generation", () -> "music", () -> now[0],
                sample -> {
                    try { media.observe(sample); } catch (Exception error) { throw new AssertionError(error); }
                });
            observer.onPlaybackStateChanged(state[0]);
            assertEquals(0,sent.length());
            now[0] = 100;
            state[0] = Player.STATE_READY;
            observer.onPlaybackStateChanged(state[0]);
            now[0] = 120;
            observer.sample();
            now[0] = 160;
            observer.exit();
            observer.sample();
            assertEquals(3,sent.length());
            assertEquals("playing",sent.getJSONObject(1).getString("state"));
            assertFalse(sent.getJSONObject(2).has("sessionId"));
            Files.write(new File("build/phone-samples.json").toPath(),sent.toString(2).getBytes());
            File fixture = new File("../../../../../tests/unit/deviceActivity/phone-samples.json");
            assertEquals(new String(Files.readAllBytes(fixture.toPath())).trim(),sent.toString(2));
        } finally { port.detach(capture); }
    }
}
