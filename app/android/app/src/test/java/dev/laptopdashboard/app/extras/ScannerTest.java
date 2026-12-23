package dev.laptopdashboard.app.extras;

import static org.junit.Assert.*;

import java.io.File;
import java.nio.file.Files;
import java.util.Calendar;
import org.junit.Test;

public class ScannerTest {

    @Test
    public void namesAScanByItsTime() {
        Calendar c = Calendar.getInstance();
        c.set(2026, Calendar.DECEMBER, 23, 14, 5);
        assertEquals("Scan 2026-12-23 14.05.pdf", Scanner.name(c.getTimeInMillis()));
    }

    @Test
    public void removesOnlyScansOlderThanADay() throws Exception {
        File dir = Files.createTempDirectory("scans").toFile();
        File old = new File(dir, "1/a.pdf"), fresh = new File(dir, "2/b.pdf");
        for (File f : new File[] { old, fresh }) {
            assertTrue(f.getParentFile().mkdirs() && f.createNewFile());
        }
        long now = System.currentTimeMillis();
        assertTrue(old.setLastModified(now - 25 * 3_600_000L));
        Scanner.cleanOld(dir, now);
        assertFalse(old.getParentFile().exists());
        assertTrue(fresh.exists());
        Scanner.cleanOld(new File(dir, "missing"), now);
    }
}
