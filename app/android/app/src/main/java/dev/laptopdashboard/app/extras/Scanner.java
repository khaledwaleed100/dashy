package dev.laptopdashboard.app.extras;

import android.content.Context;
import com.google.mlkit.vision.documentscanner.GmsDocumentScannerOptions;
import java.io.File;
import java.text.SimpleDateFormat;
import java.util.Date;
import java.util.Locale;

/** What the document scanner needs around it. The scanning itself is Google's, on the phone. */
final class Scanner {

    static final String NO_PLAY = "Scanning needs Google Play services, and this phone doesn't have them.";
    static final String CANT = "This phone can't scan documents.";
    static final String CONNECT = "Connect to the internet once so Google can add the scanner, then try again.";
    static final String FAILED = "The scanner couldn't start. Try again.";
    private static final long DAY = 24 * 3_600_000L;

    private Scanner() {}

    static GmsDocumentScannerOptions options() {
        return new GmsDocumentScannerOptions.Builder()
            .setScannerMode(GmsDocumentScannerOptions.SCANNER_MODE_FULL)
            .setGalleryImportAllowed(false)
            .setPageLimit(30)
            .setResultFormats(GmsDocumentScannerOptions.RESULT_FORMAT_PDF)
            .build();
    }

    static File folder(Context context) {
        return new File(context.getCacheDir(), "scans");
    }

    static String name(long millis) {
        return "Scan " + new SimpleDateFormat("yyyy-MM-dd HH.mm", Locale.ROOT).format(new Date(millis)) + ".pdf";
    }

    /** Scans lie one to a folder, so that two of the same minute keep their names. Removes those over a day old. */
    static void cleanOld(File dir, long now) {
        File[] folders = dir.listFiles();
        if (folders == null) return;
        for (File folder : folders) {
            File[] files = folder.listFiles();
            if (files != null) {
                for (File f : files) if (now - f.lastModified() > DAY) f.delete();
            }
            folder.delete(); // only if empty
        }
    }
}
