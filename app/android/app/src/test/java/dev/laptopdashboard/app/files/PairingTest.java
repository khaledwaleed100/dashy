package dev.laptopdashboard.app.files;

import static org.junit.Assert.*;

import java.io.File;
import java.io.FileOutputStream;
import org.junit.Rule;
import org.junit.Test;
import org.junit.rules.TemporaryFolder;

public class PairingTest {

    @Rule public final TemporaryFolder tmp = new TemporaryFolder();

    private static final String CODE = "0123456789ab:" + String.join("", java.util.Collections.nCopies(64, "c"));

    @Test
    public void savesLoadsAndForgets() throws Exception {
        File f = new File(tmp.getRoot(), "files.json");
        assertFalse(Pairing.load(f).paired());
        Pairing.save(f, "ws://192.168.1.2:8765", CODE, "LAPTOP");
        Pairing p = Pairing.load(f);
        assertTrue(p.paired());
        assertEquals("LAPTOP", p.name);
        assertEquals(CODE, p.token);
        assertFalse(p.device.isEmpty());
        assertFalse(p.toString().contains(CODE));
        assertFalse(p.toString().contains("192.168"));
        Pairing.clear(f);
        assertFalse(Pairing.load(f).paired());
        assertEquals(p.device, Pairing.load(f).device);
    }

    @Test
    public void aDamagedFileMeansNotPaired() throws Exception {
        File f = tmp.newFile();
        try (FileOutputStream out = new FileOutputStream(f)) {
            out.write("{\"url\":5".getBytes());
        }
        assertFalse(Pairing.load(f).paired());
        assertThrows(java.io.IOException.class, () -> Pairing.save(f, "http://x", "t", "n"));
    }
}
