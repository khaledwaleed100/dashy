package dev.laptopdashboard.app.watch;

import static org.junit.Assert.*;

import java.util.ArrayList;
import java.util.List;
import org.junit.Before;
import org.junit.Test;

public class WatcherTest {

    private static final long SEC = 1000, MIN = 60 * SEC, WIFI = 7, LAN = 8;

    private final List<String> log = new ArrayList<>();
    private long now = 1_000_000;
    private int conn;
    private Watcher w;

    @Before
    public void setUp() {
        w = make(new Protocol.Seen());
    }

    private Watcher make(Protocol.Seen seen) {
        return new Watcher(seen, new Watcher.Out() {
            @Override public void open(int c, long net) { conn = c; log.add("open " + net); }
            @Override public void close() { log.add("close"); }
            @Override public void watching() { log.add("watching"); }
            @Override public void show(Protocol.Alert a) { log.add("show " + a.id); }
        });
    }

    private static Protocol.Alert alert(long id) {
        return new Protocol.Alert(id, 0, "hot", "Laptop is hot", "");
    }

    private void expect(String... what) {
        assertEquals(java.util.Arrays.asList(what), log);
        log.clear();
    }

    private void startOnWifi() {
        w.start(now);
        w.networkUp(WIFI, now);
        expect("open 7");
    }

    private void watching() {
        startOnWifi();
        w.ready(conn, true, now);
        assertEquals(Watcher.State.WATCHING, w.state(now));
        expect("watching");
    }

    /** Fails the attempt and checks it is tried again after exactly this long. */
    private void failsThenRetriesAfter(long wait) {
        w.failed(conn, now);
        expect("close");
        assertEquals(now + wait, w.wakeAt());
        now += wait - 1;
        w.tick(now);
        expect();
        now += 1;
        w.tick(now);
        expect("open 7");
    }

    @Test
    public void withoutWifiItWaitsAndNeverWakes() {
        w.start(now);
        expect();
        assertEquals(Watcher.State.CONNECTING, w.state(now));
        assertEquals(Watcher.NEVER, w.wakeAt());
        now += 5 * 60 * MIN;
        w.tick(now);
        expect();
        assertEquals(Watcher.State.UNREACHABLE, w.state(now));
        w.networkUp(WIFI, now);
        expect("open 7");
    }

    @Test
    public void retriesFiveThirtyTwoFifteen() {
        startOnWifi();
        failsThenRetriesAfter(5 * SEC);
        failsThenRetriesAfter(30 * SEC);
        failsThenRetriesAfter(2 * MIN);
        failsThenRetriesAfter(15 * MIN);
        failsThenRetriesAfter(15 * MIN);
        w.ready(conn, true, now);
        expect("watching");
        failsThenRetriesAfter(5 * SEC);
    }

    @Test
    public void wifiComingBackConnectsAtOnceAndStartsTheWaitsAgain() {
        startOnWifi();
        failsThenRetriesAfter(5 * SEC);
        failsThenRetriesAfter(30 * SEC);
        w.networkLost(WIFI, now);
        expect("close");
        assertEquals(Watcher.NEVER, w.wakeAt());
        now += MIN;
        w.networkUp(WIFI, now);
        expect("open 7");
        failsThenRetriesAfter(5 * SEC);
    }

    @Test
    public void losingTheUsedNetworkMovesToTheOther() {
        watching();
        w.networkUp(LAN, now);
        w.networkUp(WIFI, now);
        expect();
        w.networkLost(LAN, now);
        expect();
        w.networkUp(LAN, now);
        w.networkLost(WIFI, now);
        expect("close", "open 8");
    }

    @Test
    public void silenceForSevenMinutesReconnects() {
        watching();
        now += 6 * MIN;
        w.heard(conn, now);
        assertEquals(now + 7 * MIN, w.wakeAt());
        now += 7 * MIN - 1;
        w.tick(now);
        expect();
        now += 1;
        w.tick(now);
        expect("close");
        assertEquals(now + 5 * SEC, w.wakeAt());
    }

    @Test
    public void anAttemptThatHangsIsGivenUp() {
        startOnWifi();
        now += Watcher.CONNECT_LIMIT;
        w.tick(now);
        expect("close");
        assertEquals(now + 5 * SEC, w.wakeAt());
    }

