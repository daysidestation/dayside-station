package dev.daysidestation.dayside.cap.webviewhost;

import org.json.JSONObject;

/** The JavaScript the native side puts into the page. Pure Java. */
final class BridgeScript {
    /** The raw addJavascriptInterface object. Useless without the token the shim holds. */
    static final String NATIVE_NAME = "__daysideNative";

    private BridgeScript() { }

    /**
     * Defines window.dayside (frozen) over the native object. Safe to run twice.
     * Injected at document start only, into frames of an allowed origin. It carries the
     * session key, with which this document asks for a token of its own; every call
     * after that presents the token, which stops working when the document is replaced.
     */
    static String shim(String sessionKey, String version, String deviceId) {
        return shim(sessionKey, version, deviceId, false);
    }

    /**
     * @param pinMedia whether the build offers pinMedia and canPinMedia: only a build
     *                 that lists media-service (a MediaPinner is provided). Without it
     *                 the members do not exist in the page.
     */
    static String shim(String sessionKey, String version, String deviceId, boolean pinMedia) {
        return shim(sessionKey, version, deviceId, pinMedia, false);
    }

    /** @param confirmOwner whether the build can ask the device's owner to confirm (it lists `biometric`) */
    static String shim(String sessionKey, String version, String deviceId, boolean pinMedia, boolean confirmOwner) {
        return "(function(){"
                + "if(window.dayside)return;"
                + "var n=window." + NATIVE_NAME + ";if(!n)return;"
                // The token is asked for at the first call and kept. Asking at document start
                // would make one refused answer last for the document's whole life.
                + "var T=\"\";function t(){if(!T){try{T=n.open(" + JSONObject.quote(sessionKey)
                + ",window.top===window?\"top\":\"frame\")||\"\";}catch(e){}}return T;}"
                + "function c(m,a){try{return n.call(t(),m,a===undefined||a===null?\"\":String(a));}catch(e){return \"\";}}"
                + "function current(){if(c('currentPage')!=='true')T='';}"
                + "function tool(m,a){current();var r=c(m,a);return r?JSON.parse(r):null;}"
                + "var piano=null;if(" + "piano".equals(deviceId)
                + "&&window===window.top){"
                + "var subscribed=null;"
                + "piano=Object.freeze({subscribe:function(f){"
                + "if(subscribed)subscribed();"
                + "var active=true,timer;"
                + "function read(){if(!active)return;var frames=JSON.parse(c('pianoRead')||'[]');frames.forEach(f);}"
                + "function status(){if(!active)return;var s=c('pianoStatus');"
                // Navigation may detach the new page's early subscription. Only the current
                // listener can renew; a queued callback from a removed listener is inert.
                + "if(!s){f({type:'status',midiInOpen:false,midiWriteOpen:false});T='';if(c('pianoSubscribe')!=='true')return;s=c('pianoStatus');}"
                + "if(s)f(JSON.parse(s));}"
                + "function stop(){if(!active)return;active=false;clearInterval(timer);"
                + "window.removeEventListener('dayside:midiready',read);c('pianoUnsubscribe');subscribed=null;}"
                + "window.addEventListener('dayside:midiready',read);"
                + "if(c('pianoSubscribe')!=='true'){T='';window.removeEventListener('dayside:midiready',read);return null;}"
                + "subscribed=stop;timer=setInterval(status,1000);status();return stop;},"
                + "bluetoothState:function(){return tool('pianoBluetoothState');},"
                + "bluetoothCommand:function(action,body){return tool('pianoBluetoothCommand',JSON.stringify({action:action,body:body}));},"
                + "midiTap:function(){return tool('pianoMidiTap');},checkVolume:function(){return tool('pianoCheckVolume');},"
                + "wifi:function(){return tool('pianoWifi');},"
                // The echo check and the speaker link: loopback() reads the last result, probe() starts a
                // new one (true when started), speaker() is the speaker link's state.
                + "loopback:function(){return tool('pianoLoopback');},"
                + "probe:function(){current();return c('pianoProbe')==='true';},"
                + "speaker:function(){return tool('pianoSpeaker');},"
                // Long recordings of the room: 'status', 'start' or 'stop'.
                + "recorder:function(action){return tool('pianoRecorder',String(action));},"
                // The piano doctor: its latest verdict, a check or a fix on request (both answer at
                // once; doctor() shows the outcome), and the maintenance panel's log lines.
                + "doctor:function(){var r=c('pianoDoctor');return r?JSON.parse(r):null;},"
                + "checkDoctor:function(){return c('pianoDoctorCheck')==='true';},"
                // fixDoctor(from, confirm): from is null (the verdict picks the first rung) or L1, L1b, L2, L3, L4;
                // L4 also needs confirm true. True when the fix started, false when busy or refused.
                + "fixDoctor:function(from,confirm){return c('pianoDoctorFix',JSON.stringify({from:from||null,confirm:confirm===true}))==='true';},"
                + "maintenance:function(event,detail){return c('pianoMaintenance',JSON.stringify({event:event,detail:detail||{}}))==='true';},"
                + "send:function(bytes,inMs){return c('pianoSend',JSON.stringify({bytes:Array.from(bytes),inMs:inMs||0}))==='true';},"
                // The bridge's sequencer and recorder: playback and capture off the page's clock.
                + "seq:function(m,a){var r=c('pianoSeq',JSON.stringify({m:m,a:a||{}}));return r?JSON.parse(r):null;}});}"
                + ("portal".equals(deviceId) ? portalShim() : "")
                + "window.dayside=Object.freeze({"
                + ("portal".equals(deviceId) ? "portal:window===window.top?portal:null," : "")
                + ("piano".equals(deviceId) ? "get piano(){return /^\\/piano(?:\\/|$)/.test(location.pathname)?piano:null;}," : "")
                + "version:" + JSONObject.quote(version) + ","
                + "deviceId:" + JSONObject.quote(deviceId) + ","
                + "capabilities:function(){return c(\"capabilities\")||\"[]\";},"
                + "launch:function(j){return c(\"launch\",typeof j===\"string\"?j:JSON.stringify(j))===\"true\";},"
                + "screen:function(on){return c(\"screen\",on?\"true\":\"false\")===\"true\";},"
                + "restartApp:function(){c(\"restartApp\");},"
                + "reboot:function(){return c(\"reboot\")===\"true\";},"
                + "setBackMode:function(m){c(\"setBackMode\",m);},"
                + "volume:function(s){return c(\"volume\",s===undefined?3:s)||\"{}\";},"
                // Something happened in the page, so an idle kiosk window stays: a screen command came in,
                // a move began (on) or ended (on false), media is starting (IdleClose).
                + "activity:function(k,on){return c(\"activity\",JSON.stringify({kind:k,on:on!==false}))===\"true\";}"
                + (pinMedia ? ","
                        + "canPinMedia:function(){return c(\"canPinMedia\")===\"true\";},"
                        + "pinMedia:function(j){var r=c(\"pinMedia\",typeof j===\"string\"?j:JSON.stringify(j));"
                        + "try{var o=JSON.parse(r);if(o&&typeof o.accepted===\"boolean\")return o;}catch(e){}"
                        + "return {accepted:false,reason:\"refused\"};}" : "")
                // The answer comes as dayside:confirmed (OwnerConfirm).
                + (confirmOwner ? ",confirmOwner:function(j){current();"
                        + "return c(\"confirmOwner\",typeof j===\"string\"?j:JSON.stringify(j))===\"true\";}" : "")
                + "});"
                + "})();";
    }

