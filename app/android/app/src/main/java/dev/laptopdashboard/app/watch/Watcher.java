package dev.laptopdashboard.app.watch;

import java.util.LinkedHashSet;
import java.util.Set;

/**
 * Every decision of the background service, without Android: when to connect, when to wait and what to show.
 * One thread. Times are milliseconds on a clock that keeps running while the phone sleeps.
 */
final class Watcher {

    enum State { OFF, CONNECTING, WATCHING, UNREACHABLE, OLD_LAPTOP, REFUSED }

    interface Out {
        /** Connect over this network; news about it comes back with the same conn. */
        void open(int conn, long net);

        void close();

        /** The laptop accepted us. */
        void watching();

        void show(Protocol.Alert alert);
    }

    static final long NEVER = Long.MAX_VALUE;
    static final long CONNECT_LIMIT = 30_000; // from dialling to ready
    private static final long SILENCE = 7 * 60_000; // the laptop says something every 2 minutes
    private static final long GRACE = 2 * 60_000; // a Wi-Fi blip is not worth mentioning
    private static final long HOLD = Retry.LONGEST;

    private enum Link { NONE, OPENING, READY }

    private final Protocol.Seen seen;
    private final Out out;
    private final Retry retry = new Retry();
    private final Set<Long> nets = new LinkedHashSet<>(); // the Wi-Fi and Ethernet networks there are now
    private boolean running, refused, oldLaptop;
    private Link link = Link.NONE;
    private int conn;
    private long net; // the one conn uses
    private long giveUpAt = NEVER; // while there is a link: when it counts as dead
    private long tryAt = NEVER; // while there is none
    private boolean hold; // the laptop asked for quiet: tryAt counts even when Wi-Fi comes back
    private long downSince;

    Watcher(Protocol.Seen seen, Out out) {
        this.seen = seen;
        this.out = out;
    }

    void start(long now) {
        running = true;
        downSince = now;
        connect(now);
    }

    void stop() {
        running = false;
        drop();
    }

    /** The user is here (opened the app, or turned alerts on again): don't keep them waiting. */
    void retryNow(long now) {
        if (hold && !oldLaptop && now < tryAt) return; // the laptop asked for quiet; an old one may just have been updated
        hold = false;
        retry.reset();
        connect(now);
    }

    void networkUp(long id, long now) {
        if (!nets.add(id) || link != Link.NONE) return;
        retry.reset();
        connect(now);
    }

    void networkLost(long id, long now) {
        nets.remove(id);
        if (link == Link.NONE || net != id) return;
        drop();
        lost(now);
        retry.reset();
        connect(now);
    }

    void ready(int c, boolean canWatch, long now) {
        if (c != conn || link != Link.OPENING) return;
        refused = false;
        oldLaptop = !canWatch;
        if (oldLaptop) {
            drop();
            holdOff(now);
            return;
        }
        link = Link.READY;
        giveUpAt = now + SILENCE;
        downSince = NEVER;
        retry.reset();
        out.watching();
    }

    void heard(int c, long now) {
        if (c == conn && link == Link.READY) giveUpAt = now + SILENCE;
    }

    /** Whether something pushed on connection c is to be acted on. */
    boolean accepts(int c, long now) {
        if (c != conn || link != Link.READY) return false;
        heard(c, now);
        return true;
    }

    void alert(int c, Protocol.Alert a, long now) {
        if (c != conn || link != Link.READY) return;
        heard(c, now);
        if (seen.add(a.id)) out.show(a);
    }

    void closed(int c, int code, String reason, long now) {
        if (c != conn || link == Link.NONE) return;
        if (code == 1008 && "unauthorized".equals(reason)) {
            // Anyone on a network can say this before proving anything: never stop for it, only slow down.
            drop();
            lost(now);
            refused = true;
            tryAt = now + Retry.LONGEST;
        } else if (code == 1013 || (code == 1000 && "replaced".equals(reason))) {
            drop();
            lost(now);
            holdOff(now);
        } else {
            failed(c, now);
        }
    }

    void failed(int c, long now) {
        if (c != conn || link == Link.NONE) return;
        if (link == Link.OPENING && nets.remove(net)) nets.add(net); // to the back: another network gets the next turn
        drop();
        lost(now);
        tryAt = now + retry.next();
    }

    /** Time has passed. Safe to call at any moment. */
    void tick(long now) {
        if (link != Link.NONE) {
            if (now >= giveUpAt) failed(conn, now);
        } else if (now >= tryAt) {
            connect(now);
        }
    }

    /** When tick() is next needed, even if the phone has to wake up for it. */
    long wakeAt() {
        if (!running) return NEVER;
        return link != Link.NONE ? giveUpAt : nets.isEmpty() ? NEVER : tryAt;
    }

    /** When state() will change by itself; only worth knowing while someone may be looking. */
    long changeAt(long now) {
        return running && !oldLaptop && downSince != NEVER && now < downSince + GRACE ? downSince + GRACE : NEVER;
    }

    State state(long now) {
        if (!running) return State.OFF;
        if (link == Link.READY) return State.WATCHING;
        if (refused) return State.REFUSED;
        if (oldLaptop) return State.OLD_LAPTOP;
        return now >= downSince + GRACE ? State.UNREACHABLE : State.CONNECTING;
    }

    private void connect(long now) {
        if (!running || link != Link.NONE || nets.isEmpty() || (hold && now < tryAt)) return;
        hold = false;
        tryAt = NEVER;
        link = Link.OPENING;
        giveUpAt = now + CONNECT_LIMIT;
        net = nets.iterator().next();
        out.open(++conn, net);
    }

    private void drop() {
        if (link == Link.NONE) return;
        link = Link.NONE;
        giveUpAt = NEVER;
        out.close();
    }

    private void lost(long now) {
        oldLaptop = false;
        if (downSince == NEVER) downSince = now;
    }

    private void holdOff(long now) {
        hold = true;
        tryAt = now + HOLD;
    }
}