    @Test
    public void unreachableIsOnlySaidAfterTwoMinutes() {
        watching();
        w.failed(conn, now);
        assertEquals(Watcher.State.CONNECTING, w.state(now + 2 * MIN - 1));
        assertEquals(now + 2 * MIN, w.changeAt(now));
        assertEquals(Watcher.State.UNREACHABLE, w.state(now + 2 * MIN));
        assertEquals(Watcher.NEVER, w.changeAt(now + 2 * MIN));
        now += 5 * SEC;
        w.tick(now);
        w.ready(conn, true, now);
        assertEquals(Watcher.State.WATCHING, w.state(now + 10 * MIN));
        assertEquals(Watcher.NEVER, w.changeAt(now));
    }

    @Test
    public void failedRetriesDoNotRestartTheTwoMinutes() {
        watching();
        long lost = now;
        w.failed(conn, now);
        now += 5 * SEC;
        w.tick(now);
        w.failed(conn, now);
        assertEquals(Watcher.State.UNREACHABLE, w.state(lost + 2 * MIN));
    }

    @Test
    public void eachAlertIsShownOnceByIdNotByOrder() {
        watching();
        w.alert(conn, alert(10), now);
        w.alert(conn, alert(10), now);
        w.alert(conn, alert(4), now);
        expect("show 10", "show 4");
        w.failed(conn, now);
        now += 5 * SEC;
        w.tick(now);
        w.ready(conn, true, now);
        w.alert(conn, alert(4), now);
        w.alert(conn, alert(11), now);
        expect("close", "open 7", "watching", "show 11");
    }

    @Test
    public void alertsSeenBeforeARestartAreNotRepeated() {
        Protocol.Seen seen = new Protocol.Seen();
        seen.add(10);
        w = make(seen);
        watching();
        w.alert(conn, alert(10), now);
        expect();
    }

    @Test
    public void anAlertCountsAsASignOfLife() {
        watching();
        now += 5 * MIN;
        w.alert(conn, alert(1), now);
        assertEquals(now + 7 * MIN, w.wakeAt());
    }

    @Test
    public void nothingIsShownBeforeReady() {
        startOnWifi();
        w.alert(conn, alert(1), now);
        expect();
    }

    @Test
    // Anyone on a network can say "unauthorized" before proving anything, so it never turns alerts off.
    public void refusedKeepsTryingSlowlyAndRecovers() {
        startOnWifi();
        w.closed(conn, 1008, "unauthorized", now);
        expect("close");
        assertEquals(Watcher.State.REFUSED, w.state(now));
        assertEquals(now + Retry.LONGEST, w.wakeAt());
        now += Retry.LONGEST;
        w.tick(now);
        assertEquals(Watcher.State.REFUSED, w.state(now)); // still said while the next try is on its way
        w.ready(conn, true, now);
        assertEquals(Watcher.State.WATCHING, w.state(now));
    }

    @Test
    public void aRefusalOnOneNetworkIsTriedAgainOnTheNext() {
        startOnWifi();
        w.closed(conn, 1008, "unauthorized", now);
        log.clear();
        w.networkLost(WIFI, now);
        w.networkUp(WIFI, now + MIN);
        w.ready(conn, true, now + MIN);
        assertEquals(Watcher.State.WATCHING, w.state(now + MIN));
    }

    @Test
    public void otherPolicyClosesAreOrdinaryFailures() {
        startOnWifi();
        w.closed(conn, 1008, "hello timeout", now);
        expect("close");
        assertEquals(now + 5 * SEC, w.wakeAt());
    }

    @Test
    public void replacedAndTooManyWaitFifteenMinutesEvenIfWifiFlaps() {
        String[] reason = { "replaced", "too many" };
        int[] code = { 1000, 1013 };
        startOnWifi();
        for (int i = 0; i < 2; i++) {
            w.closed(conn, code[i], reason[i], now);
            expect("close");
            assertEquals(now + 15 * MIN, w.wakeAt());
            w.networkLost(WIFI, now);
            assertEquals(Watcher.NEVER, w.wakeAt());
            w.networkUp(WIFI, now + MIN);
            expect();
            assertEquals(now + 15 * MIN, w.wakeAt());
            now += 15 * MIN;
            w.tick(now);
            expect("open 7");
        }
    }

    @Test
    public void aLongWaitThatEndedWithoutWifiConnectsWhenWifiReturns() {
        startOnWifi();
        w.closed(conn, 1000, "replaced", now);
        w.networkLost(WIFI, now);
        log.clear();
        now += 20 * MIN;
        w.tick(now);
        expect();
        w.networkUp(WIFI, now);
        expect("open 7");
    }

