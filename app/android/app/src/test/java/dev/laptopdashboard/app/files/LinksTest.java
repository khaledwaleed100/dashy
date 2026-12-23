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

    /** What the laptop accepts (URL.href leaves these as they are) is accepted here too, as the same address. */
    @Test
    public void whatTheLaptopAcceptsIsAccepted() {
        assertEquals("https://x.com/?a=1%7C2&b=%7Bc%7D", Links.parse("https://x.com/?a=1|2&b={c}"));
        assertEquals("https://x.com/a%7Cb%5E%5B1%5D?q=%60%5C#f%7B%23", Links.parse("https://x.com/a|b^[1]?q=`\\#f{#"));
        assertEquals("https://x.com/100%25?p=%25zz", Links.parse("https://x.com/100%?p=%zz"));
        assertEquals("https://x.com/%20ok", Links.parse("https://x.com/%20ok"));
        assertEquals("http://my_pc:8080/a", Links.parse("http://my_pc:8080/a"));
        assertEquals("https://a_b.example.com/", Links.parse("https://a_b.example.com/"));
        for (String bad : new String[] { "https://x.com/a b", "https://x|y.com/", "https://me@my_pc/", "http://my_pc:99999/", "http://my_pc:x/" }) {
            assertNull(bad, Links.parse(bad));
        }
    }
}
