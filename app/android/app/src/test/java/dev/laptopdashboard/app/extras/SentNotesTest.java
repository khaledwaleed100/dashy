package dev.laptopdashboard.app.extras;

import static org.junit.Assert.*;

import org.junit.Test;

public class SentNotesTest {

    @Test
    public void aLinkShowsOnlyItsHost() {
        SentNotes.Shown s = SentNotes.shown("https://example.com:8443/private?token=abc#x", "PC");
        assertEquals("Link from PC", s.title);
        assertEquals("example.com", s.body);
    }

    @Test
    public void aTextIsNeverShown() {
        SentNotes.Shown s = SentNotes.shown(null, "");
        assertEquals("Text from your laptop. Tap to see it.", s.title);
        assertEquals("", s.body);
    }
}
