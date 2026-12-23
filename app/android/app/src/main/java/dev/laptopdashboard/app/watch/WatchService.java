package dev.laptopdashboard.app.watch;

import android.app.AlarmManager;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.graphics.drawable.Icon;
import android.net.ConnectivityManager;
import android.net.Network;
import android.net.NetworkCapabilities;
import android.net.NetworkRequest;
import android.os.Build;
import android.os.Handler;
import android.os.HandlerThread;
import android.os.IBinder;
import android.os.PowerManager;
import android.os.SystemClock;
import android.util.Log;
import dev.laptopdashboard.app.extras.ShareInbox;
import dev.laptopdashboard.app.MainActivity;
import dev.laptopdashboard.app.R;
import dev.laptopdashboard.app.extras.Ringer;
import dev.laptopdashboard.app.extras.SentNotes;
import dev.laptopdashboard.app.files.Offers;
import java.io.File;
import java.io.IOException;
import java.net.Proxy;
import java.util.Arrays;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;
import okhttp3.OkHttpClient;
import okhttp3.Request;
import okhttp3.Response;
import okhttp3.WebSocket;
import okhttp3.WebSocketListener;

/**
 * Listens to the laptop while the app is closed and shows its alerts. Watcher decides; this class only carries it out.
 * The settings file says whether alerts are on. Logs never contain the address or the code, nor exception messages
 * (those can quote the address).
 */
public class WatchService extends Service {

    static final String CHANNEL_ALERTS = "alerts";
    private static final String CHANNEL_WATCH = "watch", TAG = "DashyWatch";
    private static final int NOTE_WATCH = 1, NOTE_ALERT = 2, NOTE_REFUSED = 3, NOTE_STOPPED = 4;
    private static final long ALARM_AT_LEAST = 2 * 60_000; // shorter waits use the handler; the alarm only backs it up
    private static final long WAKE_LIMIT = 10_000;
    private static final long START_LIMIT = 10_000; // Android ends an app whose service takes longer than this to appear

    private static volatile WatchService instance; // set and cleared on the main thread
    private static volatile long startingUntil; // a start is on its way, and instance not there yet

    private HandlerThread thread;
    private Handler handler; // everything below "worker only" happens on its thread
    private ConnectivityManager connectivity;
    private NotificationManager notifications;
    private AlarmManager alarms;
    private PowerManager.WakeLock wakeLock;
    private final AtomicInteger alertsWaiting = new AtomicInteger();
    private volatile String state = "connecting"; // of the pairing in token
    private volatile String text = "Dashy is watching your laptop";
    private boolean dead; // guarded by this: nothing may be posted or armed after onDestroy

    // worker only
    private final Map<Long, Network> nets = new LinkedHashMap<>();
    private OkHttpClient client;
    private Watcher watcher;
    private WebSocket socket;
    private String url = "", name = "";
    private volatile String token = ""; // read elsewhere
    private int startId;
    private long armedFor = Watcher.NEVER;
    private final Runnable tick = () -> {
        if (watcher != null) watcher.tick(now());
        settle();
    };

    // ---- for the plugin and the receiver, from any thread ----

    static File file(Context context) {
        return new File(context.getNoBackupFilesDir(), "watch.json");
    }

