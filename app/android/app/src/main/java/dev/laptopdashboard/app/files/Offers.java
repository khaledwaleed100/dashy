package dev.laptopdashboard.app.files;

import android.Manifest;
import android.app.Notification;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.os.SystemClock;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import org.json.JSONException;
import org.json.JSONObject;

/** Offers from the laptop that wait for a yes or no, wherever they came from: the app or the watch connection. */
public final class Offers {

    static final int NOTE = 12;
    private static final long SPARE = 268_435_456;

    private static final class Waiting {
        final Offer offer;
        final long until;

        Waiting(Offer offer, long until) {
            this.offer = offer;
            this.until = until;
        }
    }

    private static final LinkedHashMap<String, Waiting> waiting = new LinkedHashMap<>();
    private static final LinkedHashSet<String> over = new LinkedHashSet<>(); // answered or ended: not shown again
    static volatile boolean inView;
    static volatile Runnable listener;

    private Offers() {}

    public static synchronized void received(Context context, JSONObject message) {
        Offer o = Offer.parse(message);
        if (o == null || over.contains(o.id) || waiting.containsKey(o.id) || waiting.size() >= 8 || TransferService.has(o.id)) return;
        if (!Pairing.load(context).paired()) return;
        Context app = context.getApplicationContext();
        long free = Saver.free();
        if (free < o.total + SPARE) {
            done(o.id);
            QuickAnswer.send(app, "xfer.answer", answer(o.id, false, true), () -> {});
            tell(app, o.id, "Not enough free space on this phone for " + size(o.total) + " (" + size(free) + " free).");
            return;
        }
        long left = o.secondsLeft * 1000L;
        waiting.put(o.id, new Waiting(o, SystemClock.elapsedRealtime() + left));
        new Handler(Looper.getMainLooper()).postDelayed(() -> ended(app, o.id), left);
        if (!inView) show(app, o, left);
        changed();
    }

    public static synchronized void ended(Context context, String offerId) {
        if (!Offer.validId(offerId)) return;
        done(offerId);
        manager(context).cancel(offerId, NOTE);
        if (waiting.remove(offerId) != null) changed();
    }

    /** Answered: take it away. null if it isn't waiting. */
    static synchronized Offer take(Context context, String offerId) {
        Waiting w = waiting.get(offerId);
        ended(context, offerId);
        return w == null ? null : w.offer;
    }

    static synchronized void clear(Context context) {
        for (String id : new ArrayList<>(waiting.keySet())) ended(context, id);
        over.clear();
    }

    /** As PhoneOffer in Contract C. */
    static synchronized List<JSONObject> list() {
        List<JSONObject> list = new ArrayList<>();
        long now = SystemClock.elapsedRealtime(), free = Saver.free();
        for (Waiting w : waiting.values()) {
            long left = (w.until - now + 999) / 1000;
            if (left <= 0) continue;
            try {
                list.add(w.offer.json().put("secondsLeft", left).put("enough", free >= w.offer.total + SPARE));
            } catch (JSONException e) {
                throw new IllegalStateException("offer");
            }
        }
        return list;
    }

    static JSONObject answer(String offerId, boolean accept, boolean noRoom) {
        try {
            JSONObject a = new JSONObject().put("offerId", offerId).put("accept", accept);
            if (noRoom) a.put("noRoom", true);
            return a;
        } catch (JSONException e) {
            throw new IllegalStateException("answer");
        }
    }

    static String size(long bytes) {
        if (bytes >= 1_000_000_000) return String.format(Locale.ROOT, "%.1f GB", bytes / (double) (1 << 30));
        if (bytes >= 1_000_000) return String.format(Locale.ROOT, "%.0f MB", bytes / (double) (1 << 20));
        return Math.max(1, bytes / 1024) + " KB";
    }

    private static void done(String id) {
        over.add(id);
        if (over.size() > 100) over.remove(over.iterator().next());
    }

    private static void changed() {
        Runnable r = listener;
        if (r != null) r.run();
    }

    private static NotificationManager manager(Context context) {
        return (NotificationManager) context.getSystemService(Context.NOTIFICATION_SERVICE);
    }

    private static void tell(Context context, String id, String text) {
        manager(context).notify(id, NOTE, TransferService.note(context, TransferService.CHANNEL_OFFERS)
            .setContentTitle(text).setStyle(new Notification.BigTextStyle().bigText(text)).setAutoCancel(true).build());
    }

    private static void show(Context context, Offer o, long left) {
        String from = TransferService.laptop(context);
        String what = o.count == 1 ? "1 file" : o.count + " files";
        StringBuilder names = new StringBuilder();
        for (int i = 0; i < o.files.size() && i < 3; i++) names.append(i == 0 ? "" : ", ").append(o.files.get(i).name);
        if (o.count > 3) names.append(", …");

        int flags = PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT;
        Uri own = Uri.parse("dashy:offer/" + o.id); // tells one offer's buttons from another's
        Intent receive = new Intent(context, TransferService.class).setAction(TransferService.RECEIVE).setData(own)
            .putExtra(TransferService.OFFER, o.json().toString());
        PendingIntent yes;
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q
            && context.checkSelfPermission(Manifest.permission.WRITE_EXTERNAL_STORAGE) != PackageManager.PERMISSION_GRANTED) {
            yes = TransferService.openApp(context); // the app has to ask for the permission first
        } else if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            yes = PendingIntent.getForegroundService(context, 0, receive, flags);
        } else {
            yes = PendingIntent.getService(context, 0, receive, flags);
        }
        PendingIntent no = PendingIntent.getBroadcast(context, 0,
            new Intent(context, OfferReceiver.class).setData(own).putExtra("offerId", o.id), flags);
        Notification.Action.Builder accept = new Notification.Action.Builder(null, "Receive", yes);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) accept.setAuthenticationRequired(true);

        Notification.Builder b = TransferService.note(context, TransferService.CHANNEL_OFFERS)
            .setContentTitle(from + " wants to send " + what + " (" + size(o.total) + ")")
            .setContentText(names)
            .addAction(accept.build())
            .addAction(new Notification.Action.Builder(null, "Decline", no).build());
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) b.setTimeoutAfter(left); // older: ended() takes it away
        manager(context).notify(o.id, NOTE, b.build());
    }
}
