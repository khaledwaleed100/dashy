package dev.laptopdashboard.app.files;

import android.content.ContentResolver;
import android.content.ContentValues;
import android.content.Context;
import android.database.Cursor;
import android.media.MediaScannerConnection;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Environment;
import android.os.ParcelFileDescriptor;
import android.os.StatFs;
import android.provider.MediaStore;
import android.webkit.MimeTypeMap;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.util.Locale;
import java.util.UUID;
import java.util.regex.Pattern;

/** Writes a received file into Download/Rabtix. Nothing shows under its real name until it is whole. */
final class Saver {

    private static final Pattern PART = Pattern.compile("dashy-[0-9a-f]{16}\\.part");

    private Saver() {}

    static long free() {
        try {
            return new StatFs(Environment.getExternalStorageDirectory().getPath()).getAvailableBytes();
        } catch (IllegalArgumentException e) {
            return 0;
        }
    }

    static TransferEngine.Sink create(Context context, String name) throws IOException {
        String cut = Offer.numbered(Offer.safeName(name), 1);
        return Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q ? media(context, cut) : plain(context, cut);
    }

    private static TransferEngine.Sink media(Context context, String name) throws IOException {
        ContentResolver resolver = context.getContentResolver();
        int dot = name.lastIndexOf('.');
        String type = dot < 0 ? null : MimeTypeMap.getSingleton().getMimeTypeFromExtension(name.substring(dot + 1).toLowerCase(Locale.ROOT));
        ContentValues v = new ContentValues();
        v.put(MediaStore.MediaColumns.DISPLAY_NAME, name);
        v.put(MediaStore.MediaColumns.MIME_TYPE, type == null ? "application/octet-stream" : type); // a matching type keeps the ending
        v.put(MediaStore.MediaColumns.RELATIVE_PATH, TransferEngine.WHERE);
        v.put(MediaStore.MediaColumns.IS_PENDING, 1);
        Uri row;
        FileOutputStream out;
        ParcelFileDescriptor fd;
        try {
            row = resolver.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, v);
            if (row == null) throw new IOException("insert");
            fd = resolver.openFileDescriptor(row, "w");
            if (fd == null) {
                resolver.delete(row, null, null);
                throw new IOException("open");
            }
            out = new FileOutputStream(fd.getFileDescriptor());
        } catch (RuntimeException e) {
            throw new IOException("insert");
        }
        return new TransferEngine.Sink() {
            @Override
            public void write(byte[] bytes) throws IOException {
                out.write(bytes);
            }

            @Override
            public String finish() throws IOException {
                try {
                    out.getFD().sync();
                    out.close();
                    fd.close();
                    ContentValues done = new ContentValues();
                    done.put(MediaStore.MediaColumns.IS_PENDING, 0);
                    if (resolver.update(row, done, null, null) != 1) throw new IOException("publish");
                } catch (RuntimeException e) {
                    throw new IOException("publish");
                }
                return name;
            }

            @Override
            public void abort() {
                try {
                    out.close();
                    fd.close();
                } catch (IOException e) {
                    // the row goes anyway
                }
                try {
                    resolver.delete(row, null, null);
                } catch (RuntimeException e) {
                    // removed by cleanUp() the next time
                }
            }
        };
    }

    @SuppressWarnings("deprecation") // Android 7 to 9 have only the public folder
    private static File folder() {
        return new File(Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOWNLOADS), "Rabtix");
    }

    private static TransferEngine.Sink plain(Context context, String name) throws IOException {
        File folder = folder();
        if (!folder.isDirectory() && !folder.mkdirs()) throw new IOException("folder");
        File part = new File(folder, "dashy-" + UUID.randomUUID().toString().replace("-", "").substring(0, 16) + ".part");
        FileOutputStream out = new FileOutputStream(part);
        return new TransferEngine.Sink() {
            @Override
            public void write(byte[] bytes) throws IOException {
                out.write(bytes);
            }

            @Override
            public String finish() throws IOException {
                out.getFD().sync();
                out.close();
                for (int n = 1; n < 1000; n++) {
                    File to = new File(folder, Offer.numbered(name, n));
                    if (to.exists()) continue; // never over an existing file
                    if (!part.renameTo(to)) break;
                    MediaScannerConnection.scanFile(context, new String[] { to.getPath() }, null, null);
                    return to.getName();
                }
                throw new IOException("name");
            }

            @Override
            public void abort() {
                try {
                    out.close();
                } catch (IOException e) {
                    // deleted below
                }
                part.delete();
            }
        };
    }

    /** Parts left by a transfer that Android ended. Only call while nothing is being received. */
    @SuppressWarnings("deprecation") // setIncludePending is Android 10's way
    static void cleanUp(Context context) {
        try {
            if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q) {
                File[] files = folder().listFiles();
                if (files != null) for (File f : files) if (PART.matcher(f.getName()).matches()) f.delete();
                return;
            }
            ContentResolver resolver = context.getContentResolver();
            Uri all = MediaStore.Downloads.EXTERNAL_CONTENT_URI;
            String[] columns = { MediaStore.MediaColumns._ID };
            String where = MediaStore.MediaColumns.IS_PENDING + "=1 AND " + MediaStore.MediaColumns.OWNER_PACKAGE_NAME + "=? AND "
                + MediaStore.MediaColumns.RELATIVE_PATH + " LIKE ?";
            String[] args = { context.getPackageName(), TransferEngine.WHERE + "%" };
            Cursor cursor;
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
                Bundle q = new Bundle();
                q.putString(ContentResolver.QUERY_ARG_SQL_SELECTION, where);
                q.putStringArray(ContentResolver.QUERY_ARG_SQL_SELECTION_ARGS, args);
                q.putInt(MediaStore.QUERY_ARG_MATCH_PENDING, MediaStore.MATCH_INCLUDE);
                cursor = resolver.query(all, columns, q, null);
            } else {
                cursor = resolver.query(MediaStore.setIncludePending(all), columns, where, args, null);
            }
            try (Cursor c = cursor) {
                while (c != null && c.moveToNext()) resolver.delete(Uri.withAppendedPath(all, String.valueOf(c.getLong(0))), null, null);
            }
        } catch (RuntimeException e) {
            // Android removes old pending files itself after a week
        }
    }
}