    /**
     * Starts the service, or has a running one read its settings again, show its notification again and try the laptop now.
     * false when Android doesn't allow it.
     */
    static boolean start(Context context) {
        Intent intent = new Intent(context, WatchService.class);
        startingUntil = now() + START_LIMIT;
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) context.startForegroundService(intent);
            else context.startService(intent);
            return true;
        } catch (IllegalStateException | SecurityException e) { // Android 12+: ForegroundServiceStartNotAllowedException
            startingUntil = 0;
            Log.w(TAG, "start not allowed: " + e.getClass().getSimpleName());
            return false;
        }
    }

    /**
     * Call after the settings were erased. Never stopService(): if a start is still on its way, Android would crash the
     * app for not showing the notification in time. That start finds alerts off and stops by itself.
     */
    static void settingsErased(Context context) {
        NotificationManager manager = manager(context);
        manager.cancel(NOTE_STOPPED);
        manager.cancel(NOTE_REFUSED);
        WatchService s = instance;
        if (s != null) s.handler.post(() -> s.apply(s.startId));
    }

    /** How it goes with this pairing, which the settings say is on. "stopped": alerts are wanted but nothing runs. */
    static String stateOf(String token) {
        boolean starting = now() < startingUntil; // read before instance, which is set before this is cleared
        WatchService s = instance;
        if (s == null) return starting ? "connecting" : "stopped";
        boolean known = s.token.equals(token); // read before state, which is reset before token changes
        String state = s.state;
        return known || state.equals("stopped") ? state : "connecting";
    }

    /** Alerts are on but Android didn't let the service start: say so, or they would end without anyone noticing. */
    static void showStopped(Context context) {
        NotificationManager manager = manager(context);
        channels(manager);
        manager.notify(NOTE_STOPPED, alertNote(context, "Alerts have stopped", "Open Dashy to start them again.", 0));
    }

    private static NotificationManager manager(Context context) {
        return (NotificationManager) context.getSystemService(NOTIFICATION_SERVICE);
    }

    /** The alarm went off. done runs once it has been dealt with; false when there is no service to do so. */
    static boolean alarm(Runnable done) {
        WatchService s = instance;
        return s != null && s.handler.post(() -> {
            s.armedFor = Watcher.NEVER;
            s.tick.run();
            done.run();
        });
    }

    // ---- main thread ----

    @Override
    public void onCreate() {
        super.onCreate();
        connectivity = (ConnectivityManager) getSystemService(CONNECTIVITY_SERVICE);
        notifications = manager(this);
        alarms = (AlarmManager) getSystemService(ALARM_SERVICE);
        wakeLock = ((PowerManager) getSystemService(POWER_SERVICE)).newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "Dashy:alert");
        wakeLock.setReferenceCounted(false);
        channels(notifications);
        Ringer.recover(this); // the app may have been ended while ringing
        thread = new HandlerThread("dashy-watch");
        thread.start();
        handler = new Handler(thread.getLooper());
        instance = this;
        startingUntil = 0;
        // Wi-Fi OR Ethernet, with or without internet. Never mobile data: the laptop's address only means something at home.
        NetworkRequest request = new NetworkRequest.Builder()
            .addTransportType(NetworkCapabilities.TRANSPORT_WIFI)
            .addTransportType(NetworkCapabilities.TRANSPORT_ETHERNET)
            .removeCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET)
            .build();
        connectivity.registerNetworkCallback(request, networkCallback);
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int id) {
        try {
            Notification note = permanent();
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                startForeground(NOTE_WATCH, note, ServiceInfo.FOREGROUND_SERVICE_TYPE_CONNECTED_DEVICE);
            } else {
                startForeground(NOTE_WATCH, note);
            }
        } catch (IllegalStateException | SecurityException e) { // Android 12+ after a restart in the background; Android 14+ type rules
            Log.w(TAG, "foreground not allowed: " + e.getClass().getSimpleName());
            state = "stopped";
            if (WatchConfig.load(file(this)).on) showStopped(this);
            stopSelf(id);
            return START_NOT_STICKY;
        }
        handler.post(() -> apply(id));
        return START_STICKY;
    }

    @Override
    public void onDestroy() {
        if (instance == this) instance = null;
        synchronized (this) {
            dead = true;
            alarms.cancel(alarmIntent());
        }
        connectivity.unregisterNetworkCallback(networkCallback);
        Ringer.stopAll(this); // ringStop can no longer arrive
        handler.post(this::halt);
        thread.quitSafely(); // after halt, and after what was already waiting: an alarm or a wake lock may hang on it
        super.onDestroy();
    }

    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }

    // ---- worker thread ----

    private final ConnectivityManager.NetworkCallback networkCallback = new ConnectivityManager.NetworkCallback() {
        @Override
        public void onAvailable(Network network) {
            handler.post(() -> {
                long id = network.getNetworkHandle();
                nets.put(id, network);
                if (watcher != null) watcher.networkUp(id, now());
                settle();
            });
        }

        @Override
        public void onLost(Network network) {
            handler.post(() -> {
                long id = network.getNetworkHandle();
                nets.remove(id);
                if (watcher != null) watcher.networkLost(id, now());
                settle();
            });
        }
    };

    /** Brings the service in line with the settings file. id: the start this belongs to. */
    private void apply(int id) {
        if (isDead()) return;
        startId = id;
        WatchConfig c = WatchConfig.load(file(this));
        if (!c.on) {
            halt();
            stopSelf(id); // does nothing if a newer start is on its way; that one reads the settings again
            return;
        }
        notifications.cancel(NOTE_STOPPED);
        notifications.cancel(NOTE_REFUSED);
        name = c.name;
        if (watcher == null || !c.url.equals(url) || !c.token.equals(token)) {
            halt();
            url = c.url;
            token = c.token;
            watcher = new Watcher(new Protocol.Seen(c.seen), out);
            watcher.start(now());
            for (Long net : nets.keySet()) watcher.networkUp(net, now());
        } else {
            watcher.retryNow(now());
        }
        settle();
    }

    private void halt() {
        if (watcher != null) watcher.stop();
        watcher = null;
        state = "connecting";
        url = token = name = "";
        handler.removeCallbacks(tick);
    }

    private final Watcher.Out out = new Watcher.Out() {
        @Override
        public void open(int conn, long net) {
            connect(watcher, conn, nets.get(net));
        }

        @Override
        public void close() {
            if (socket != null) socket.cancel();
            socket = null;
        }

        @Override
        public void watching() {
            try {
                WatchConfig.connected(file(WatchService.this), token);
            } catch (IOException e) {
                Log.w(TAG, "could not save the first connection");
            }
        }

        @Override
        public void show(Protocol.Alert alert) {
            Notification.Builder b = alertBuilder(WatchService.this, alert.title, alert.text, alert.at);
            if (alert.program != null) b.setContentIntent(programIntent(WatchService.this, alert.program));
            post(alert.kind, NOTE_ALERT, b.build());
            try {
                WatchConfig.sawAlert(file(WatchService.this), token, alert.id);
            } catch (IOException e) {
                Log.w(TAG, "could not save the last alert"); // it is still remembered until the service ends
            }
        }

        @Override
        public void refused() {
            boolean mine = true;
            try {
                mine = WatchConfig.refuse(file(WatchService.this), token);
            } catch (IOException e) {
                Log.w(TAG, "could not save that the laptop refused us");
            }
            Log.i(TAG, "refused by the laptop");
            // not mine: the user has just paired again or turned alerts off, and that is handled next
            if (mine) post(null, NOTE_REFUSED, alertNote(WatchService.this, "Alerts are off", "Scan the laptop's code again to get alerts.", 0));
            handler.post(() -> apply(startId));
        }
    };

    private void connect(Watcher owner, int conn, Network network) {
        try {
            if (client == null) {
                client = new OkHttpClient.Builder()
                    .connectTimeout(10, TimeUnit.SECONDS)
                    .proxy(Proxy.NO_PROXY)
                    .followRedirects(false) // the code goes to the paired laptop only
                    .build();
            }
            OkHttpClient c = client;
            if (network != null && !behindVpn()) {
                c = client.newBuilder()
                    .socketFactory(network.getSocketFactory()) // Android may prefer mobile data when the Wi-Fi has no internet
                    .dns(host -> Arrays.asList(network.getAllByName(host)))
                    .build();
            }
            WatchConfig saved = WatchConfig.load(file(this));
            String hello = new Protocol.Hello(token, saved.device, saved.last, Build.MODEL).json();
            socket = c.newWebSocket(new Request.Builder().url(url).build(), new Listener(owner, conn, hello));
        } catch (RuntimeException e) { // an address OkHttp can't use
            Log.w(TAG, "could not connect: " + e.getClass().getSimpleName());
            handler.post(() -> {
                if (watcher == owner) owner.failed(conn, now());
                settle();
            });
        }
    }

    /** Behind a VPN Android may forbid choosing a network; the normal route is then the one the app itself uses. */
    private boolean behindVpn() {
        NetworkCapabilities c = connectivity.getNetworkCapabilities(connectivity.getActiveNetwork());
        return c != null && c.hasTransport(NetworkCapabilities.TRANSPORT_VPN);
    }

    /** OkHttp calls this on its own threads: it passes everything on to the worker. */
    private final class Listener extends WebSocketListener {

        private final Watcher owner;
        private final int conn;
        private final String hello;

        Listener(Watcher owner, int conn, String hello) {
            this.owner = owner;
            this.conn = conn;
            this.hello = hello;
        }

        private boolean pass(Runnable news) {
            return handler.post(() -> {
                if (watcher != owner) return; // from before a new pairing
                news.run();
                settle();
            });
        }

        @Override
        public void onOpen(WebSocket ws, Response response) {
            ws.send(hello);
        }

        @Override
        public void onMessage(WebSocket ws, String raw) {
            Protocol.Message m = Protocol.parse(raw);
            if (m instanceof Protocol.Alert || m instanceof Protocol.Push) {
                // the phone may be asleep but for this network packet: keep it awake until it has been dealt with
                alertsWaiting.incrementAndGet();
                wakeLock.acquire(WAKE_LIMIT);
                boolean queued = handler.post(() -> {
                    try {
                        if (watcher == owner) {
                            if (m instanceof Protocol.Alert) owner.alert(conn, (Protocol.Alert) m, now());
                            else if (owner.accepts(conn, now())) act((Protocol.Push) m);
                        }
                        settle();
                    } finally {
                        alertShown();
                    }
                });
                if (!queued) alertShown();
            } else if (m instanceof Protocol.Ready) {
                pass(() -> owner.ready(conn, ((Protocol.Ready) m).watch, now()));
            } else {
                pass(() -> owner.heard(conn, now()));
            }
        }

        @Override
        public void onClosing(WebSocket ws, int code, String reason) {
            pass(() -> owner.closed(conn, code, reason, now()));
        }

        @Override
        public void onFailure(WebSocket ws, Throwable t, Response response) {
            pass(() -> {
                Log.i(TAG, "connection ended: " + t.getClass().getSimpleName());
                owner.failed(conn, now());
            });
        }
    }

    private void act(Protocol.Push m) {
        if (m instanceof Protocol.Offered) Offers.received(this, ((Protocol.Offered) m).json);
        else if (m instanceof Protocol.OfferEnd) Offers.ended(this, ((Protocol.OfferEnd) m).offerId);
        else if (m instanceof Protocol.Sent) SentNotes.post(this, ((Protocol.Sent) m).id, ((Protocol.Sent) m).url, name);
        else if (m instanceof Protocol.Ring) Ringer.ring(this, ((Protocol.Ring) m).id, ((Protocol.Ring) m).seconds);
        else if (m instanceof Protocol.RingStop) Ringer.stop(this, ((Protocol.RingStop) m).id);
    }

    private void alertShown() {
        if (alertsWaiting.decrementAndGet() == 0) wakeLock.release(); // not counted, so harmless when it already timed out
    }

    private static long now() {
        return SystemClock.elapsedRealtime();
    }

    /** After anything happened: show the state and set the timers. */
    private void settle() {
        if (watcher == null) return;
        long now = now();
        Watcher.State s = watcher.state(now);
        if (s == Watcher.State.OFF || s == Watcher.State.REFUSED) return;
        state = s.name().toLowerCase(java.util.Locale.ROOT).replace('_', '-');
        String wanted = s == Watcher.State.UNREACHABLE ? "Can't reach " + (name.isEmpty() ? "your laptop" : name)
            : s == Watcher.State.OLD_LAPTOP ? "Update Dashy on your laptop to use alerts."
            : "Dashy is watching your laptop";
        if (!wanted.equals(text)) {
            text = wanted;
            post(null, NOTE_WATCH, permanent());
        }
        long wake = watcher.wakeAt(), next = Math.min(wake, watcher.changeAt(now));
        handler.removeCallbacks(tick);
        if (next != Watcher.NEVER) handler.postDelayed(tick, Math.max(0, next - now)); // stands still while the phone sleeps
        arm(wake == Watcher.NEVER ? wake : Math.max(wake, now + ALARM_AT_LEAST));
    }

    private synchronized boolean isDead() {
        return dead;
    }

    private synchronized void arm(long at) {
        if (dead || at == armedFor) return;
        armedFor = at;
        if (at == Watcher.NEVER) alarms.cancel(alarmIntent());
        else alarms.setAndAllowWhileIdle(AlarmManager.ELAPSED_REALTIME_WAKEUP, at, alarmIntent());
    }

    // ---- notifications ----

    private synchronized void post(String tag, int id, Notification note) {
        if (!dead) notifications.notify(tag, id, note); // without the permission Android drops it silently
    }

    static void channels(NotificationManager manager) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return;
        NotificationChannel watch = new NotificationChannel(CHANNEL_WATCH, "Watching your laptop", NotificationManager.IMPORTANCE_LOW);
        watch.setDescription("Shown while alerts are on. Makes no sound.");
        watch.setShowBadge(false);
        NotificationChannel alerts = new NotificationChannel(CHANNEL_ALERTS, "Laptop alerts", NotificationManager.IMPORTANCE_HIGH);
        alerts.setDescription("Too hot, battery low, charged, going to sleep or shutting down.");
        manager.createNotificationChannels(Arrays.asList(watch, alerts));
    }

    @SuppressWarnings("deprecation") // the old constructor and setPriority are for Android 7
    private static Notification.Builder note(Context context, String channel) {
        Notification.Builder b;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            b = new Notification.Builder(context, channel);
        } else {
            boolean loud = channel.equals(CHANNEL_ALERTS);
            b = new Notification.Builder(context).setPriority(loud ? Notification.PRIORITY_HIGH : Notification.PRIORITY_LOW);
            if (loud) b.setDefaults(Notification.DEFAULT_SOUND | Notification.DEFAULT_LIGHTS);
        }
        Intent open = new Intent(context, MainActivity.class).setAction(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_LAUNCHER).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        return b.setSmallIcon(R.drawable.ic_watch).setContentIntent(PendingIntent.getActivity(context, 0, open, PendingIntent.FLAG_IMMUTABLE));
    }

    private Notification permanent() {
        Notification.Action off = new Notification.Action.Builder(Icon.createWithResource(this, R.drawable.ic_watch), "Off", broadcast(RestartReceiver.OFF)).build();
        Notification.Builder b = note(this, CHANNEL_WATCH).setContentTitle(text).setOngoing(true).setOnlyAlertOnce(true).setShowWhen(false).addAction(off);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) b.setForegroundServiceBehavior(Notification.FOREGROUND_SERVICE_IMMEDIATE);
        return b.build();
    }

    /** at: the laptop's time of the alert; used when it is believable, because a missed alert can be minutes old. */
    private static Notification alertNote(Context context, String title, String body, long at) {
        return alertBuilder(context, title, body, at).build();
    }

    /** Opens the app at that program's details; ShareInbox takes the name from here. */
    private static PendingIntent programIntent(Context context, String program) {
        Intent open = new Intent(context, MainActivity.class).setAction(ShareInbox.PROGRAM).putExtra(Intent.EXTRA_TEXT, program)
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        return PendingIntent.getActivity(context, 1, open, PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
    }

    private static Notification.Builder alertBuilder(Context context, String title, String body, long at) {
        long now = System.currentTimeMillis();
        Notification.Builder b = note(context, CHANNEL_ALERTS).setContentTitle(title).setAutoCancel(true).setShowWhen(true).setWhen(at <= now && now - at < 3_600_000 ? at : now);
        if (!body.isEmpty()) b.setContentText(body).setStyle(new Notification.BigTextStyle().bigText(body));
        return b;
    }

    private PendingIntent alarmIntent() {
        return broadcast(RestartReceiver.ALARM);
    }

    private PendingIntent broadcast(String action) {
        return PendingIntent.getBroadcast(this, 0, new Intent(this, RestartReceiver.class).setAction(action), PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
    }
}
