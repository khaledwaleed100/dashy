package dev.laptopdashboard.app.files;

import static org.junit.Assert.*;

import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;
import java.util.Random;
import org.json.JSONException;
import org.json.JSONObject;
import org.junit.Test;

public class TransferEngineTest {

    static final String ID = "0123456789abcdef01234567";
    private static final int[] SIZES = { 2_000_000, 0, 262_144 };

    private final FakeLaptop laptop = new FakeLaptop();
    private final TransferEngine engine = new TransferEngine(laptop, laptop, laptop, laptop, laptop);
    private final List<byte[]> bytes = new ArrayList<>();

    private byte[] random(int i, int size) {
        byte[] b = new byte[size];
        new Random(i).nextBytes(b);
        return b;
    }

    private void upload() {
        List<Offer.Item> files = new ArrayList<>();
        for (int i = 0; i < SIZES.length; i++) {
            byte[] b = random(i, SIZES[i]);
            bytes.add(b);
            laptop.sources.put("r" + i, b);
            files.add(new Offer.Item("f" + i, b.length, "r" + i));
        }
        engine.send(ID, files);
    }

    private void download() {
        long total = 0;
        for (int i = 0; i < SIZES.length; i++) {
            bytes.add(random(i, SIZES[i]));
            laptop.names.add("f" + i);
            laptop.contents.add(bytes.get(i));
            total += SIZES[i];
        }
        engine.receive(new Offer(ID, SIZES.length, total, new ArrayList<Offer.Item>(), 120));
    }

    private JSONObject transfer() {
        try {
            return engine.snapshot().getJSONObject(0);
        } catch (JSONException e) {
            throw new AssertionError(e);
        }
    }

    private String state() {
        return transfer().optString("state");
    }

    private void uploaded() {
        assertEquals("done", state());
        for (int i = 0; i < SIZES.length; i++) assertArrayEquals(bytes.get(i), laptop.received.get(i).toByteArray());
        assertEquals(SIZES.length, laptop.saved.size());
        assertFalse(engine.busy());
        assertTrue(laptop.idles > 0);
    }

    private void downloaded() {
        assertEquals("done", state());
        for (int i = 0; i < SIZES.length; i++) assertArrayEquals(bytes.get(i), laptop.sinks.get("f" + i));
        assertEquals(SIZES.length, laptop.got.size());
        assertEquals(SIZES.length, laptop.sinksOpened);
        assertEquals(0, laptop.sinksAborted);
        assertEquals("Download/Rabtix", transfer().optString("where"));
        assertFalse(engine.busy());
    }

    @Test
    public void uploadsSeveralFilesFourAtOnce() {
        upload();
        laptop.run();
        uploaded();
        assertEquals(4, laptop.maxWaiting);
        assertEquals(1, laptop.opened);
    }

    @Test
    public void downloadsSeveralFilesFourAtOnce() {
        download();
        laptop.run();
        downloaded();
        assertEquals(4, laptop.maxWaiting);
    }

    @Test
    public void twoAtOnceShareTheFourPlaces() {
        upload();
        laptop.sources.put("x", random(9, 3_000_000));
        engine.send("aaaaaaaaaaaaaaaaaaaaaaaa", Arrays.asList(new Offer.Item("x", 3_000_000, "x")));
        laptop.run(1000);
        assertTrue(laptop.maxWaiting <= 4);
    }

    @Test
    public void survivesAConnectionLostAtEveryStepOfAnUpload() {
        for (String cmd : new String[] { "xfer.offer", "xfer.state", "xfer.chunk", "xfer.end" }) {
            for (boolean after : new boolean[] { false, true }) {
                TransferEngineTest t = new TransferEngineTest();
                if (after) t.laptop.loseAfter = cmd;
                else t.laptop.loseBefore = cmd;
                t.upload();
                t.laptop.run();
                t.uploaded();
                assertEquals(cmd, 2, t.laptop.opened);
            }
        }
    }

    @Test
    public void survivesAConnectionLostAtEveryStepOfADownload() {
        for (String cmd : new String[] { "xfer.answer", "xfer.read", "xfer.got" }) {
            for (boolean after : new boolean[] { false, true }) {
                TransferEngineTest t = new TransferEngineTest();
                if (after) t.laptop.loseAfter = cmd;
                else t.laptop.loseBefore = cmd;
                t.download();
                t.laptop.run();
                t.downloaded();
            }
        }
    }

    @Test
    public void lostWhileAsking() {
        laptop.answerState = "asking";
        upload();
        laptop.run(1000);
        assertEquals("asking", state());
        laptop.drop();
        assertEquals("connecting", state());
        laptop.run(5000);
        assertEquals("asking", state());
        laptop.push("running");
        laptop.run();
        uploaded();
    }

    @Test
    public void outOfOrderAndTwiceAndMissingAnswers() {
        for (int i = 0; i < 4; i++) {
            TransferEngineTest t = new TransferEngineTest();
            if (i == 0) t.laptop.reorder = true;
            if (i == 1) t.laptop.twiceOn = "xfer.chunk";
            if (i == 2) { t.laptop.silentOn = "xfer.chunk"; t.laptop.silentTimes = 1; }
            if (i == 3) { t.laptop.silentOn = "xfer.end"; t.laptop.silentTimes = 1; }
            t.upload();
            t.laptop.run();
            t.uploaded();
        }
        TransferEngineTest d = new TransferEngineTest();
        d.laptop.reorder = true;
        d.download();
        d.laptop.run();
        d.downloaded();
    }

