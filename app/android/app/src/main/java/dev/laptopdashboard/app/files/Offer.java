package dev.laptopdashboard.app.files;

import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.regex.Pattern;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/** Files the laptop wants to send, checked; and the rules for file names. */
public final class Offer {

    static final int MAX_FILES = 100, SHOWN = 8;
    private static final Pattern ID = Pattern.compile("[0-9a-f]{24}");
    private static final Pattern UNSAFE = Pattern.compile("[\\p{Cc}\\p{Cs}:*?\"<>|\\u061c\\u200e\\u200f\\u202a-\\u202e\\u2066-\\u2069]");
    private static final Pattern EDGES = Pattern.compile("^[.\\s\\p{Z}\\ufeff]+|[.\\s\\p{Z}\\ufeff]+$");

    static final class Item {

        final String name, ref; // ref: of Sources, for a file of this phone; otherwise null
        final long size;

        Item(String name, long size, String ref) {
            this.name = name;
            this.size = size;
            this.ref = ref;
        }
    }

    final String id;
    final int count, secondsLeft;
    final long total;
    final List<Item> files; // the first few only

    Offer(String id, int count, long total, List<Item> files, int secondsLeft) {
        this.id = id;
        this.count = count;
        this.total = total;
        this.files = Collections.unmodifiableList(files);
        this.secondsLeft = secondsLeft;
    }

    static boolean validId(Object id) {
        return id instanceof String && ID.matcher((String) id).matches();
    }

    /** Whether Offers.received would understand it. */
    public static boolean valid(JSONObject o) {
        return parse(o) != null;
    }

    /** null when anything about it is off. */
    static Offer parse(JSONObject o) {
        if (o == null || !validId(o.opt("offerId"))) return null;
        long count = Wire.whole(o, "count"), total = Wire.whole(o, "total"), left = Wire.whole(o, "secondsLeft");
        JSONArray a = o.optJSONArray("files");
        if (count < 1 || count > MAX_FILES || total < 0 || left < 1 || a == null || a.length() > SHOWN) return null;
        List<Item> files = items(a);
        return files == null ? null : new Offer((String) o.opt("offerId"), (int) count, total, files, (int) Math.min(left, 120));
    }

    /** null unless every one has a name and a size, and the sizes together can still be counted. */
    static List<Item> items(JSONArray a) {
        List<Item> files = new ArrayList<>();
        long sum = 0;
        for (int i = 0; i < a.length(); i++) {
            JSONObject f = a.optJSONObject(i);
            long size = Wire.whole(f, "size");
            if (size < 0 || !(f.opt("name") instanceof String) || (sum += size) > Wire.MAX) return null;
            files.add(new Item(safeName((String) f.opt("name")), size, null));
        }
        return files;
    }

    /** As parse() reads it, so that it can travel in a notification button. */
    JSONObject json() {
        try {
            JSONArray a = new JSONArray();
            for (Item f : files) a.put(new JSONObject().put("name", f.name).put("size", f.size));
            return new JSONObject().put("offerId", id).put("count", count).put("total", total).put("files", a).put("secondsLeft", secondsLeft);
        } catch (JSONException e) {
            throw new IllegalStateException("offer");
        }
    }

    /** One path part, no control or direction characters, never hidden or empty (as safeName in save-file.ts). */
    static String safeName(String name) {
        String last = name.substring(Math.max(name.lastIndexOf('/'), name.lastIndexOf('\\')) + 1);
        String s = EDGES.matcher(UNSAFE.matcher(last).replaceAll("_")).replaceAll("");
        return s.isEmpty() ? "file" : s;
    }

    private static int bytes(String s) {
        return s.getBytes(StandardCharsets.UTF_8).length;
    }

    /** name, or "name (n).ext" from the second on, cut (whole characters, ending kept) to Android's 255 bytes. */
    static String numbered(String name, int n) {
        int dot = name.lastIndexOf('.');
        boolean ext = dot > 0 && bytes(name.substring(dot)) <= 32;
        String tail = (n > 1 ? " (" + n + ")" : "") + (ext ? name.substring(dot) : "");
        String stem = ext ? name.substring(0, dot) : name;
        int room = 255 - bytes(tail), used = 0, end = 0;
        while (end < stem.length()) {
            int next = end + Character.charCount(stem.codePointAt(end));
            used += bytes(stem.substring(end, next));
            if (used > room) break;
            end = next;
        }
        return stem.substring(0, end) + tail;
    }
}
