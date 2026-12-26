package dev.laptopdashboard.app.files;

import android.Manifest;
import android.app.Activity;
import android.content.ClipData;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.os.SystemClock;
import androidx.activity.result.ActivityResult;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;
import java.io.IOException;
import java.security.SecureRandom;
import java.util.ArrayList;
import java.util.List;
import org.json.JSONException;
import org.json.JSONObject;

/** What the Files page sees (Contract C). It only shows state: the service moves the bytes. */
@CapacitorPlugin(name = "Files", permissions = @Permission(alias = "storage", strings = { Manifest.permission.WRITE_EXTERNAL_STORAGE }))
public class FilesPlugin extends Plugin {

    private static final long EVERY = 500;
    private final Handler main = new Handler(Looper.getMainLooper());
    private long toldAt; // main thread
    private boolean telling;

    private final Runnable tell = () -> main.post(() -> {
        if (telling) return;
        telling = true;
        main.postDelayed(() -> {
            telling = false;
            toldAt = SystemClock.elapsedRealtime();
            JSObject s = current();
            if (s != null) notifyListeners("change", s);
        }, Math.max(0, toldAt + EVERY - SystemClock.elapsedRealtime()));
    });

    @Override
    public void load() {
        TransferService.listener = tell;
        Offers.listener = tell;
        TransferService.hub(getContext());
    }

    @Override
    protected void handleOnResume() {
        Offers.inView = true;
    }

    @Override
    protected void handleOnPause() {
        Offers.inView = false;
    }

    @Override
    protected void handleOnDestroy() {
        Offers.inView = false;
        TransferService.listener = null;
        Offers.listener = null;
    }

    @PluginMethod
    public void setPairing(PluginCall call) {
        String url = call.getString("url"), token = call.getString("id") + ":" + call.getString("key"), name = call.getString("name", "");
        TransferService.run(getContext(), engine -> {
            Pairing old = Pairing.load(getContext());
            if (old.paired() && !old.token.equals(token)) forget(engine);
            try {
                Pairing.save(Pairing.file(getContext()), url, token, name);
                call.resolve();
            } catch (IOException e) {
                call.reject("Couldn't save the pairing on this phone.");
            }
        });
    }

    @PluginMethod
    public void clearPairing(PluginCall call) {
        TransferService.run(getContext(), engine -> {
            forget(engine);
            try {
                Pairing.clear(Pairing.file(getContext()));
                call.resolve();
            } catch (IOException e) {
                call.reject("Couldn't forget the pairing. Try again.");
            }
        });
    }

    private void forget(TransferEngine engine) {
        Offers.clear(getContext());
        engine.reset();
        engine.clear();
    }