    @Test
    public void oddAnswersAreTriedAgain() {
        for (Object odd : new Object[] { -5, 1e300, "lots", 2.5 }) {
            TransferEngineTest t = new TransferEngineTest();
            t.laptop.odd = odd;
            t.upload();
            t.laptop.run();
            t.uploaded();
        }
        for (Object odd : new Object[] { "", "!!!!", 7, "AAAA" }) {
            TransferEngineTest t = new TransferEngineTest();
            t.laptop.odd = odd;
            t.download();
            t.laptop.run();
            t.downloaded();
        }
    }

    @Test
    public void threeTriesWithoutProgressFail() {
        laptop.errorOn = "xfer.chunk";
        laptop.errorTimes = 1000;
        upload();
        laptop.run();
        assertEquals("failed", state());
        assertEquals("That file got out of order. Try again.", transfer().optString("error"));
        assertTrue(laptop.log.contains("xfer.cancel"));
        assertEquals(1, laptop.sourcesClosed);
    }

    @Test
    public void whatTheLaptopDecidesEndsIt() {
        for (String s : new String[] { "declined", "expired", "cancelled", "failed" }) {
            TransferEngineTest t = new TransferEngineTest();
            t.laptop.answerState = s;
            t.upload();
            t.laptop.run();
            assertEquals(s, t.state());
            assertFalse(t.engine.busy());
        }
        TransferEngineTest t = new TransferEngineTest();
        t.laptop.offerError = "Your laptop doesn't have enough free space for that.";
        t.upload();
        t.laptop.run();
        assertEquals("failed", t.state());
        assertEquals("Your laptop doesn't have enough free space for that.", t.transfer().optString("error"));
    }

    @Test
    public void noRoomOnThePhone() {
        laptop.free = 100_000_000;
        download();
        laptop.free = 1_000_000; // filled up after yes
        laptop.run();
        assertEquals("failed", state());
        assertEquals(Wire.PHONE_ROOM, transfer().optString("error"));
        assertTrue(laptop.log.contains("xfer.cancel"));
    }

    @Test
    public void cancelAtEachStepCleansUpOnce() {
        for (int steps = 1; steps < 40; steps += 3) {
            for (boolean down : new boolean[] { false, true }) {
                TransferEngineTest t = new TransferEngineTest();
                if (down) t.download();
                else t.upload();
                for (int i = 0; i < steps; i++) t.laptop.step(t.laptop.now);
                boolean done = t.state().equals("done");
                t.engine.cancel(ID);
                t.engine.cancel(ID);
                t.laptop.run();
                assertEquals(done ? "done" : "cancelled", t.state());
                assertEquals(t.laptop.sinksOpened, t.laptop.sinks.size() + t.laptop.sinksAborted);
                assertFalse(t.engine.busy());
                assertTrue(t.laptop.log.stream().filter("xfer.cancel"::equals).count() <= 1);
            }
        }
    }

    @Test
    public void anOldLaptopIsLeftAlone() {
        laptop.features = "watch";
        upload();
        laptop.run();
        assertEquals("failed", state());
        assertEquals(Wire.OLD_LAPTOP, transfer().optString("error"));
        assertEquals(1, laptop.opened);
        assertFalse(laptop.conn.open);
        assertTrue(laptop.log.isEmpty());
    }

    @Test
    public void aRefusedCodeIsNotTriedAgain() {
        upload();
        laptop.toPhone.clear();
        laptop.conn.events.closed(1008, "unauthorized");
        laptop.run();
        assertEquals("failed", state());
        assertEquals(1, laptop.opened);
    }

    @Test
    public void givesUpAfterTenMinutesWithoutALink() {
        upload();
        laptop.features = "xfer";
        laptop.run(0);
        TransferEngine e = new TransferEngine(events -> {
            laptop.opened++;
            laptop.after(1, () -> events.closed(1006, ""));
            return new TransferEngine.Link() {
                @Override public boolean send(String text) { return true; }
                @Override public void close() {}
            };
        }, laptop, laptop, laptop, laptop);
        e.send(ID, Arrays.asList(new Offer.Item("x", 0, "r0")));
        laptop.run(9 * 60_000);
        assertTrue(e.busy());
        laptop.run(2 * 60_000);
        assertFalse(e.busy());
        assertEquals(Wire.LOST, e.snapshot().optJSONObject(0).optString("error"));
    }

    @Test
    public void aFileThatChangedFails() {
        for (int size : new int[] { 100, 300 }) {
            TransferEngineTest t = new TransferEngineTest();
            t.laptop.sources.put("r", new byte[size]);
            t.engine.send(ID, Arrays.asList(new Offer.Item("x", 200, "r")));
            t.laptop.run();
            assertEquals("failed", t.state());
            assertEquals(Wire.CHANGED, t.transfer().optString("error"));
        }
    }

    @Test
    public void listsNoAddressAndClearsOnlyTheFinished() {
        laptop.answerState = "asking";
        upload();
        assertFalse(engine.snapshot().toString().contains("r0"));
        engine.clear();
        assertEquals(1, engine.snapshot().length());
        engine.cancelAll();
        engine.clear();
        assertEquals(0, engine.snapshot().length());
    }
}
