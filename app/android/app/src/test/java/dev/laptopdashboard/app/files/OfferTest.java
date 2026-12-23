package dev.laptopdashboard.app.files;

import static org.junit.Assert.*;

import org.json.JSONArray;
import org.json.JSONObject;
import org.junit.Test;

public class OfferTest {

    private static JSONObject offer(Object id, int count, Object total, int listed, Object name) throws Exception {
        JSONArray files = new JSONArray();
        for (int i = 0; i < listed; i++) files.put(new JSONObject().put("name", name).put("size", 1));
        return new JSONObject().put("type", "offer").put("offerId", id).put("count", count).put("total", total).put("files", files).put("secondsLeft", 120);
    }

    @Test
    public void readsAHundredFilesAndKeepsEight() throws Exception {
        Offer o = Offer.parse(offer(TransferEngineTest.ID, 100, 100, 8, "a.txt"));
        assertEquals(100, o.count);
        assertEquals(8, o.files.size());
        Offer again = Offer.parse(o.json());
        assertEquals(o.id, again.id);
        assertEquals(o.total, again.total);
    }

    @Test
    public void turnsBadOnesDown() throws Exception {
        assertNull(Offer.parse(offer("ABC", 1, 1, 1, "a")));
        assertNull(Offer.parse(offer(TransferEngineTest.ID, 101, 1, 1, "a")));
        assertNull(Offer.parse(offer(TransferEngineTest.ID, 0, 0, 0, "a")));
        assertNull(Offer.parse(offer(TransferEngineTest.ID, 1, -1, 1, "a")));
        assertNull(Offer.parse(offer(TransferEngineTest.ID, 1, "big", 1, "a")));
        assertNull(Offer.parse(offer(TransferEngineTest.ID, 9, 9, 9, "a")));
    }

    @Test
    public void makesHostileNamesSafe() {
        assertEquals("x", Offer.safeName("..\\x"));
        assertEquals("passwd", Offer.safeName("../../etc/passwd"));
        assertEquals("a_fdp.exe", Offer.safeName("a\u202efdp.exe"));
        assertEquals("file", Offer.safeName(" .. "));
        assertEquals("a_b", Offer.safeName("a\u0000b"));
        assertEquals("con", Offer.safeName("con"));
    }

    @Test
    public void numbersAndCutsNames() {
        assertEquals("a (2).pdf", Offer.numbered("a.pdf", 2));
        String cut = Offer.numbered("é".repeat(300) + ".pdf", 1);
        assertTrue(cut.getBytes(java.nio.charset.StandardCharsets.UTF_8).length <= 255);
        assertTrue(cut.endsWith(".pdf"));
    }
}
