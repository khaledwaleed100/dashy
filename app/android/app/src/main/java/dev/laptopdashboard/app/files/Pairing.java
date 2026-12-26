package dev.laptopdashboard.app.files;

import android.content.Context;
import dev.laptopdashboard.app.net.PrivateFile;
import dev.laptopdashboard.app.net.SecureSocket;
import java.io.File;
import java.io.IOException;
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
        return url.startsWith("ws://") && url.length() > 5 && SecureSocket.isCredential(token); // "id:key"
    }

    static File file(Context context) {
        return new File(context.getNoBackupFilesDir(), "files.json");
    }

    public static Pairing load(Context context) {
        return load(file(context));
    }

    /** Never fails: a missing or damaged file means not paired. */
    static synchronized Pairing load(File file) {
        try {
            JSONObject o = new JSONObject(PrivateFile.read(file));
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

    private static void write(File file, Pairing p) throws IOException {
        try {
            PrivateFile.write(file, new JSONObject().put("url", p.url).put("token", p.token).put("name", p.name).put("device", p.device).toString());
        } catch (JSONException e) {
            throw new IOException("settings");
        }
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
