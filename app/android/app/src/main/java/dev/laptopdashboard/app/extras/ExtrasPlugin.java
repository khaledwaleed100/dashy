package dev.laptopdashboard.app.extras;

import android.app.Activity;
import android.net.NetworkCapabilities;
import android.net.ConnectivityManager;
import android.content.pm.PackageManager;
import android.app.ActivityManager;
import android.content.ActivityNotFoundException;
import android.content.ClipData;
import android.content.ClipboardManager;
import android.content.Context;
import android.content.Intent;
import android.net.Uri;
import android.os.Handler;
import android.os.Looper;
import android.os.Parcelable;
import androidx.activity.result.ActivityResult;
import androidx.activity.result.ActivityResultLauncher;
import androidx.activity.result.IntentSenderRequest;
import androidx.activity.result.contract.ActivityResultContracts;
import androidx.core.content.FileProvider;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.google.mlkit.vision.documentscanner.GmsDocumentScanning;
import com.google.mlkit.vision.documentscanner.GmsDocumentScanningResult;
import dev.laptopdashboard.app.files.Links;
import dev.laptopdashboard.app.files.Sources;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import org.json.JSONException;
import org.json.JSONObject;

/** Sharing into Rabtix, the document scanner, links and the clipboard (Contract C). */
@CapacitorPlugin(name = "Extras")
public class ExtrasPlugin extends Plugin {

    public static final String USED = "dashy.used"; // on an intent that has been handled
    private static final String NOT_SCANNED = "The scan couldn't be saved. Try again.";

    private final ExecutorService worker = Executors.newSingleThreadExecutor(); // keeps the page's thread free
    private final Handler main = new Handler(Looper.getMainLooper());
    private ShareInbox inbox;
    private ActivityResultLauncher<IntentSenderRequest> scanner;
    private PluginCall scanning; // main thread

    @Override
    public void load() {
        Context app = getContext().getApplicationContext();
        inbox = new ShareInbox(app.getPackageName());
        scanner = bridge.registerForActivityResult(new ActivityResultContracts.StartIntentSenderForResult(), this::scanned);
        worker.execute(() -> Scanner.cleanOld(Scanner.folder(app), System.currentTimeMillis()));
        Ringer.recover(app);
        shared(getActivity().getIntent());
    }

    @Override
    protected void handleOnNewIntent(Intent intent) {
        shared(intent);
    }

    @Override
    protected void handleOnResume() {
        SentNotes.inView = true;
    }

    @Override
    protected void handleOnPause() {
        SentNotes.inView = false;
    }

    @Override
    protected void handleOnDestroy() {
        SentNotes.inView = false;
        worker.shutdown();
    }

    private void shared(Intent intent) {
        if (intent == null || !ShareInbox.isShare(intent.getAction())) return;
        boolean used = intent.getBooleanExtra(USED, false);
        intent.putExtra(USED, true);
        List<String> uris = new ArrayList<>();
        CharSequence text = null;
        try {
            if (Intent.ACTION_SEND_MULTIPLE.equals(intent.getAction())) {
                ArrayList<Parcelable> streams = intent.getParcelableArrayListExtra(Intent.EXTRA_STREAM);
                if (streams != null) for (Object s : streams) uris.add(s instanceof Uri ? s.toString() : "");
            } else {
                Parcelable stream = intent.getParcelableExtra(Intent.EXTRA_STREAM);
                if (stream != null) uris.add(stream instanceof Uri ? stream.toString() : "");
            }
            text = intent.getCharSequenceExtra(Intent.EXTRA_TEXT);
        } catch (RuntimeException e) { // extras no app should send
            uris.add("");
        }
        CharSequence words = text;
        String action = intent.getAction();
        int flags = intent.getFlags();
        worker.execute(() -> {
            if (inbox.take(action, flags, used, uris, words, uri -> Sources.add(Uri.parse(uri), false).json())) {
                notifyListeners("shared", new JSObject(), true);
            }
        });
    }

    @PluginMethod
    public void shared(PluginCall call) {
        worker.execute(() -> { // after any share still being read
            try {
                call.resolve(new JSObject(inbox.handOver().toString()));
            } catch (JSONException e) {
                call.reject("Couldn't read what was shared.");
            }
        });
    }

    /** Why this phone can't, or null. */
    private static String missing(Context context) {
        ActivityManager.MemoryInfo memory = new ActivityManager.MemoryInfo();
        ((ActivityManager) context.getSystemService(Context.ACTIVITY_SERVICE)).getMemoryInfo(memory);
        if (memory.totalMem < 1_700_000_000L) return Scanner.CANT;
        try {
            // the manifest's <queries> lets Android 11 and newer answer this
            if (context.getPackageManager().getApplicationInfo("com.google.android.gms", 0).enabled) return null;
        } catch (PackageManager.NameNotFoundException e) {
            // not there
        }
        return Scanner.NO_PLAY;
    }

