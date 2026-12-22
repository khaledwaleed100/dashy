package dev.laptopdashboard.app.watch;

/** How long to wait before trying the laptop again: soon at first, then every 15 minutes. */
final class Retry {

    static final long LONGEST = 15 * 60_000;
    private static final long[] WAITS = { 5_000, 30_000, 2 * 60_000, LONGEST };

    private int tries;

    long next() {
        return WAITS[Math.min(tries++, WAITS.length - 1)];
    }

    void reset() {
        tries = 0;
    }
}
