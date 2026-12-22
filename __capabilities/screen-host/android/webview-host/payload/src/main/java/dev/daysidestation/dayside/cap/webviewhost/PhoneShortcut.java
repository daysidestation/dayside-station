package dev.daysidestation.dayside.cap.webviewhost;

import android.media.AudioManager;
import android.media.ToneGenerator;
import android.os.Handler;
import android.os.Looper;
import java.util.function.Consumer;

/** What a page opened from a phone shortcut tells the app when it is done, and the tone of a scan. */
final class PhoneShortcut {
    /** Run at document start in pages of the start page's own origin. */
    static final String SCRIPT = "(function(){if(window!==window.top)return;"
                    + "var bridge=window.DaysidePhoneShortcut;if(!bridge)return;"
                    + "if(location.pathname==='/health'&&location.search==='?capture=barcode')"
                    + "window.addEventListener('dayside:barcode-shortcut-done',function(){bridge.postMessage('barcode-done');},{once:true});"
                    + "window.addEventListener('dayside:call-exit',function(){"
                    + "if(location.pathname==='/call'||location.pathname==='/call/')bridge.postMessage('call-exit');});})();";

    private PhoneShortcut() { }

    static void tone(Consumer<String> note) {
        try {
            ToneGenerator tone = new ToneGenerator(AudioManager.STREAM_MUSIC, 65);
            tone.startTone(ToneGenerator.TONE_PROP_ACK, 140);
            new Handler(Looper.getMainLooper()).postDelayed(tone::release, 220);
        } catch (RuntimeException unavailable) {
            note.accept("barcode scan tone unavailable");
        }
    }
}
