package dev.laptopdashboard.app.watch;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.UUID;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/**
 * The service's own copy of the pairing, and which alerts it has shown. The file is the truth: every change reads it,
 * changes it and writes it back under one lock, so a late alert can't bring back a pairing the user just removed.
 */
final class WatchConfig {

    final boolean on, refused; // refused: the laptop turned our code down; off until the next begin()
    final String url, token, name, device;
    final Long last; // the last alert number shown, 0 when connected before but none yet, null before the first connection
    final List<Long> seen;

    private WatchConfig(boolean on, boolean refused, String url, String token, String name, String device, Long last, List<Long> seen) {
        this.on = on;
        this.refused = refused;
        this.url = url;
        this.token = token;
        this.name = name;
        this.device = device;
        this.last = last;
        this.seen = Collections.unmodifiableList(seen);
    }

    private static WatchConfig off(String device, boolean refused) {
        return new WatchConfig(false, refused, "", "", "", device, null, new ArrayList<Long>());
    }

    static boolean valid(String url, String token) {
        return url != null && url.startsWith("ws://") && url.length() > 5 && token != null && !token.isEmpty();
    }

    /** Never fails: a missing or damaged file means alerts are off. */
    static synchronized WatchConfig load(File file) {
        try {
            JSONObject o = new JSONObject(read(file));
            String device = text(o, "device"), url = text(o, "url"), token = text(o, "token");
            if (device.isEmpty() || !Boolean.TRUE.equals(o.opt("on")) || !valid(url, token)) return off(device, Boolean.TRUE.equals(o.opt("refused")));
            List<Long> seen = new ArrayList<>();
            JSONArray ids = o.optJSONArray("seen");
            for (int i = 0; ids != null && i < ids.length(); i++) if (ids.opt(i) instanceof Number) seen.add(((Number) ids.opt(i)).longValue());
            Object last = o.opt("last");
            return new WatchConfig(true, false, url, token, text(o, "name"), device, last instanceof Number ? Long.valueOf(((Number) last).longValue()) : null, seen);
        } catch (IOException | JSONException e) {
            return off("", false);
        }
    }

    /** Turns alerts on for this laptop. Another laptop (another code) starts with nothing seen. */
    static synchronized void begin(File file, String url, String token, String name) throws IOException {
        WatchConfig old = load(file);
        boolean same = old.on && old.token.equals(token);
        save(file, new WatchConfig(true, false, url, token, Protocol.clean(name, 40), old.device, same ? old.last : null, same ? old.seen : new ArrayList<Long>()));
    }

    /** Turns alerts off and forgets the address and the code. Fails only when the file can't even be deleted. */
    static synchronized void erase(File file) throws IOException {
        turnOff(file, off(load(file).device, false));
    }

    // Off must work on a full phone too: no file also means off.
    private static void turnOff(File file, WatchConfig off) throws IOException {
        try {
            save(file, off);
        } catch (IOException e) {
            if (!file.delete() && file.exists()) throw e;
        }
    }

    /** As erase(), because the laptop refused this code. false if alerts are off or paired differently by now. */
    static synchronized boolean refuse(File file, String token) throws IOException {
        WatchConfig c = load(file);
        if (!c.on || !c.token.equals(token)) return false;
        turnOff(file, off(c.device, true));
        return true;
    }

    /** After the first connection, so that the next one asks for what was missed in between. */
    static synchronized void connected(File file, String token) throws IOException {
        WatchConfig c = load(file);
        if (!c.on || c.last != null || !c.token.equals(token)) return;
        save(file, new WatchConfig(true, false, c.url, c.token, c.name, c.device, 0L, c.seen));
    }

    /** false if alerts are off or paired differently by now. */
    static synchronized boolean sawAlert(File file, String token, long id) throws IOException {
        WatchConfig c = load(file);
        if (!c.on || !c.token.equals(token)) return false;
        Protocol.Seen seen = new Protocol.Seen(c.seen);
        seen.add(id);
        save(file, new WatchConfig(true, false, c.url, c.token, c.name, c.device, id, seen.ids()));
        return true;
    }

    // Written whole, then renamed over, so a phone switched off half-way keeps the old file.
    private static void save(File file, WatchConfig c) throws IOException {
        JSONObject o = new JSONObject();
        try {
            o.put("on", c.on).put("refused", c.refused).put("device", c.device.isEmpty() ? UUID.randomUUID().toString() : c.device);
            if (c.on) o.put("url", c.url).put("token", c.token).put("name", c.name).put("seen", new JSONArray(c.seen));
            if (c.last != null) o.put("last", c.last.longValue());
        } catch (JSONException e) {
            throw new IOException("settings");
        }
        File tmp = new File(file.getPath() + ".tmp");
        boolean saved = false;
        try {
            try (FileOutputStream out = new FileOutputStream(tmp)) {
                out.write(o.toString().getBytes(StandardCharsets.UTF_8));
                out.getFD().sync();
            }
            saved = tmp.renameTo(file);
        } finally {
            if (!saved) tmp.delete(); // it may hold the code
        }
        if (!saved) throw new IOException("rename");
    }

    private static String read(File file) throws IOException {
        try (InputStream in = new FileInputStream(file)) {
            ByteArrayOutputStream out = new ByteArrayOutputStream();
            byte[] buffer = new byte[4096];
            for (int n; (n = in.read(buffer)) > 0; ) out.write(buffer, 0, n);
            return new String(out.toByteArray(), StandardCharsets.UTF_8);
        }
    }

    private static String text(JSONObject o, String key) {
        Object v = o.opt(key);
        return v instanceof String ? (String) v : "";
    }

    @Override
    public String toString() {
        return "WatchConfig(on " + on + ", refused " + refused + ", last " + last + ")";
    }
}
