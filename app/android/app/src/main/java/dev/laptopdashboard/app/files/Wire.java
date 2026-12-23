package dev.laptopdashboard.app.files;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/** What is said on the "files" connection, and the sentences both sides use. Everything that arrives is checked. */
final class Wire {

    static final int CHUNK = 262_144;
    static final long MAX = 9007199254740991L; // the largest whole number JavaScript can count to
    private static final int MAX_MESSAGE = 1_000_000; // a chunk is about 350,000 characters

    static final String UNKNOWN = "That transfer isn't running any more.";
    static final String PART = "That part of the file isn't valid.";
    static final String LIST = "That list of files isn't valid.";
    static final String PHONE_ROOM = "Your phone doesn't have enough free space for that.";
    static final String MANY = "Too many transfers are waiting. Finish or cancel one first.";
    static final String CHANGED = "That file changed while it was being sent.";
    static final String LOST = "The connection was gone for too long.";
    static final String SAVE = "This phone couldn't save that file.";
    static final String OLD_LAPTOP = "Update Dashy on your laptop to send files.";
    static final String PAIR = "Pair with your laptop again.";

    private Wire() {}

    static String hello(String token, String device, String name) {
        try {
            return new JSONObject().put("type", "hello").put("token", token).put("role", "files").put("device", device)
                .put("name", clean(name, 40)).put("can", new JSONArray().put("xfer")).toString();
        } catch (JSONException e) {
            throw new IllegalStateException("hello");
        }
    }

    static String cmd(int id, String cmd, JSONObject args) {
        try {
            return new JSONObject().put("type", "cmd").put("id", id).put("cmd", cmd).put("args", args).toString();
        } catch (JSONException e) {
            throw new IllegalStateException("cmd");
        }
    }

    /** null for anything that isn't a JSON object of a sensible size. */
    static JSONObject parse(String raw) {
        if (raw == null || raw.length() > MAX_MESSAGE) return null;
        try {
            return new JSONObject(raw);
        } catch (JSONException | StackOverflowError e) { // the second: thousands of nested brackets
            return null;
        }
    }

    static boolean lists(Object array, String what) {
        if (!(array instanceof JSONArray)) return false;
        JSONArray a = (JSONArray) array;
        for (int i = 0; i < a.length(); i++) if (what.equals(a.opt(i))) return true;
        return false;
    }

    /** A whole number from 0 to MAX, or -1. */
    static long whole(JSONObject o, String key) {
        Object v = o == null ? null : o.opt(key);
        if (!(v instanceof Number)) return -1;
        double d = ((Number) v).doubleValue();
        return d >= 0 && d <= MAX && d == Math.rint(d) ? ((Number) v).longValue() : -1;
    }

    /** One line of plain text, at most max characters. "" for anything that isn't text. */
    static String clean(Object value, int max) {
        if (!(value instanceof String)) return "";
        StringBuilder b = new StringBuilder((String) value);
        for (int i = 0; i < b.length(); i++) if (Character.isISOControl(b.charAt(i))) b.setCharAt(i, ' ');
        String s = b.toString().trim();
        if (s.length() <= max) return s;
        int end = Character.isHighSurrogate(s.charAt(max - 1)) ? max - 1 : max; // don't cut an emoji in half
        return s.substring(0, end);
    }
}
