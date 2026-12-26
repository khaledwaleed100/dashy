package dev.laptopdashboard.app.extras;

import dev.laptopdashboard.app.files.Links;
import java.io.IOException;
import java.util.List;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/** What another app shared to Rabtix, checked, until the page takes it. Anything may arrive here. */
public final class ShareInbox {

    private static final int FROM_RECENTS = 0x00100000; // Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY
    private static final int MAX_FILES = 100, MAX_TEXT = 100_000;
    private static final String CANT = "That file can't be sent.";
    public static final String PROGRAM = "dev.laptopdashboard.app.PROGRAM"; // a "worth a look" notification opened the app

    interface Files {
        /** The file as a Picked; IOException with a sentence to show. */
        JSONObject add(String uri) throws IOException;
    }

    private final String ownPackage;
    private JSONObject item;
    private String error;

    ShareInbox(String ownPackage) {
        this.ownPackage = ownPackage;
    }

    static boolean isShare(String action) {
        return "android.intent.action.SEND".equals(action) || "android.intent.action.SEND_MULTIPLE".equals(action) || SentNotes.TAPPED.equals(action) || PROGRAM.equals(action);
    }

    /** false for what isn't a new share. Otherwise there is something to hand over: an item or an error. */
    synchronized boolean take(String action, int flags, boolean used, List<String> uris, CharSequence text, Files files) {
        if (!isShare(action) || used || (flags & FROM_RECENTS) != 0) return false;
        item = null;
        error = null;
        try {
            item = PROGRAM.equals(action) ? program(text) : SentNotes.TAPPED.equals(action) ? new JSONObject().put("kind", "sent") : uris.isEmpty() ? text(text) : files(uris, files);
        } catch (IOException e) {
            error = e.getMessage();
        } catch (JSONException e) {
            error = CANT;
        }
        return true;
    }

    /** Only ever used to ask the laptop about a program by name; anyone may send it. */
    private static JSONObject program(CharSequence name) throws IOException, JSONException {
        if (name == null || name.length() == 0 || name.length() > 200) throw new IOException("That program couldn't be opened.");
        return new JSONObject().put("kind", "program").put("name", name.toString());
    }

    private JSONObject files(List<String> uris, Files files) throws IOException, JSONException {
        if (uris.size() > MAX_FILES) throw new IOException("Pick 100 files or fewer.");
        for (String uri : uris) { // all of them before any is read
            if (!otherApps(uri)) throw new IOException(CANT);
        }
        JSONArray a = new JSONArray();
        for (String uri : uris) a.put(files.add(uri));
        return new JSONObject().put("kind", "files").put("files", a);
    }

    /** Only content another app serves: never a path, and never Rabtix's own private files. */
    private boolean otherApps(String uri) {
        if (!uri.startsWith("content://")) return false;
        int end = 10;
        while (end < uri.length() && "/?#".indexOf(uri.charAt(end)) < 0) end++;
        String authority = uri.substring(10, end);
        return !authority.isEmpty() && !authority.contains(ownPackage) && !authority.contains("%");
    }

    private static JSONObject text(CharSequence shared) throws IOException, JSONException {
        if (shared != null && shared.length() > MAX_TEXT) throw new IOException("That text is too long to send.");
        String text = shared == null ? "" : shared.toString();
        if (text.trim().isEmpty()) throw new IOException("There was nothing to send.");
        String link = Links.parse(text.trim());
        return link != null ? new JSONObject().put("kind", "link").put("url", link) : new JSONObject().put("kind", "text").put("text", text);
    }

    /** As shared() of Contract C. Once. */
    synchronized JSONObject handOver() {
        try {
            JSONObject r = new JSONObject().put("item", item == null ? JSONObject.NULL : item);
            if (error != null) r.put("error", error);
            item = null;
            error = null;
            return r;
        } catch (JSONException e) {
            throw new IllegalStateException("shared");
        }
    }
}
