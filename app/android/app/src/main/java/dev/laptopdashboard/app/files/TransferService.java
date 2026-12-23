package dev.laptopdashboard.app.files;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.net.ConnectivityManager;
import android.net.Network;
import android.net.NetworkCapabilities;
import android.net.NetworkRequest;
import android.net.Uri;
import android.net.wifi.WifiManager;
import android.os.Build;
import android.os.Handler;
import android.os.HandlerThread;
import android.os.IBinder;
import android.os.PowerManager;
import android.os.SystemClock;
import android.util.Base64;
import android.util.Log;
import dev.laptopdashboard.app.MainActivity;
import dev.laptopdashboard.app.R;
import dev.laptopdashboard.app.net.LaptopNet;
import java.io.IOException;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import okhttp3.Response;
import okhttp3.WebSocket;
import okhttp3.WebSocketListener;
import org.json.JSONArray;
import org.json.JSONObject;

/**
 * Keeps the phone awake and in view while files move. The engine and its thread belong to the process, not to the
 * service, so that the list of transfers outlives it. Logs never contain addresses, codes or file names.
 */
public class TransferService extends Service {

    static final String SEND = "send", RECEIVE = "receive", CANCEL = "cancel";
    static final String ID = "id", REFS = "refs", OFFER = "offer";
    static final String CHANNEL_TRANSFERS = "transfers", CHANNEL_OFFERS = "offers";
    private static final String TAG = "DashyFiles";
    private static final int NOTE_RUNNING = 10, NOTE_END = 11;

    private static Handler hub;
    private static TransferEngine engine; // hub thread only
    private static volatile JSONArray snapshot = new JSONArray();
    private static volatile Set<String> ids = new HashSet<>();
    private static volatile TransferService instance;
    static volatile Runnable listener;
    private static final Map<String, List<String>> refs = new HashMap<>(); // hub thread only: files to let go of
    private static final Set<String> announced = new HashSet<>(); // hub thread only

    private PowerManager.WakeLock wakeLock;
    private WifiManager.WifiLock wifiLock;
    private ConnectivityManager.NetworkCallback networkCallback;
    private long shownAt; // hub thread only
    private boolean later;
    private volatile int startId;

    // ---- for the plugin and the offers, from any thread ----

    static synchronized Handler hub(Context context) {
        if (hub == null) {
            Context app = context.getApplicationContext();
            Sources.init(app);
            HandlerThread thread = new HandlerThread("dashy-files");
            thread.start();
            hub = new Handler(thread.getLooper());
            hub.post(() -> create(app));
        }
        return hub;
    }

    static JSONArray snapshot() {
        return snapshot;
    }

    static boolean has(String id) {
        return ids.contains(id);
    }

    interface Job {
        void run(TransferEngine engine);
    }

    static void run(Context context, Job job) {
        hub(context).post(() -> job.run(engine));
    }

