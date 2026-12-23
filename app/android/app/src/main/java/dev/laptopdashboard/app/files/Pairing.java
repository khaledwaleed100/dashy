package dev.laptopdashboard.app.files;

import android.content.Context;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.util.UUID;
import org.json.JSONException;
import org.json.JSONObject;

/** The file service's own copy of the pairing, and this phone's name for itself (device). */
public final class Pairing {

    public final String url, token, name, device; // name: the laptop's

    private Pairing(String url, String token, String name, String device) {
        this.url = url;
        this.token = token;
        this.name = name;
        this.device = device;
    }

    public boolean paired() {
        return url.startsWith("ws://") && url.length() > 5 && !token.isEmpty();
    }

    static File file(Context context) {
        return new File(context.getNoBackupFilesDir(), "files.json");
    }

    public static Pairing load(Context context) {
        return load(file(context));
    }

    /** Never fails: a missing or damaged file means not paired. */
    static synchronized Pairing load(File file) {
        try (InputStream in = new FileInputStream(file)) {
            ByteArrayOutputStream out = new ByteArrayOutputStream();
            byte[] b = new byte[4096];
            for (int n; (n = in.read(b)) > 0 && out.size() < 65_536; ) out.write(b, 0, n);
            JSONObject o = new JSONObject(new String(out.toByteArray(), StandardCharsets.UTF_8));
            return new Pairing(text(o, "url"), text(o, "token"), text(o, "name"), text(o, "device"));
        } catch (IOException | JSONException e) {
            return new Pairing("", "", "", "");
        }
    }

    static synchronized void save(File file, String url, String token, String name) throws IOException {
        String device = load(file).device;
        Pairing p = new Pairing(url == null ? "" : url, token == null ? "" : token, Wire.clean(name, 40),
            device.isEmpty() ? UUID.randomUUID().toString() : device);
        if (!p.paired()) throw new IOException("pairing");
        write(file, p);
    }

    /** Forgets the address and the code. Works on a full phone too: no file also means not paired. */
    static synchronized void clear(File file) throws IOException {
        try {
            write(file, new Pairing("", "", "", load(file).device));
        } catch (IOException e) {
            if (!file.delete() && file.exists()) throw e;
        }
    }

    // Written whole, then renamed over, so a phone switched off half-way keeps the old file.
    private static void write(File file, Pairing p) throws IOException {
        File tmp = new File(file.getPath() + ".tmp");
        boolean saved = false;
        try {
            try (FileOutputStream out = new FileOutputStream(tmp)) {
                JSONObject o = new JSONObject().put("url", p.url).put("token", p.token).put("name", p.name).put("device", p.device);
                out.write(o.toString().getBytes(StandardCharsets.UTF_8));
                out.getFD().sync();
            }
            saved = tmp.renameTo(file);
        } catch (JSONException e) {
            throw new IOException("settings");
        } finally {
            if (!saved) tmp.delete(); // it may hold the code
        }
        if (!saved) throw new IOException("rename");
    }

    private static String text(JSONObject o, String key) {
        Object v = o.opt(key);
        return v instanceof String ? (String) v : "";
    }

    @Override
    public String toString() {
        return "Pairing(paired " + paired() + ")";
    }
}
