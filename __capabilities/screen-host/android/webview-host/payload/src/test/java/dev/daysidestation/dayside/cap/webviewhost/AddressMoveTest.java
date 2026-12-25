package dev.daysidestation.dayside.cap.webviewhost;

import static org.junit.Assert.*;

import java.io.File;
import java.nio.file.Files;
import org.junit.Rule;
import org.junit.Test;
import org.junit.rules.TemporaryFolder;

public class AddressMoveTest {
    @Rule public TemporaryFolder dir = new TemporaryFolder();
    private static final String OLD = "https://old.test/screen/den", NEW = "https://new.test/screen/den";

    @Test public void aPageAtTheOldAddressOpensAtTheNewOne() {
        assertEquals("https://new.test/piano?a=https://old.test/#b", AddressMove.now("https://old.test/piano?a=https://old.test/#b", OLD, NEW));
        assertEquals("https://new.test", AddressMove.now("https://OLD.test:443", OLD, NEW));
        assertEquals("https://new.test?x=1", AddressMove.now("https://old.test?x=1", OLD, NEW));
    }

    @Test public void everythingElseIsLeftAlone() {
        for (String url : new String[] { "https://other.test/a", "https://old.test.evil.test/a", "http://old.test/a", "https://old.test@evil.test/", "about:blank", "" })
            assertEquals(url, AddressMove.now(url, OLD, NEW));
        assertNull(AddressMove.now(null, OLD, NEW));
        assertEquals(OLD, AddressMove.now(OLD, "", NEW));
        assertEquals(OLD, AddressMove.now(OLD, OLD, OLD));
    }

    @Test public void theCopyIsMadeOncePerMove() throws Exception {
        assertNull(AddressMove.record("", NEW));
        assertNull(AddressMove.record("https://new.test/other", NEW));
        String record = AddressMove.record(OLD, NEW);
        File file = new File(dir.getRoot(), "move.txt");
        assertFalse(AddressMove.done(file, record));
        Files.write(file.toPath(), record.getBytes());
        assertTrue(AddressMove.done(file, record));
        assertFalse(AddressMove.done(file, AddressMove.record(NEW, OLD)));
    }
}
