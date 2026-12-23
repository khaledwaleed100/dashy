package dev.laptopdashboard.app.extras;

import static org.junit.Assert.*;

import java.util.ArrayList;
import java.util.List;
import org.junit.Test;

public class RingerTest {

    private static final class Phone implements Ringer.Device {
        int volume = 3;
        Integer kept;
        boolean diskFull;
        final List<String> log = new ArrayList<>();

        @Override public int volume() { return volume; }
        @Override public int maxVolume() { return 15; }
        @Override public void setVolume(int v) { volume = v; log.add("volume " + v); }
        @Override public Integer kept() { return kept; }
        @Override public boolean keep(Integer v) { if (diskFull) return false; kept = v; return true; }
        @Override public void start(String id, int seconds) { log.add("start " + id); }
        @Override public void stop() { log.add("stop"); }
    }

    private final Phone phone = new Phone();
    private final Ringer.Machine ringer = new Ringer.Machine(phone);

    private void expect(String... what) {
        assertEquals(java.util.Arrays.asList(what), phone.log);
        phone.log.clear();
    }

    @Test
    public void ringsAtFullVolumeAndPutsItBackOnce() {
        ringer.ring("a", 60, 1000);
        expect("volume 15", "start a");
        ringer.stop("a");
        expect("stop", "volume 3");
        ringer.stop("a");
        ringer.tick(999_999);
        ringer.recover();
        expect("stop"); // recover clears a leftover notification, the volume stays as it is
        assertNull(phone.kept);
    }

    @Test
    public void endsByItselfAfterTheTime() {
        ringer.ring("a", 60, 1000);
        phone.log.clear();
        ringer.tick(60_999);
        expect();
        ringer.tick(61_000);
        expect("stop", "volume 3");
    }

    @Test
    public void aRepeatDoesNothingAndAnotherRingKeepsTheFirstVolume() {
        ringer.ring("a", 60, 0);
        phone.log.clear();
        ringer.ring("a", 60, 50_000);
        expect();
        ringer.ring("b", 60, 50_000);
        expect("volume 15", "start b");
        ringer.stop("a");
        expect();
        ringer.tick(60_000);
        expect();
        ringer.stop("b");
        expect("stop", "volume 3");
        ringer.ring("b", 60, 70_000);
        expect();
    }

    @Test
    public void foundStopsItAndSaysSoOnce() {
        ringer.ring("a", 60, 0);
        phone.log.clear();
        assertFalse(ringer.found("old"));
        assertTrue(ringer.found("a"));
        expect("stop", "volume 3");
    }

    @Test
    public void theVolumeComesBackAfterTheAppWasEnded() {
        ringer.ring("a", 60, 0);
        phone.log.clear();
        Ringer.Machine next = new Ringer.Machine(phone);
        next.recover();
        expect("stop", "volume 3");
        assertNull(phone.kept);
        next.recover();
        expect("stop");
    }

    @Test
    public void foundAfterTheAppWasEndedStillReachesTheLaptop() {
        ringer.ring("a", 60, 0);
        phone.log.clear();
        assertTrue(new Ringer.Machine(phone).found("a"));
        expect("stop", "volume 3");
    }

    @Test
    public void neverRaisesAVolumeItCannotPutBack() {
        phone.diskFull = true;
        ringer.ring("a", 60, 0);
        expect("start a");
    }
}
