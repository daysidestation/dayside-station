package dev.daysidestation.dayside.shell;
import org.junit.Test;
import static org.junit.Assert.*;
import org.json.JSONObject;
import java.security.*;
import java.util.Base64;

public class StationSessionTest {
    @Test public void takesOnlyAPairingMadeForItsOwnName() {
        assertTrue(StationSession.names("screen.den-tv", "den-tv"));
        assertTrue(StationSession.names("screen.den-tv.12", "den-tv"));
        for (String other : new String[]{"screen.den", "screen.den-tv2", "screen.den-tv.x", "den-tv", ""}) {
            assertFalse(StationSession.names(other, "den-tv"));
        }
    }

    @Test public void signsOnlyFreshBoundChallengesAndLimitsCookie() throws Exception {
        KeyPairGenerator gen = KeyPairGenerator.getInstance("EC");
        gen.initialize(256);
        KeyPair pair = gen.generateKeyPair();
        JSONObject identity = new JSONObject().put("householdId","home").put("credentialId","screen").put("version",2);
        String challenge = "dayside.station.session.v1~home~screen~2~61000~nonce";
        // Server issued a 60-second challenge while the device clock trailed by five seconds.
        StationSession.sign(identity, challenge.replace("61000", "66000"), 1000, pair.getPrivate());
        Signature verify = Signature.getInstance("SHA256withECDSA");
        verify.initVerify(pair.getPublic());
        verify.update(challenge.getBytes("UTF-8"));
        assertTrue(verify.verify(Base64.getDecoder().decode(StationSession.sign(identity,challenge,1000,pair.getPrivate()))));
        // An administrator changed its areas: a new version of the same screen.
        StationSession.sign(identity, challenge.replace("~2~","~3~"), 1000, pair.getPrivate());
        for (String bad : new String[]{challenge.replace("home","away"),challenge.replace("screen","other"),
                challenge.replace("~2~","~"),challenge.replace("~2~","~x~"),challenge.replace("61000","999"),challenge.replace("61000","92000"),"unrelated"}) {
            try { StationSession.sign(identity,bad,1000,pair.getPrivate()); fail(); }
            catch (SecurityException expected) {}
        }
        assertEquals("__Host-dayside_station=dss1~abc; Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age=60",
                StationSession.cookie("dss1~abc",61000,1000));
    }
}
