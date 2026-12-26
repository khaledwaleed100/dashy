package dev.laptopdashboard.app.watch;

import static org.junit.Assert.*;

import java.io.File;
import java.io.FileOutputStream;
import java.nio.charset.StandardCharsets;
import org.junit.Before;
import org.junit.Rule;
import org.junit.Test;
import org.junit.rules.TemporaryFolder;

public class WatchConfigTest {

    @Rule
    public TemporaryFolder dir = new TemporaryFolder();

    private static final String SECRET = "0123456789ab:" + String.join("", java.util.Collections.nCopies(64, "5"));
    private static final String ONE = "0123456789ab:" + String.join("", java.util.Collections.nCopies(64, "1"));
    private static final String TWO = "0123456789ab:" + String.join("", java.util.Collections.nCopies(64, "2"));
    private static final String ZERO = "0123456789ab:" + String.join("", java.util.Collections.nCopies(64, "0"));

    private File file;

    @Before
    public void setUp() {
        file = new File(dir.getRoot(), "watch.json");
    }

    private void write(String s) throws Exception {
        try (FileOutputStream out = new FileOutputStream(file)) { out.write(s.getBytes(StandardCharsets.UTF_8)); }
    }

    @Test
    public void nothingSavedMeansOff() {
        WatchConfig c = WatchConfig.load(file);
        assertFalse(c.on);
        assertFalse(c.refused);
        assertNull(c.last);
    }

    @Test
    public void roundTrips() throws Exception {
        WatchConfig.begin(file, "ws://192.168.1.5:8787", SECRET, "Zoë's \"laptop\"");
        assertTrue(WatchConfig.sawAlert(file, SECRET, 1797000000123L));
        WatchConfig c = WatchConfig.load(file);
        assertTrue(c.on);
        assertEquals("ws://192.168.1.5:8787", c.url);
        assertEquals(SECRET, c.token);
        assertEquals("Zoë's \"laptop\"", c.name);
        assertEquals(Long.valueOf(1797000000123L), c.last);
        assertTrue(c.seen.contains(1797000000123L));
        assertTrue(c.device.length() >= 16 && c.device.length() <= 64);
        assertFalse(new File(file.getPath() + ".tmp").exists());
    }

    @Test
    public void theDeviceIdIsMadeOnceAndSurvivesTurningOff() throws Exception {
        WatchConfig.begin(file, "ws://a:1", ONE, "");
        String device = WatchConfig.load(file).device;
        WatchConfig.erase(file);
        assertEquals(device, WatchConfig.load(file).device);
        WatchConfig.begin(file, "ws://b:1", TWO, "");
        assertEquals(device, WatchConfig.load(file).device);
    }

    @Test
    public void damagedFilesAreIgnored() throws Exception {
        for (String s : new String[] { "", "{", "[]", "null", "\u0000\u0000", "{\"on\":true}", "{\"on\":true,\"url\":5,\"token\":\"t\",\"device\":\"d\"}", "{\"on\":\"yes\",\"url\":\"ws://a\",\"token\":\"t\"}" }) {
            write(s);
            assertFalse(s, WatchConfig.load(file).on);
        }
        WatchConfig.begin(file, "ws://a:1", ONE, "n");
        assertTrue(WatchConfig.load(file).on);
        assertFalse(WatchConfig.load(file).device.isEmpty());
    }

    @Test
    public void anotherLaptopForgetsWhatWasSeen() throws Exception {
        WatchConfig.begin(file, "ws://a:1", ONE, "A");
        WatchConfig.sawAlert(file, ONE, 9);
        WatchConfig.begin(file, "ws://a:1", TWO, "B");
        WatchConfig c = WatchConfig.load(file);
        assertNull(c.last);
        assertTrue(c.seen.isEmpty());
    }

    @Test
    public void theSameLaptopAtANewAddressKeepsWhatWasSeen() throws Exception {
        WatchConfig.begin(file, "ws://a:1", ONE, "A");
        WatchConfig.sawAlert(file, ONE, 9);
        WatchConfig.begin(file, "ws://b:1", ONE, "A");
        assertEquals(Long.valueOf(9), WatchConfig.load(file).last);
        assertEquals("ws://b:1", WatchConfig.load(file).url);
    }

    @Test
    public void afterTheFirstConnectionTheNextOneAsksForMissedAlerts() throws Exception {
        WatchConfig.begin(file, "ws://a:1", ONE, "A");
        WatchConfig.connected(file, ZERO);
        assertNull(WatchConfig.load(file).last);
        WatchConfig.connected(file, ONE);
        assertEquals(Long.valueOf(0), WatchConfig.load(file).last);
        WatchConfig.sawAlert(file, ONE, 9);
        WatchConfig.connected(file, ONE);
        assertEquals(Long.valueOf(9), WatchConfig.load(file).last);
        WatchConfig.erase(file);
        WatchConfig.connected(file, ONE);
        assertFalse(WatchConfig.load(file).on);
    }

