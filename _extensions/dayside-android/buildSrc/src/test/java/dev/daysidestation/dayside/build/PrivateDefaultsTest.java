package dev.daysidestation.dayside.build;

import static org.junit.Assert.*;

import org.junit.Test;

import java.util.Arrays;
import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.Map;

public class PrivateDefaultsTest {
    private static DeviceSpec tablet(Map<String, Object> defaults) {
        return new DeviceSpec("tablet", "com.example.tablet", 29, 33, Collections.emptyList(),
                8780, 8781, 1, "0.1", Arrays.asList("native-home"), defaults,
                Collections.emptyList(), Collections.emptyList(), "lan", "");
    }

    @Test public void theParentSecretMayOnlyNameAPlaceholder() {
        Map<String, Object> d = new LinkedHashMap<>();
        d.put("home.parentTotp", "{tablet_totp_secret}");
        assertTrue(PrivateDefaults.failures(tablet(d), d).isEmpty());
        d.put("home.parentTotp", "{tablet_totp_secret?}");
        assertTrue(PrivateDefaults.failures(tablet(d), d).isEmpty());
    }

    @Test public void aLiteralSecretFailsTheBuildWithoutBeingQuoted() {
        Map<String, Object> d = new LinkedHashMap<>();
        d.put("home.parentTotp", "JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP");
        java.util.List<String> f = PrivateDefaults.failures(tablet(d), d);
        assertEquals(1, f.size());
        assertFalse(f.get(0).contains("JBSWY3DP"));
        d.put("home.parentTotp", "x{tablet_totp_secret}");
        assertEquals(1, PrivateDefaults.failures(tablet(d), d).size());
    }

    @Test public void aDeviceWithoutTheKeyPasses() {
        assertTrue(PrivateDefaults.failures(tablet(Collections.emptyMap()), Collections.emptyMap()).isEmpty());
    }
}