    /** For a scanner that didn't start: Google adds it the first time, over the internet. */
    private static String why(Context context) {
        ConnectivityManager c = (ConnectivityManager) context.getSystemService(Context.CONNECTIVITY_SERVICE);
        NetworkCapabilities n = c.getNetworkCapabilities(c.getActiveNetwork());
        return n == null || !n.hasCapability(NetworkCapabilities.NET_CAPABILITY_VALIDATED) ? Scanner.CONNECT : Scanner.FAILED;
    }

    @PluginMethod
    public void scan(PluginCall call) {
        main.post(() -> {
            if (scanning != null) {
                call.reject("The scanner is already open.");
                return;
            }
            String missing = missing(getContext());
            if (missing != null) {
                call.reject(missing);
                return;
            }
            scanning = call;
            try {
                GmsDocumentScanning.getClient(Scanner.options()).getStartScanIntent(getActivity())
                    .addOnSuccessListener(sender -> {
                        try {
                            scanner.launch(new IntentSenderRequest.Builder(sender).build());
                        } catch (RuntimeException e) {
                            scanFailed(Scanner.FAILED);
                        }
                    })
                    .addOnFailureListener(e -> scanFailed(why(getContext())));
            } catch (RuntimeException e) {
                scanFailed(Scanner.FAILED);
            }
        });
    }

    private void scanFailed(String message) {
        if (scanning != null) scanning.reject(message);
        scanning = null;
    }

    private void scanned(ActivityResult result) {
        PluginCall call = scanning;
        scanning = null;
        if (call == null) return; // the app was ended while the scanner was open
        GmsDocumentScanningResult scan = result.getResultCode() == Activity.RESULT_OK
            ? GmsDocumentScanningResult.fromActivityResultIntent(result.getData()) : null;
        GmsDocumentScanningResult.Pdf pdf = scan == null ? null : scan.getPdf();
        if (pdf == null) {
            call.resolve(new JSObject().put("cancelled", true));
            return;
        }
        Context app = getContext().getApplicationContext();
        Uri from = pdf.getUri();
        int pages = pdf.getPageCount();
        worker.execute(() -> {
            try {
                Sources.Picked p = keep(app, from);
                call.resolve(new JSObject().put("file", (Object) new JSObject(p.json().put("pages", pages).toString())));
            } catch (IOException | JSONException | RuntimeException e) {
                call.reject(NOT_SCANNED);
            }
        });
    }

    /** A copy of the PDF in the app's cache, under a name that says when. */
    private static Sources.Picked keep(Context app, Uri from) throws IOException {
        long now = System.currentTimeMillis();
        File folder = new File(Scanner.folder(app), Long.toString(now));
        if (!folder.mkdirs() && !folder.isDirectory()) throw new IOException(NOT_SCANNED);
        File copy = new File(folder, Scanner.name(now));
        try (InputStream in = app.getContentResolver().openInputStream(from); OutputStream out = new FileOutputStream(copy)) {
            if (in == null) throw new IOException(NOT_SCANNED);
            byte[] b = new byte[65_536];
            for (int n; (n = in.read(b)) >= 0; ) out.write(b, 0, n);
        }
        Sources.Picked p = Sources.add(FileProvider.getUriForFile(app, app.getPackageName() + ".fileprovider", copy), true);
        Sources.deleteWhenDone(p.ref, copy);
        return p;
    }

    @PluginMethod
    public void openLink(PluginCall call) {
        String link = Links.parse(call.getString("url"));
        if (link == null) {
            call.reject("That isn't a web link.");
            return;
        }
        try {
            getContext().startActivity(SentNotes.view(link));
            call.resolve();
        } catch (ActivityNotFoundException | SecurityException e) {
            call.reject("There is no app on this phone to open links.");
        }
    }

    @PluginMethod
    public void copy(PluginCall call) {
        String text = call.getString("text");
        if (text == null || text.length() > 100_000) {
            call.reject("That text can't be copied.");
            return;
        }
        try {
            ((ClipboardManager) getContext().getSystemService(Context.CLIPBOARD_SERVICE)).setPrimaryClip(ClipData.newPlainText("Rabtix", text));
            call.resolve();
        } catch (RuntimeException e) {
            call.reject("That text can't be copied.");
        }
    }

    @PluginMethod
    public void sentSeen(PluginCall call) {
        String id = call.getString("id");
        if (id != null && id.matches("[0-9a-f]{24}")) SentNotes.seen(getContext(), id);
        call.resolve();
    }
}