    private static String portalShim() {
        return "function channel(kind,event){var previous=null;return function(f){"
                + "if(previous)previous();var active=true;"
                + "function attach(){if(active){current();c(kind+'Subscribe');}}"
                + "function read(){if(!active)return;var r=c(kind+'Read');if(r)JSON.parse(r).forEach(f);}"
                + "function stop(){if(!active)return;active=false;clearInterval(timer);"
                + "window.removeEventListener(event,read);c(kind+'Unsubscribe');previous=null;}"
                + "window.addEventListener(event,read);previous=stop;attach();var timer=setInterval(attach,1000);return stop;};}"
                + "var portal=Object.freeze({subscribeVolume:channel('portalVolume','dayside:portalvolumeready'),"
                + "subscribeKeyboard:channel('portalKeyboard','dayside:portalkeyboardready')});";
    }

    /** Dispatches dayside:<name> on window. detailJson must be a JSON object's text. */
    static String event(String name, String detailJson) {
        if (name == null || !name.matches("[a-z]+")) throw new IllegalArgumentException("bad event name");
        String detail = detailJson.replace("\u2028", "\\u2028").replace("\u2029", "\\u2029");
        return "window.dispatchEvent(new CustomEvent(" + JSONObject.quote("dayside:" + name) + ",{detail:" + detail + "}));";
    }
}
