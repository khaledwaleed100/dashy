package dev.laptopdashboard.app.extras;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.net.Uri;
import android.os.Build;
import dev.laptopdashboard.app.MainActivity;
import dev.laptopdashboard.app.R;
import java.net.URI;
import java.net.URISyntaxException;

/** Notifications for links and text from the laptop, while the app isn't in view. */
public final class SentNotes {

    private static final String CHANNEL = "sent";
    private static final int NOTE = 20;
    static final String TAPPED = "dev.laptopdashboard.app.SENT"; // a "Text from" notification opened the app

    static volatile boolean inView; // the page shows what arrives

    /** All that is shown: never the text, never more of a link than its host. */
    static final class Shown {

        final String title, body;

        private Shown(String title, String body) {
            this.title = title;
            this.body = body;
        }
    }

    /** link: null for a text. */
    static Shown shown(String link, String laptop) {
        String from = laptop.isEmpty() ? "your laptop" : laptop;
        if (link == null) return new Shown("Text from " + from + ". Tap to see it.", "");
        String host = "";
        try {
            URI u = new URI(link);
            host = String.valueOf(u.getHost() != null ? u.getHost() : u.getRawAuthority()); // no user name in a checked link
        } catch (URISyntaxException e) {
            // checked before it got here
        }
        return new Shown("Link from " + from, host);
    }

    private SentNotes() {}

    /** link: checked by Links.parse, or null for a text. */
    @SuppressWarnings("deprecation") // the old constructor and setPriority are for Android 7
    public static void post(Context context, String id, String link, String laptop) {
        if (inView) return;
        NotificationManager manager = manager(context);
        Notification.Builder b;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            manager.createNotificationChannel(new NotificationChannel(CHANNEL, "Links and text from your laptop", NotificationManager.IMPORTANCE_HIGH));
            b = new Notification.Builder(context, CHANNEL);
        } else {
            b = new Notification.Builder(context).setPriority(Notification.PRIORITY_HIGH).setDefaults(Notification.DEFAULT_SOUND);
        }
        Shown shown = shown(link, laptop);
        b.setSmallIcon(R.drawable.ic_transfer).setContentTitle(shown.title).setAutoCancel(true);
        if (!shown.body.isEmpty()) b.setContentText(shown.body);
        PendingIntent tap;
        if (link == null) {
            Intent open = new Intent(context, MainActivity.class).setAction(TAPPED).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP);
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) b.setTimeoutAfter(600_000); // the laptop keeps a text for 10 minutes
            tap = PendingIntent.getActivity(context, 0, open, PendingIntent.FLAG_IMMUTABLE);
        } else {
            tap = PendingIntent.getActivity(context, 0, view(link), PendingIntent.FLAG_IMMUTABLE);
            b.addAction(new Notification.Action.Builder(null, "Open", tap).build());
        }
        manager.notify(id, NOTE, b.setContentIntent(tap).build());
    }

    static void seen(Context context, String id) {
        manager(context).cancel(id, NOTE);
    }

    static Intent view(String link) {
        return new Intent(Intent.ACTION_VIEW, Uri.parse(link)).addCategory(Intent.CATEGORY_BROWSABLE).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
    }

    private static NotificationManager manager(Context context) {
        return (NotificationManager) context.getSystemService(Context.NOTIFICATION_SERVICE);
    }
}
