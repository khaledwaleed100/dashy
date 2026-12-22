package dev.laptopdashboard.app.watch;

import static org.junit.Assert.*;

import org.json.JSONObject;
import org.junit.Test;

public class ProtocolTest {

    private static final String ALERT = "{\"type\":\"alert\",\"id\":1797000000123,\"at\":1797000000100,\"kind\":\"hot\",\"title\":\"Laptop is hot\",\"text\":\"Processor at 94 °C.\"}";

    private static String repeat(String s, int n) {
        StringBuilder b = new StringBuilder();
        for (int i = 0; i < n; i++) b.append(s);
        return b.toString();
    }

    private static Protocol.Alert alert(String json) {
        return (Protocol.Alert) Protocol.parse(json);
    }

    @Test
    public void helloCarriesEverythingEscaped() throws Exception {
        JSONObject o = new JSONObject(new Protocol.Hello("a\"b\\c\n", "dev-1", 42L).json());
        assertEquals("hello", o.getString("type"));
        assertEquals("watch", o.getString("role"));
        assertEquals("a\"b\\c\n", o.getString("token"));
        assertEquals("dev-1", o.getString("device"));
        assertEquals(42L, o.getLong("since"));
    }

    @Test
    public void firstHelloLeavesSinceOut() throws Exception {
        assertFalse(new JSONObject(new Protocol.Hello("t", "d", null).json()).has("since"));
    }

    @Test
    public void sinceIsAWholeNumberEvenWhenLarge() {
        assertTrue(new Protocol.Hello("t", "d", 1797000000123L).json().contains("1797000000123"));
    }

    @Test
    public void helloNeverPrintsTheToken() {
        assertFalse(new Protocol.Hello("s3cret", "d", null).toString().contains("s3cret"));
    }

    @Test
    public void readyKnowsWhetherTheLaptopCanWatch() {
        assertTrue(((Protocol.Ready) Protocol.parse("{\"type\":\"ready\",\"features\":[\"watch\",\"history\"]}")).watch);
        assertFalse(((Protocol.Ready) Protocol.parse("{\"type\":\"ready\",\"name\":\"X\"}")).watch);
        assertFalse(((Protocol.Ready) Protocol.parse("{\"type\":\"ready\",\"features\":\"watch\"}")).watch);
    }

    @Test
    public void readsAnAlert() {
        Protocol.Alert a = alert(ALERT);
        assertEquals(1797000000123L, a.id);
        assertEquals(1797000000100L, a.at);
        assertEquals("hot", a.kind);
        assertEquals("Laptop is hot", a.title);
        assertEquals("Processor at 94 °C.", a.text);
    }

    @Test
    public void alertTextMayBeEmptyOrMissing() {
        assertEquals("", alert("{\"type\":\"alert\",\"id\":1,\"at\":2,\"kind\":\"sleep\",\"title\":\"Going to sleep\",\"text\":\"\"}").text);
        assertEquals("", alert("{\"type\":\"alert\",\"id\":1,\"at\":2,\"kind\":\"sleep\",\"title\":\"Going to sleep\",\"text\":null}").text);
        assertEquals("", alert("{\"type\":\"alert\",\"id\":1,\"at\":2,\"kind\":\"sleep\",\"title\":\"Going to sleep\"}").text);
    }

    @Test
    public void anUnknownKindIsStillShown() {
        assertEquals("other", alert("{\"type\":\"alert\",\"id\":1,\"kind\":\"new-thing\",\"title\":\"Hi\"}").kind);
        assertEquals("other", alert("{\"type\":\"alert\",\"id\":1,\"title\":\"Hi\"}").kind);
    }

    @Test
    public void alertWithoutAUsableIdOrTitleIsIgnored() {
        assertNull(Protocol.parse("{\"type\":\"alert\",\"kind\":\"hot\",\"title\":\"x\"}"));
        assertNull(Protocol.parse("{\"type\":\"alert\",\"id\":\"5\",\"title\":\"x\"}"));
        assertNull(Protocol.parse("{\"type\":\"alert\",\"id\":-1,\"title\":\"x\"}"));
        assertNull(Protocol.parse("{\"type\":\"alert\",\"id\":1.5,\"title\":\"x\"}"));
        assertNull(Protocol.parse("{\"type\":\"alert\",\"id\":1e300,\"title\":\"x\"}"));
        assertNull(Protocol.parse("{\"type\":\"alert\",\"id\":1,\"title\":\"  \"}"));
        assertNull(Protocol.parse("{\"type\":\"alert\",\"id\":1,\"title\":7}"));
    }

    @Test
    public void longAndMultilineTextIsCutAndFlattened() throws Exception {
        Protocol.Alert a = alert(new JSONObject().put("type", "alert").put("id", 1)
            .put("title", repeat("t", 500)).put("text", "a\nb\u0000c" + repeat("x", 1000)).toString());
        assertEquals(Protocol.MAX_TITLE, a.title.length());
        assertEquals(Protocol.MAX_TEXT, a.text.length());
        assertTrue(a.text.startsWith("a b c"));
        assertTrue(a.text.endsWith("…"));
    }

    @Test
    public void cuttingNeverSplitsAnEmoji() {
        for (int max = 3; max < 9; max++) {
            String s = Protocol.clean(repeat("😀", 10), max);
            assertTrue(s.length() <= max);
            assertFalse(Character.isHighSurrogate(s.charAt(s.length() - 2)));
        }
    }

    @Test
    public void readsStatusWithUnknowns() {
        Protocol.Status s = (Protocol.Status) Protocol.parse("{\"type\":\"status\",\"cpu\":12.4,\"temp\":null,\"battery\":80,\"plugged\":true}");
        assertEquals(12.4, s.cpu, 0.001);
        assertNull(s.temp);
        assertEquals(80, s.battery, 0);
        assertEquals(Boolean.TRUE, s.plugged);
        s = (Protocol.Status) Protocol.parse("{\"type\":\"status\",\"cpu\":\"high\",\"plugged\":1}");
        assertNull(s.cpu);
        assertNull(s.plugged);
    }

    @Test
    public void garbageIsIgnored() {
        String[] bad = { null, "", "null", "5", "[]", "[1", "{", "hello", "{}", "{\"type\":5}", "{\"type\":\"stats\"}", "{\"type\":\"ALERT\"}", repeat("[", 1_000_000), repeat("{\"a\":", 1000) };
        for (String s : bad) assertNull(Protocol.parse(s));
    }

    @Test
    public void seenRemembersTheLastFifty() {
        Protocol.Seen seen = new Protocol.Seen();
        assertTrue(seen.add(5));
        assertFalse(seen.add(5));
        assertTrue("a lower id is new, not old", seen.add(3));
        for (long i = 100; i < 150; i++) assertTrue(seen.add(i));
        assertEquals(50, seen.ids().size());
        assertFalse(seen.add(149));
        assertFalse(seen.add(100));
        assertTrue(seen.add(5));
    }
}