    @PluginMethod
    public void pick(PluginCall call) {
        Intent intent = new Intent(Intent.ACTION_OPEN_DOCUMENT)
            .addCategory(Intent.CATEGORY_OPENABLE)
            .setType("*/*")
            .putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true);
        startActivityForResult(call, intent, "picked");
    }

    @ActivityCallback
    private void picked(PluginCall call, ActivityResult result) {
        if (call == null) return;
        List<Uri> chosen = new ArrayList<>();
        Intent data = result.getData();
        if (result.getResultCode() == Activity.RESULT_OK && data != null) {
            ClipData clip = data.getClipData();
            if (clip != null) for (int i = 0; i < clip.getItemCount(); i++) chosen.add(clip.getItemAt(i).getUri());
            else if (data.getData() != null) chosen.add(data.getData());
        }
        if (chosen.size() > Offer.MAX_FILES) {
            call.reject("Pick 100 files or fewer.");
            return;
        }
        JSArray files = new JSArray();
        for (Uri uri : chosen) {
            try {
                getContext().getContentResolver().takePersistableUriPermission(uri, Intent.FLAG_GRANT_READ_URI_PERMISSION);
            } catch (SecurityException e) {
                // readable for as long as the app runs
            }
            try {
                files.put(Sources.add(uri, false).json());
            } catch (IOException e) {
                call.reject(e.getMessage());
                return;
            }
        }
        call.resolve(new JSObject().put("files", (Object) files));
    }

    @PluginMethod
    public void send(PluginCall call) {
        JSArray refs = call.getArray("refs");
        ArrayList<String> wanted = new ArrayList<>();
        ClipData clip = null;
        for (int i = 0; refs != null && i < refs.length() && i <= Offer.MAX_FILES; i++) {
            Sources.Picked p = Sources.get(refs.optString(i));
            if (p == null) {
                call.reject("Choose the files again.");
                return;
            }
            wanted.add(p.ref);
            // the permission another app gave travels with the service
            if (clip == null) clip = ClipData.newRawUri("", p.uri);
            else clip.addItem(new ClipData.Item(p.uri));
        }
        if (wanted.isEmpty() || wanted.size() > Offer.MAX_FILES) {
            call.reject(Wire.LIST);
            return;
        }
        if (!Pairing.load(getContext()).paired()) {
            call.reject("Pair with your laptop first.");
            return;
        }
        byte[] random = new byte[12];
        new SecureRandom().nextBytes(random);
        StringBuilder id = new StringBuilder();
        for (byte b : random) id.append(String.format(java.util.Locale.ROOT, "%02x", b & 0xff));
        Intent intent = new Intent(getContext(), TransferService.class).setAction(TransferService.SEND)
            .putExtra(TransferService.ID, id.toString())
            .putStringArrayListExtra(TransferService.REFS, wanted)
            .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
        intent.setClipData(clip);
        if (TransferService.start(getContext(), intent)) call.resolve(new JSObject().put("id", id.toString()));
        else call.reject("Android didn't let the files start. Open Rabtix and try again.");
    }

    @PluginMethod
    public void answer(PluginCall call) {
        boolean accept = Boolean.TRUE.equals(call.getBoolean("accept", false));
        if (accept && Build.VERSION.SDK_INT < Build.VERSION_CODES.Q
            && getContext().checkSelfPermission(Manifest.permission.WRITE_EXTERNAL_STORAGE) != PackageManager.PERMISSION_GRANTED) {
            requestPermissionForAlias("storage", call, "storageAnswered");
            return;
        }
        reply(call, accept);
    }

    @PermissionCallback
    private void storageAnswered(PluginCall call) {
        if (getPermissionState("storage") == PermissionState.GRANTED) reply(call, true);
        else call.reject("Allow storage so Rabtix can save the files.");
    }

    private void reply(PluginCall call, boolean accept) {
        Offer offer = Offers.take(getContext(), call.getString("offerId", ""));
        if (offer == null) {
            call.reject(Wire.UNKNOWN);
            return;
        }
        if (!accept) {
            QuickAnswer.send(getContext().getApplicationContext(), "xfer.answer", Offers.answer(offer.id, false, false), () -> {});
        } else if (!TransferService.start(getContext(), new Intent(getContext(), TransferService.class)
            .setAction(TransferService.RECEIVE).putExtra(TransferService.OFFER, offer.json().toString()))) {
            call.reject("Android didn't let the files start. Open Rabtix and try again.");
            return;
        }
        call.resolve();
    }

    @PluginMethod
    public void cancel(PluginCall call) {
        String id = call.getString("id", "");
        TransferService.run(getContext(), engine -> {
            engine.cancel(id);
            call.resolve();
        });
    }

    @PluginMethod
    public void clear(PluginCall call) {
        TransferService.run(getContext(), engine -> {
            engine.clear();
            call.resolve();
        });
    }

    @PluginMethod
    public void state(PluginCall call) {
        JSObject s = current();
        if (s != null) call.resolve(s);
        else call.reject("Couldn't read the transfers.");
    }

    @PluginMethod
    public void pushed(PluginCall call) {
        JSONObject m = Wire.parse(call.getString("message"));
        if (m != null && "offer".equals(m.opt("type"))) Offers.received(getContext(), m);
        else if (m != null && "offerEnd".equals(m.opt("type"))) Offers.ended(getContext(), m.optString("offerId"));
        call.resolve();
    }

    private JSObject current() {
        try {
            JSArray transfers = new JSArray(TransferService.snapshot().toString());
            JSArray offers = new JSArray();
            for (JSONObject o : Offers.list()) offers.put(o);
            return new JSObject().put("transfers", (Object) transfers).put("offers", (Object) offers).put("free", Saver.free());
        } catch (JSONException e) {
            return null;
        }
    }
}