    @Test
    public void lastFollowsTheLaptopEvenDownwards() throws Exception {
        WatchConfig.begin(file, "ws://a:1", ONE, "A");
        WatchConfig.sawAlert(file, ONE, 9);
        WatchConfig.sawAlert(file, ONE, 4);
        assertEquals(Long.valueOf(4), WatchConfig.load(file).last);
    }

    @Test
    public void erasingRemovesAddressAndCode() throws Exception {
        WatchConfig.begin(file, "ws://192.168.1.5:8787", SECRET, "A");
        WatchConfig.sawAlert(file, SECRET, 9);
        WatchConfig.erase(file);
        WatchConfig c = WatchConfig.load(file);
        assertFalse(c.on);
        assertNull(c.last);
        String raw = new String(java.nio.file.Files.readAllBytes(file.toPath()), StandardCharsets.UTF_8);
        assertFalse(raw.contains(SECRET) || raw.contains("192.168"));
    }

    @Test
    public void aLateAlertCannotBringBackAnErasedOrOtherPairing() throws Exception {
        WatchConfig.begin(file, "ws://a:1", ONE, "A");
        WatchConfig.erase(file);
        assertFalse(WatchConfig.sawAlert(file, ONE, 9));
        assertFalse(WatchConfig.load(file).on);
        WatchConfig.begin(file, "ws://a:1", TWO, "B");
        assertFalse(WatchConfig.sawAlert(file, ONE, 9));
        assertNull(WatchConfig.load(file).last);
    }

    @Test
    public void refusedErasesTheCodeUntilTheNextStart() throws Exception {
        WatchConfig.begin(file, "ws://a:1", ONE, "A");
        assertFalse("an old connection must not switch off a new pairing", WatchConfig.refuse(file, ZERO));
        assertTrue(WatchConfig.load(file).on);
        assertTrue(WatchConfig.refuse(file, ONE));
        WatchConfig c = WatchConfig.load(file);
        assertTrue(c.refused);
        assertFalse(c.on);
        assertEquals("", c.token);
        WatchConfig.begin(file, "ws://a:1", TWO, "A");
        assertFalse(WatchConfig.load(file).refused);
    }

    @Test
    public void onlyLocalWebSocketAddressesAreAccepted() {
        assertTrue(WatchConfig.valid("ws://192.168.1.5:8787", ONE));
        assertFalse(WatchConfig.valid("http://192.168.1.5:8787", ONE));
        assertFalse(WatchConfig.valid("ws://", ONE));
        assertFalse(WatchConfig.valid("ws://a:1", ""));
        assertFalse("a code from before encryption", WatchConfig.valid("ws://a:1", "s3cret"));
        assertFalse(WatchConfig.valid(null, ONE));
        assertFalse(WatchConfig.valid("ws://a:1", null));
    }

    @Test
    public void neverPrintsTheAddressOrCode() throws Exception {
        WatchConfig.begin(file, "ws://192.168.1.5:8787", SECRET, "A");
        String s = WatchConfig.load(file).toString();
        assertFalse(s.contains(SECRET) || s.contains("192.168"));
    }

    /** Something in the way of the temporary file: nothing can be written. */
    private void blockWriting() throws Exception {
        File tmp = new File(file.getPath() + ".tmp");
        assertTrue(tmp.mkdir() && new File(tmp, "x").createNewFile());
    }

    @Test
    public void whenNothingCanBeWrittenTurningOffDeletesTheFile() throws Exception {
        WatchConfig.begin(file, "ws://a:1", ONE, "A");
        blockWriting();
        WatchConfig.erase(file);
        assertFalse(file.exists());
        assertFalse(WatchConfig.load(file).on);
    }

    @Test
    public void whenNothingCanBeWrittenARefusalStillTurnsAlertsOff() throws Exception {
        WatchConfig.begin(file, "ws://a:1", ONE, "A");
        blockWriting();
        assertTrue(WatchConfig.refuse(file, ONE));
        assertFalse(WatchConfig.load(file).on);
    }

    @Test
    public void turningOffSaysWhenEvenDeletingFails() throws Exception {
        assertTrue(file.mkdir() && new File(file, "x").createNewFile());
        try {
            WatchConfig.erase(file);
            fail("should have failed");
        } catch (java.io.IOException expected) {
            assertFalse("no half-written copy stays behind", new File(file.getPath() + ".tmp").exists());
        }
    }
}
