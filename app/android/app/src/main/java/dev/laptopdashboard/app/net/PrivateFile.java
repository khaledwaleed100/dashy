package dev.laptopdashboard.app.net;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;

/** A small text file that may hold the pairing code. */
public final class PrivateFile {

    private static final int MAX = 65_536; // far more than either file ever holds

    private PrivateFile() {}

    public static String read(File file) throws IOException {
        try (InputStream in = new FileInputStream(file)) {
            ByteArrayOutputStream out = new ByteArrayOutputStream();
            byte[] buffer = new byte[4096];
            for (int n; (n = in.read(buffer)) > 0 && out.size() < MAX; ) out.write(buffer, 0, n);
            return new String(out.toByteArray(), StandardCharsets.UTF_8);
        }
    }

    /** Written whole, then renamed over, so a phone switched off half-way keeps the old file. */
    public static void write(File file, String text) throws IOException {
        File tmp = new File(file.getPath() + ".tmp");
        boolean saved = false;
        try {
            try (FileOutputStream out = new FileOutputStream(tmp)) {
                out.write(text.getBytes(StandardCharsets.UTF_8));
                out.getFD().sync();
            }
            saved = tmp.renameTo(file);
        } finally {
            if (!saved) tmp.delete(); // it may hold the code
        }
        if (!saved) throw new IOException("rename");
    }
}
