package dev.laptopdashboard.app.files;

import static org.junit.Assert.*;

import org.json.JSONObject;
import org.junit.Test;

public class WireTest {

    @Test
    public void helloAsksForTheFilesRole() throws Exception {
        JSONObject o = new JSONObject(Wire.hello("secret", "dev1", "Pixel\n" + "x".repeat(80)));
        assertEquals("files", o.getString("role"));
        assertEquals("dev1", o.getString("device"));
        assertEquals(40, o.getString("name").length());
        assertEquals("xfer", o.getJSONArray("can").getString(0));
    }

    @Test
    public void ignoresWhatItCannotRead() {
        assertNull(Wire.parse(null));
        assertNull(Wire.parse("[1]"));
        assertNull(Wire.parse("[".repeat(100_000)));
        assertNull(Wire.parse("{}".repeat(1_000_000)));
    }

    @Test
    public void wholeNumbersOnly() throws Exception {
        for (Object bad : new Object[] { -1, 1.5, "3", 1e300, true }) assertEquals(-1, Wire.whole(new JSONObject().put("n", bad), "n"));
        assertEquals(9007199254740991L, Wire.whole(new JSONObject().put("n", 9007199254740991L), "n"));
    }
}
