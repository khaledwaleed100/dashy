package dev.laptopdashboard.app.link;

import static org.junit.Assert.*;

import org.junit.Test;

public class LinkModeTest {

    // Android's numbers for the two modes, written out so a slip in the choice can't agree with itself
    private static final int HIGH_PERF = 3, LOW_LATENCY = 4;

    @Test
    public void highPerformanceBelowAndroid10() {
        assertEquals(HIGH_PERF, LinkMode.forApi(24));
        assertEquals(HIGH_PERF, LinkMode.forApi(28));
    }

    @Test
    public void lowLatencyFromAndroid10() {
        assertEquals(LOW_LATENCY, LinkMode.forApi(29));
        assertEquals(LOW_LATENCY, LinkMode.forApi(36));
    }
}
