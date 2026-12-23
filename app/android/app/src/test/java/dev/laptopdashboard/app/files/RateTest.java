package dev.laptopdashboard.app.files;

import static org.junit.Assert.*;

import org.junit.Test;

public class RateTest {

    @Test
    public void overTheLastFiveSecondsOnceTwoAreKnown() {
        Rate r = new Rate();
        r.add(0, 0);
        r.add(1000, 100);
        assertNull(r.perSecond(1000));
        r.add(2000, 200);
        assertEquals(Long.valueOf(100), r.perSecond(2000));
        for (int s = 3; s <= 10; s++) r.add(s * 1000L, 200 + (s - 2) * 1000L);
        assertEquals(Long.valueOf(1000), r.perSecond(10_000));
        assertEquals(Long.valueOf(0), r.perSecond(20_000));
    }
}
