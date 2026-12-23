package dev.laptopdashboard.app.extras;

import static org.junit.Assert.*;

import java.io.IOException;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.List;
import org.json.JSONObject;
import org.junit.Test;

public class ShareInboxTest {

    private static final String SEND = "android.intent.action.SEND", MANY = "android.intent.action.SEND_MULTIPLE";
    private static final int FROM_RECENTS = 0x00100000;

    private final List<String> added = new ArrayList<>();
    private final ShareInbox inbox = new ShareInbox("dev.laptopdashboard.app");
    private final ShareInbox.Files files = uri -> {
        added.add(uri);
        try {
            return new JSONObject().put("ref", "r" + added.size()).put("name", "a").put("size", 1);
        } catch (org.json.JSONException e) {
            throw new IOException();
        }
    };

    private boolean take(List<String> uris, String text) {
        return inbox.take(uris.size() > 1 ? MANY : SEND, 0, false, uris, text, files);
    }

    private JSONObject item() throws Exception {
        return inbox.handOver().getJSONObject("item");
    }

    private void refused(String message) throws Exception {
        JSONObject r = inbox.handOver();
        assertTrue(r.isNull("item"));
        assertEquals(message, r.getString("error"));
    }

    @Test
    public void filesAreHandedOverOnce() throws Exception {
        assertTrue(take(Arrays.asList("content://media/1", "content://media/2"), null));
        assertEquals("files", item().getString("kind"));
        assertEquals(2, added.size());
        JSONObject again = inbox.handOver();
        assertTrue(again.isNull("item"));
        assertFalse(again.has("error"));
    }

    @Test
    public void onlyContentOfOtherAppsIsTaken() throws Exception {
        String[] bad = { "file:///data/data/dev.laptopdashboard.app/no_backup/files.json", "content://dev.laptopdashboard.app.fileprovider/x",
            "content://0@dev.laptopdashboard.app.fileprovider/x", "android.resource://x/1", "", "content:opaque" };
        for (String uri : bad) {
            assertTrue(uri, take(Arrays.asList("content://media/1", uri), null));
            refused("That file can't be sent.");
        }
        assertEquals("nothing was read", 0, added.size());
    }

    @Test
    public void anEmptyShareAndTooManyFilesAreRefused() throws Exception {
        take(Collections.emptyList(), null);
        refused("There was nothing to send.");
        take(Collections.emptyList(), "  \n ");
        refused("There was nothing to send.");
        take(Collections.nCopies(101, "content://media/1"), null);
        refused("Pick 100 files or fewer.");
    }

    @Test
    public void aFileThatCantBeReadSaysWhy() throws Exception {
        inbox.take(SEND, 0, false, Arrays.asList("content://media/1"), null, uri -> { throw new IOException("Save that file first."); });
        refused("Save that file first.");
    }

    @Test
    public void textThatIsOnlyALinkIsALink() throws Exception {
        take(Collections.emptyList(), "  HTTPS://example.com/x \n");
        assertEquals("link", item().getString("kind"));
        take(Collections.emptyList(), "look: https://example.com/x");
        assertEquals("look: https://example.com/x", item().getString("text"));
        take(Collections.emptyList(), "file:///etc/passwd");
        assertEquals("text", item().getString("kind"));
        char[] long1 = new char[100_001];
        Arrays.fill(long1, 'x');
        take(Collections.emptyList(), new String(long1));
        refused("That text is too long to send.");
    }

    @Test
    public void oldAndOtherIntentsAreIgnored() throws Exception {
        List<String> one = Arrays.asList("content://media/1");
        assertFalse(inbox.take("android.intent.action.MAIN", 0, false, one, null, files));
        assertFalse(inbox.take(null, 0, false, one, null, files));
        assertFalse(inbox.take(SEND, FROM_RECENTS | 0x10000000, false, one, null, files));
        assertFalse(inbox.take(SEND, 0, true, one, null, files));
        assertTrue(inbox.handOver().isNull("item"));
        assertEquals(0, added.size());
    }

    @Test
    public void aTappedTextNotificationIsHandedToThePageOnce() throws Exception {
        assertTrue(ShareInbox.isShare(SentNotes.TAPPED));
        assertFalse(inbox.take(SentNotes.TAPPED, 0x00100000, false, Collections.emptyList(), null, files)); // opened again from recents
        assertFalse(inbox.take(SentNotes.TAPPED, 0, true, Collections.emptyList(), null, files));
        assertTrue(inbox.take(SentNotes.TAPPED, 0, false, Collections.emptyList(), null, files));
        assertEquals("sent", inbox.handOver().getJSONObject("item").getString("kind"));
        assertTrue(inbox.handOver().isNull("item"));
    }

    @Test
    public void aTappedProgramNotificationNamesTheProgram() throws Exception {
        assertTrue(inbox.take(ShareInbox.PROGRAM, 0, false, Collections.emptyList(), "updater", files));
        assertEquals("updater", inbox.handOver().getJSONObject("item").getString("name"));
        assertTrue(inbox.take(ShareInbox.PROGRAM, 0, false, Collections.emptyList(), null, files));
        assertTrue(inbox.handOver().isNull("item"));
    }
}
