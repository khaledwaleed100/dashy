package dev.laptopdashboard.app.files;

import android.content.ContentResolver;
import android.content.Context;
import android.content.Intent;
import android.content.res.AssetFileDescriptor;
import android.database.Cursor;
import android.net.Uri;
import android.provider.OpenableColumns;
import java.io.File;
import java.io.IOException;
import java.io.InputStream;
import java.util.LinkedHashMap;
import java.util.UUID;
import org.json.JSONException;
import org.json.JSONObject;

/** The files of this phone that may be sent. The page and the service know them by ref only, never by address. */
public final class Sources {

    private static final String SAVE_FIRST = "Save that file on the phone first, then send it.";
    private static final String CANT = "That file can't be sent.";
    private static final int KEEP = 500;

    public static final class Picked {

        public final String ref, name;
        public final long size;
        final Uri uri;

        private Picked(String ref, String name, long size, Uri uri) {
            this.ref = ref;
            this.name = name;
            this.size = size;
            this.uri = uri;
        }

        public JSONObject json() {
            try {
                return new JSONObject().put("ref", ref).put("name", name).put("size", size);
            } catch (JSONException e) {
                throw new IllegalStateException("picked");
            }
        }

        @Override
        public String toString() {
            return "Picked(" + size + " bytes)";
        }
    }

    private static final LinkedHashMap<String, Picked> picked = new LinkedHashMap<>();
    private static final java.util.HashMap<String, File> temporary = new java.util.HashMap<>(); // ref: a file we made
    private static Context app;

    private Sources() {}

    public static synchronized void init(Context context) {
        app = context.getApplicationContext();
    }

    /** ours: the app made this file itself (a scan). Otherwise the app's own files are refused. */
    public static synchronized Picked add(Uri uri, boolean ours) throws IOException {
        String authority = uri == null ? null : uri.getAuthority();
        if (authority == null || !ContentResolver.SCHEME_CONTENT.equals(uri.getScheme()) || (!ours && authority.contains(app.getPackageName()))) {
            throw new IOException(CANT);
        }
        ContentResolver resolver = app.getContentResolver();
        String name = null;
        long size = -1;
        try {
            try (Cursor c = resolver.query(uri, new String[] { OpenableColumns.DISPLAY_NAME, OpenableColumns.SIZE }, null, null, null)) {
                if (c != null && c.moveToFirst()) {
                    int n = c.getColumnIndex(OpenableColumns.DISPLAY_NAME), s = c.getColumnIndex(OpenableColumns.SIZE);
                    if (n >= 0) name = c.getString(n);
                    if (s >= 0 && !c.isNull(s)) size = c.getLong(s);
                }
            }
            if (size < 0) {
                try (AssetFileDescriptor d = resolver.openAssetFileDescriptor(uri, "r")) {
                    if (d != null) size = d.getLength(); // UNKNOWN_LENGTH is -1
                }
            }
        } catch (RuntimeException e) { // no permission, or a provider that misbehaves
            throw new IOException(CANT);
        }
        if (size < 0) throw new IOException(SAVE_FIRST);
        Picked p = new Picked(UUID.randomUUID().toString(), Offer.numbered(Offer.safeName(name == null ? "" : name), 1), size, uri);
        if (picked.size() >= KEEP) picked.remove(picked.keySet().iterator().next());
        picked.put(p.ref, p);
        return p;
    }

    public static synchronized Picked get(String ref) {
        return picked.get(ref);
    }

    /** A file the app made for sending (a scan): removed, with its folder, when its transfer is over. */
    public static synchronized void deleteWhenDone(String ref, File file) {
        temporary.put(ref, file);
    }

    /** The transfer is over: forget it, and give back the lasting permission the picker gave. */
    static synchronized void release(String ref) {
        File made = temporary.remove(ref);
        if (made != null && made.delete()) made.getParentFile().delete();
        Picked p = picked.remove(ref);
        if (p == null) return;
        for (Picked other : picked.values()) if (other.uri.equals(p.uri)) return;
        try {
            app.getContentResolver().releasePersistableUriPermission(p.uri, Intent.FLAG_GRANT_READ_URI_PERMISSION);
        } catch (RuntimeException e) {
            // there was none: shared by another app
        }
    }

    /** Reads forwards; an earlier place means opening it again. */
    static TransferEngine.Source open(String ref) throws IOException {
        Picked p = get(ref);
        if (p == null) throw new IOException("gone");
        ContentResolver resolver = app.getContentResolver();
        return new TransferEngine.Source() {
            private InputStream in;
            private long at;

            @Override
            public int read(long offset, byte[] into) throws IOException {
                try {
                    if (in == null || offset < at) {
                        close();
                        in = resolver.openInputStream(p.uri);
                        at = 0;
                        if (in == null) throw new IOException("gone");
                    }
                    while (at < offset) {
                        long skipped = in.skip(offset - at);
                        if (skipped <= 0) {
                            if (in.read() < 0) return 0;
                            skipped = 1;
                        }
                        at += skipped;
                    }
                    int n = 0;
                    for (int got; n < into.length && (got = in.read(into, n, into.length - n)) >= 0; ) n += got;
                    at += n;
                    return n;
                } catch (RuntimeException e) {
                    throw new IOException("read");
                }
            }

            @Override
            public void close() {
                try {
                    if (in != null) in.close();
                } catch (IOException e) {
                    // nothing to save
                }
                in = null;
            }
        };
    }
}