    /** false when Android doesn't allow it (only from the app in view or a notification button). */
    static boolean start(Context context, Intent intent) {
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) context.startForegroundService(intent);
            else context.startService(intent);
            return true;
        } catch (IllegalStateException | SecurityException e) {
            Log.w(TAG, "start not allowed: " + e.getClass().getSimpleName());
            return false;
        }
    }

    static String laptop(Context context) {
        String name = Pairing.load(context).name;
        return name.isEmpty() ? "Your laptop" : name;
    }

    // ---- the engine's surroundings ----

    private static void create(Context app) {
        TransferEngine.Net net = events -> {
            Pairing pairing = Pairing.load(app);
            if (!pairing.paired()) return null;
            String hello = Wire.hello(pairing.token, pairing.device, Build.MODEL);
            try {
                WebSocket ws = LaptopNet.open(app, pairing.url, new WebSocketListener() {
                    @Override
                    public void onOpen(WebSocket socket, Response response) {
                        socket.send(hello);
                    }

                    @Override
                    public void onMessage(WebSocket socket, String raw) {
                        hub.post(() -> events.message(raw));
                    }

                    @Override
                    public void onClosing(WebSocket socket, int code, String reason) {
                        hub.post(() -> events.closed(code, reason));
                    }

                    @Override
                    public void onFailure(WebSocket socket, Throwable t, Response response) {
                        Log.i(TAG, "connection ended: " + t.getClass().getSimpleName());
                        hub.post(() -> events.closed(1006, ""));
                    }
                });
                return new TransferEngine.Link() {
                    @Override
                    public boolean send(String text) {
                        return ws.send(text);
                    }

                    @Override
                    public void close() {
                        if (!ws.close(1000, null)) ws.cancel();
                    }
                };
            } catch (RuntimeException e) { // an address OkHttp can't use
                return null;
            }
        };
        TransferEngine.Io io = new TransferEngine.Io() {
            @Override public TransferEngine.Source source(String ref) throws IOException { return Sources.open(ref); }
            @Override public TransferEngine.Sink sink(String name, long size) throws IOException { return Saver.create(app, name); }
            @Override public long free() { return Saver.free(); }
            @Override public String encode(byte[] b) { return Base64.encodeToString(b, Base64.NO_WRAP); }
            @Override public byte[] decode(String s) { return Base64.decode(s, Base64.DEFAULT); }
        };
        TransferEngine.Timer timer = (ms, run) -> {
            Runnable once = run::run;
            hub.postDelayed(once, ms);
            return () -> hub.removeCallbacks(once);
        };
        TransferEngine.Out out = new TransferEngine.Out() {
            @Override
            public void changed() {
                publish(app);
            }

            @Override
            public void idle() {
                TransferService s = instance;
                if (s != null) s.stopSelf(s.startId); // not if a newer start is on its way
            }
        };
        engine = new TransferEngine(net, io, SystemClock::elapsedRealtime, timer, out);
    }

    private static void publish(Context app) {
        JSONArray now = engine.snapshot();
        Set<String> known = new HashSet<>();
        for (int i = 0; i < now.length(); i++) {
            JSONObject t = now.optJSONObject(i);
            String id = t.optString("id"), state = t.optString("state");
            known.add(id);
            if (!Arrays.asList("done", "declined", "cancelled", "expired", "failed").contains(state) || !announced.add(id)) continue;
            List<String> used = refs.remove(id);
            if (used != null) {
                for (String ref : used) if (refs.values().stream().noneMatch(other -> other.contains(ref))) Sources.release(ref);
            }
            announce(app, t);
        }
        announced.retainAll(known);
        ids = known;
        snapshot = now;
        TransferService s = instance;
        if (s != null) s.refresh();
        Runnable r = listener;
        if (r != null) r.run();
    }

    private static void announce(Context app, JSONObject t) {
        String state = t.optString("state"), laptop = laptop(app);
        int count = t.optInt("count");
        String what = count == 1 ? "1 file" : count + " files";
        String text = state.equals("done") ? (t.optString("dir").equals("up") ? "Sent " + what : "Saved " + what + " in " + TransferEngine.WHERE)
            : state.equals("declined") ? laptop + " declined " + what
            : state.equals("expired") ? "No answer from " + laptop
            : state.equals("failed") ? t.optString("error", "The files weren't sent.")
            : null; // cancelled: somebody pressed Cancel
        if (text == null) return;
        manager(app).notify(t.optString("id"), NOTE_END, note(app, CHANNEL_TRANSFERS)
            .setContentTitle(text).setStyle(new Notification.BigTextStyle().bigText(text)).setAutoCancel(true).build());
    }

    // ---- the service: main thread ----

    @Override
    public void onCreate() {
        super.onCreate();
        hub(this);
        wakeLock = ((PowerManager) getSystemService(POWER_SERVICE)).newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "Dashy:files");
        wakeLock.setReferenceCounted(false);
        wifiLock = wifiLock();
        wifiLock.setReferenceCounted(false);
        instance = this;
        networkCallback = new ConnectivityManager.NetworkCallback() {
            @Override
            public void onAvailable(Network network) {
                run(TransferService.this, TransferEngine::networkUp);
            }
        };
        NetworkRequest request = new NetworkRequest.Builder()
            .addTransportType(NetworkCapabilities.TRANSPORT_WIFI)
            .addTransportType(NetworkCapabilities.TRANSPORT_ETHERNET)
            .removeCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET)
            .build();
        ((ConnectivityManager) getSystemService(CONNECTIVITY_SERVICE)).registerNetworkCallback(request, networkCallback);
        run(this, e -> {
            if (!e.busy()) Saver.cleanUp(getApplicationContext());
        });
    }

    @SuppressWarnings("deprecation") // the newer low-latency mode works only with the screen on
    private WifiManager.WifiLock wifiLock() {
        return ((WifiManager) getApplicationContext().getSystemService(WIFI_SERVICE)).createWifiLock(WifiManager.WIFI_MODE_FULL_HIGH_PERF, "Dashy:files");
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int id) {
        startId = id;
        try {
            Notification first = note(this, CHANNEL_TRANSFERS).setContentTitle("Getting ready").setOngoing(true).build();
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                startForeground(NOTE_RUNNING, first, ServiceInfo.FOREGROUND_SERVICE_TYPE_CONNECTED_DEVICE);
            } else {
                startForeground(NOTE_RUNNING, first);
            }
        } catch (IllegalStateException | SecurityException e) {
            Log.w(TAG, "foreground not allowed: " + e.getClass().getSimpleName());
            stopSelf(id);
            return START_NOT_STICKY;
        }
        String action = intent == null ? null : intent.getAction();
        if (RECEIVE.equals(action)) {
            Offer offer = Offer.parse(Wire.parse(intent.getStringExtra(OFFER)));
            if (offer != null) {
                Offers.ended(this, offer.id);
                run(this, e -> e.receive(offer));
            }
        } else if (SEND.equals(action)) {
            String transfer = intent.getStringExtra(ID);
            ArrayList<String> wanted = intent.getStringArrayListExtra(REFS);
            if (Offer.validId(transfer) && wanted != null) {
                run(this, e -> {
                    List<Offer.Item> files = new ArrayList<>();
                    for (String ref : wanted) {
                        Sources.Picked p = Sources.get(ref);
                        if (p != null) files.add(new Offer.Item(p.name, p.size, p.ref));
                    }
                    refs.put(transfer, wanted);
                    e.send(transfer, files);
                });
            }
        } else if (CANCEL.equals(action)) {
            String transfer = intent.getStringExtra(ID);
            run(this, e -> e.cancel(transfer));
        }
        run(this, e -> {
            if (e.busy()) refresh();
            else stopSelf(id);
        });
        return START_NOT_STICKY;
    }

    @Override
    public void onDestroy() {
        if (instance == this) instance = null;
        ((ConnectivityManager) getSystemService(CONNECTIVITY_SERVICE)).unregisterNetworkCallback(networkCallback);
        hub.post(() -> { // after any refresh that was on its way
            wakeLock.release();
            wifiLock.release();
            manager(this).cancel(NOTE_RUNNING);
        });
        super.onDestroy();
    }

    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }

    // ---- hub thread ----

    /** Holds the locks and shows the progress of the oldest live transfer, at most once a second. */
    private void refresh() {
        JSONObject t = null;
        JSONArray all = snapshot;
        for (int i = 0; i < all.length(); i++) {
            String state = all.optJSONObject(i).optString("state");
            if (Arrays.asList("connecting", "asking", "running", "waiting").contains(state)) t = all.optJSONObject(i);
        }
        if (t == null || instance != this) return;
        wakeLock.acquire(15 * 60_000L); // renewed with every change; the engine gives up after 10 minutes without a link
        wifiLock.acquire();
        long wait = shownAt + 1000 - SystemClock.elapsedRealtime();
        if (wait > 0) {
            if (!later) {
                later = true;
                hub.postDelayed(() -> {
                    later = false;
                    refresh();
                }, wait);
            }
            return;
        }
        shownAt = SystemClock.elapsedRealtime();
        String state = t.optString("state"), laptop = laptop(this);
        boolean up = t.optString("dir").equals("up");
        int count = t.optInt("count");
        long total = t.optLong("total"), done = t.optLong("done");
        int percent = total > 0 ? (int) (done * 100.0 / total) : 0;
        String text = state.equals("asking") ? "Waiting for " + laptop + " to say yes"
            : state.equals("waiting") ? "Waiting for the connection"
            : state.equals("connecting") ? "Connecting…"
            : percent + "%";
        if (state.equals("running") && !t.isNull("rate")) {
            long left = t.optLong("left");
            text += " · " + Offers.size(t.optLong("rate")) + "/s";
            if (!t.isNull("left")) text += " · " + (left >= 60 ? (left + 30) / 60 + " min" : left + " s") + " left";
        }
        String id = t.optString("id");
        PendingIntent cancel = PendingIntent.getService(this, 0,
            new Intent(this, TransferService.class).setAction(CANCEL).setData(Uri.parse("dashy:transfer/" + id)).putExtra(ID, id),
            PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
        manager(this).notify(NOTE_RUNNING, note(this, CHANNEL_TRANSFERS)
            .setContentTitle((up ? "Sending " : "Receiving ") + (count == 1 ? "1 file" : count + " files") + (up ? " to " : " from ") + laptop)
            .setContentText(text)
            .setProgress(100, percent, !state.equals("running"))
            .setOngoing(true).setOnlyAlertOnce(true)
            .addAction(new Notification.Action.Builder(null, "Cancel", cancel).build())
            .build());
    }

    // ---- notifications ----

    private static NotificationManager manager(Context context) {
        return (NotificationManager) context.getSystemService(NOTIFICATION_SERVICE);
    }

    static PendingIntent openApp(Context context) {
        Intent open = new Intent(context, MainActivity.class).setAction(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_LAUNCHER).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        return PendingIntent.getActivity(context, 0, open, PendingIntent.FLAG_IMMUTABLE);
    }

    @SuppressWarnings("deprecation") // the old constructor and setPriority are for Android 7
    static Notification.Builder note(Context context, String channel) {
        boolean offers = channel.equals(CHANNEL_OFFERS);
        Notification.Builder b;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            NotificationChannel c = new NotificationChannel(channel, offers ? "Files from your laptop" : "Sending and receiving files",
                offers ? NotificationManager.IMPORTANCE_HIGH : NotificationManager.IMPORTANCE_LOW);
            manager(context).createNotificationChannel(c);
            b = new Notification.Builder(context, channel);
        } else {
            b = new Notification.Builder(context).setPriority(offers ? Notification.PRIORITY_HIGH : Notification.PRIORITY_LOW);
            if (offers) b.setDefaults(Notification.DEFAULT_SOUND);
        }
        return b.setSmallIcon(R.drawable.ic_transfer).setContentIntent(openApp(context));
    }
}