    @Test
    public void theLaptopClosingNormallyIsRetriedSoon() {
        watching();
        w.closed(conn, 1001, "", now);
        expect("close");
        assertEquals(now + 5 * SEC, w.wakeAt());
    }

    @Test
    public void anOldLaptopIsLeftAloneForFifteenMinutes() {
        startOnWifi();
        w.ready(conn, false, now);
        expect("close");
        assertEquals(Watcher.State.OLD_LAPTOP, w.state(now + 10 * MIN));
        now += 15 * MIN;
        w.tick(now);
        expect("open 7");
        assertEquals(Watcher.State.OLD_LAPTOP, w.state(now));
        w.ready(conn, true, now);
        assertEquals(Watcher.State.WATCHING, w.state(now));
    }

    @Test
    public void anOldLaptopThatDisappearsBecomesUnreachable() {
        startOnWifi();
        w.ready(conn, false, now);
        now += 15 * MIN;
        w.tick(now);
        w.failed(conn, now);
        assertEquals(Watcher.State.UNREACHABLE, w.state(now));
    }

    @Test
    public void lateNewsFromAnOldConnectionIsIgnored() {
        startOnWifi();
        int old = conn;
        w.failed(old, now);
        now += 5 * SEC;
        w.tick(now);
        log.clear();
        w.ready(old, true, now);
        w.alert(old, alert(1), now);
        w.failed(old, now);
        w.closed(old, 1008, "unauthorized", now);
        w.heard(old, now);
        expect();
        assertEquals(Watcher.State.CONNECTING, w.state(now));
        w.ready(conn, true, now);
        assertEquals(Watcher.State.WATCHING, w.state(now));
    }

    @Test
    public void stopIsFinal() {
        watching();
        w.stop();
        expect("close");
        assertEquals(Watcher.State.OFF, w.state(now));
        w.networkUp(LAN, now);
        w.tick(now + 60 * MIN);
        w.alert(conn, alert(1), now);
        w.failed(conn, now);
        expect();
        assertEquals(Watcher.NEVER, w.wakeAt());
        assertEquals(Watcher.NEVER, w.changeAt(now));
    }

    @Test
    public void openingTheAppTriesAtOnceAndStartsTheWaitsAgain() {
        startOnWifi();
        failsThenRetriesAfter(5 * SEC);
        failsThenRetriesAfter(30 * SEC);
        w.failed(conn, now);
        expect("close");
        w.retryNow(now);
        expect("open 7");
        failsThenRetriesAfter(5 * SEC);
    }

    @Test
    public void openingTheAppLeavesALinkAlone() {
        startOnWifi();
        w.retryNow(now);
        expect();
        w.ready(conn, true, now);
        expect("watching");
        w.retryNow(now);
        expect();
    }

    @Test
    public void openingTheAppRespectsALaptopThatAskedForQuiet() {
        startOnWifi();
        w.closed(conn, 1013, "too many", now);
        expect("close");
        w.retryNow(now + 14 * MIN);
        expect();
        assertEquals(now + 15 * MIN, w.wakeAt());
        w.retryNow(now + 15 * MIN);
        expect("open 7");
    }

    @Test
    public void openingTheAppAsksAnOldLaptopAgain() {
        startOnWifi();
        w.ready(conn, false, now);
        expect("close");
        w.retryNow(now + SEC);
        expect("open 7");
    }

    @Test
    public void openingTheAppWithoutWifiOrAfterStopDoesNothing() {
        w.start(now);
        w.retryNow(now);
        expect();
        w.stop();
        w.networkUp(WIFI, now);
        w.retryNow(now);
        expect();
    }

    @Test
    public void afterAFailedAttemptTheNextNetworkGetsItsTurn() {
        startOnWifi();
        w.networkUp(LAN, now);
        String[] turns = { "open 8", "open 7", "open 8" };
        for (String turn : turns) {
            w.failed(conn, now);
            now += 15 * MIN;
            w.tick(now);
            expect("close", turn);
        }
    }

    @Test
    public void aNetworkThatWorkedIsTriedFirstAgain() {
        watching();
        w.networkUp(LAN, now);
        w.failed(conn, now);
        now += 5 * SEC;
        w.tick(now);
        expect("close", "open 7");
    }

    @Test
    public void otherMessagesCountOnlyFromTheReadyConnection() {
        startOnWifi();
        assertFalse(w.accepts(conn, now));
        w.ready(conn, true, now);
        log.clear();
        assertTrue(w.accepts(conn, now));
        assertFalse(w.accepts(conn - 1, now));
    }
}
