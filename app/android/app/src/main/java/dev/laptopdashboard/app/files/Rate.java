package dev.laptopdashboard.app.files;

import java.util.ArrayDeque;

/** Bytes a second over the last five seconds. */
final class Rate {

    private final ArrayDeque<long[]> seen = new ArrayDeque<>(); // time, bytes so far

    void add(long now, long bytes) {
        long[] last = seen.peekLast();
        if (last != null && now - last[0] < 250) return; // a few a second are plenty
        seen.add(new long[] { now, bytes });
        trim(now);
    }

    private void trim(long now) {
        while (seen.size() > 1) {
            long[] first = seen.removeFirst();
            if (seen.peekFirst()[0] > now - 5000) {
                seen.addFirst(first); // the one just before the window is where it is measured from
                return;
            }
        }
    }

    /** null until two seconds are known. */
    Long perSecond(long now) {
        trim(now);
        long[] first = seen.peekFirst(), last = seen.peekLast();
        if (first == null || now - first[0] < 2000) return null;
        return (last[1] - first[1]) * 1000 / (now - first[0]);
    }
}
