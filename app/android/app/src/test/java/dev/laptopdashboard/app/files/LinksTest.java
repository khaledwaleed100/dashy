package dev.laptopdashboard.app.files;

import static org.junit.Assert.*;

import org.junit.Test;

public class LinksTest {

    @Test
    public void onlyWebLinks() {
        assertEquals("https://example.com/a?b=1", Links.parse(" https://example.com/a?b=1 "));
        assertEquals("http://192.168.1.5:80/", Links.parse("HTTP://192.168.1.5:80/"));
        for (String bad : new String[] { null, "", "file:///etc/passwd", "javascript:alert(1)", "intent://x", "content://a/b", "https://", "https:x",
            "https://me:pw@example.com/", "https://me@example.com", "https://exa mple.com", "http://example.com:99999/", "https://x.com/" + "a".repeat(2000) }) {
            assertNull(bad, Links.parse(bad));
        }
    }
}
