package dev.laptopdashboard.app.watch;

import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collection;
import java.util.LinkedHashSet;
import java.util.List;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/** What is said on the "watch" connection (PROTOCOL.md). Everything that arrives is checked: it came over the network. */
final class Protocol {

    static final int MAX_TITLE = 80, MAX_TEXT = 240;
    private static final int MAX_MESSAGE = 8192; // real ones are far below 1 KB
    private static final double MAX_ID = 9007199254740991d; // the largest whole number JavaScript can count to
    private static final List<String> KINDS = Arrays.asList("hot", "low", "charged", "sleep", "shutdown", "test");

    private Protocol() {}

    static final class Hello {

        private final String token, device;
        private final Long since;

        /** since: the last alert number seen, or null on the first connection. */
        Hello(String token, String device, Long since) {
            this.token = token;
            this.device = device;
            this.since = since;
        }

        String json() {
            try {
                JSONObject o = new JSONObject();
                o.put("type", "hello").put("token", token).put("role", "watch").put("device", device);
                if (since != null) o.put("since", since.longValue());
                return o.toString();
            } catch (JSONException e) {
                throw new IllegalStateException("hello"); // only for numbers JSON can't hold; a long always fits
            }
        }

        @Override
        public String toString() {
            return "Hello(since " + since + ")";
        }
    }

    interface Message {}

    static final class Ready implements Message {

        final boolean watch; // false: an older laptop that would treat us as an ordinary phone

        Ready(boolean watch) {
            this.watch = watch;
        }
    }

    static final class Alert implements Message {

        final long id, at;
        final String kind, title, text; // text may be ""

        Alert(long id, long at, String kind, String title, String text) {
            this.id = id;
            this.at = at;
            this.kind = kind;
            this.title = title;
            this.text = text;
        }
    }

    static final class Status implements Message {

        final Double cpu, temp, battery; // null: the laptop doesn't know
        final Boolean plugged;

        Status(Double cpu, Double temp, Double battery, Boolean plugged) {
            this.cpu = cpu;
            this.temp = temp;
            this.battery = battery;
            this.plugged = plugged;
        }
    }

    /** null for anything that isn't a message we know. */
    static Message parse(String raw) {
        if (raw == null || raw.length() > MAX_MESSAGE) return null;
        JSONObject o;
        try {
            o = new JSONObject(raw);
        } catch (JSONException | StackOverflowError e) { // the second: thousands of nested brackets
            return null;
        }
        Object type = o.opt("type");
        if ("ready".equals(type)) return new Ready(lists(o.opt("features"), "watch"));
        if ("status".equals(type)) {
            Object plugged = o.opt("plugged");
            return new Status(number(o, "cpu"), number(o, "temp"), number(o, "battery"), plugged instanceof Boolean ? (Boolean) plugged : null);
        }
        if (!"alert".equals(type)) return null;
        Long id = whole(o, "id"), at = whole(o, "at");
        String title = clean(o.opt("title"), MAX_TITLE);
        if (id == null || title.isEmpty()) return null;
        Object kind = o.opt("kind");
        return new Alert(id, at == null ? 0 : at, KINDS.contains(kind) ? (String) kind : "other", title, clean(o.opt("text"), MAX_TEXT));
    }

    private static boolean lists(Object array, String what) {
        if (!(array instanceof JSONArray)) return false;
        JSONArray a = (JSONArray) array;
        for (int i = 0; i < a.length(); i++) if (what.equals(a.opt(i))) return true;
        return false;
    }

    private static Double number(JSONObject o, String key) {
        Object v = o.opt(key);
        return v instanceof Number ? Double.valueOf(((Number) v).doubleValue()) : null;
    }

    private static Long whole(JSONObject o, String key) {
        Double d = number(o, key);
        return d == null || !(d >= 0 && d <= MAX_ID) || d != Math.rint(d) ? null : Long.valueOf(d.longValue());
    }

    /** One line of plain text, at most max characters. "" for anything that isn't text. */
    static String clean(Object value, int max) {
        if (!(value instanceof String)) return "";
        StringBuilder b = new StringBuilder((String) value);
        for (int i = 0; i < b.length(); i++) if (Character.isISOControl(b.charAt(i))) b.setCharAt(i, ' ');
        String s = b.toString().trim();
        if (s.length() <= max) return s;
        int end = max - 1;
        if (Character.isHighSurrogate(s.charAt(end - 1))) end--; // don't cut an emoji in half
        return s.substring(0, end) + "…";
    }

    /** The last alert numbers shown. Compared by equality: numbers may go down if the laptop's clock was corrected. */
    static final class Seen {

        private static final int KEEP = 50;
        private final LinkedHashSet<Long> ids = new LinkedHashSet<>();

        Seen() {}

        Seen(Collection<Long> from) {
            for (Long id : from) add(id);
        }

        /** false if it was already there. */
        boolean add(long id) {
            if (!ids.add(id)) return false;
            if (ids.size() > KEEP) ids.remove(ids.iterator().next());
            return true;
        }

        List<Long> ids() {
            return new ArrayList<>(ids);
        }
    }
}
