package dev.laptopdashboard.app.watch;

import static org.junit.Assert.*;

import org.junit.Test;

public class RetryTest {

    @Test
    public void waitsLongerEachTimeThenStaysAtFifteenMinutes() {
        Retry r = new Retry();
        assertEquals(5_000, r.next());
        assertEquals(30_000, r.next());
        assertEquals(120_000, r.next());
        assertEquals(900_000, r.next());
        assertEquals(900_000, r.next());
    }

    @Test
    public void resetStartsAgainAtFiveSeconds() {
        Retry r = new Retry();
        r.next();
        r.next();
        r.reset();
        assertEquals(5_000, r.next());
    }
}
