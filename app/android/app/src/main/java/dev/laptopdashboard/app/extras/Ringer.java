package dev.laptopdashboard.app.extras;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.media.AudioAttributes;
import android.media.AudioManager;
import android.media.MediaPlayer;
import android.media.RingtoneManager;
import android.net.Uri;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.os.PowerManager;
import android.os.SystemClock;
import android.os.VibrationEffect;
import android.os.Vibrator;
import android.util.Log;
import dev.laptopdashboard.app.R;
import dev.laptopdashboard.app.files.QuickAnswer;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import org.json.JSONException;
import org.json.JSONObject;

/** "Ring my phone": alarm sound and vibration until Found it, ringStop or the time is up. */
public final class Ringer {

    private static final String TAG = "RabtixRing", CHANNEL = "ring";
    private static final int NOTE = 21;

    /** The phone, as far as ringing needs it. */
    interface Device {
        int volume();
        int maxVolume();
        void setVolume(int volume);
        /** The volume from before ringing, kept so that it survives the app; null if none. */
        Integer kept();
        /** null forgets it. false if it could not be saved. */
        boolean keep(Integer volume);
        void start(String id, int seconds);
        /** Ends sound, vibration and the notification; harmless when there are none. */
        void stop();
    }

    /** The decisions, without Android. Times in milliseconds. */
    static final class Machine {

        private final Device device;
        private String ringing, last;
        private long until;

        Machine(Device device) {
            this.device = device;
        }

        void ring(String id, int seconds, long now) {
            if (id.equals(last)) return;
            last = id;
            ringing = id;
            until = now + seconds * 1000L;
            // never raise what can't be put back
            if (device.kept() != null || device.keep(device.volume())) device.setVolume(device.maxVolume());
            device.start(id, seconds);
        }

        void stop(String id) {
            if (id.equals(ringing)) end();
        }

        void stopAll() {
            if (ringing != null) end();
        }

        void tick(long now) {
            if (ringing != null && now >= until) end();
        }

        /** true when the laptop should be told. Also after the app was ended: the notification stayed. */
        boolean found(String id) {
            if (ringing != null && !ringing.equals(id)) return false;
            end();
            return true;
        }

        /** At a start of the app: clears up after one that was ended while ringing. */
        void recover() {
            if (ringing == null) end();
        }

        private void end() {
            ringing = null;
            device.stop();
            Integer kept = device.kept();
            if (kept != null) {
                device.setVolume(kept);
                device.keep(null);
            }
        }
    }

    private static Machine machine;

    private Ringer() {}

    private static synchronized Machine machine(Context context) {
        if (machine == null) machine = new Machine(new Android(context.getApplicationContext()));
        return machine;
    }

    public static synchronized void ring(Context context, String id, int seconds) {
        machine(context).ring(id, seconds, SystemClock.elapsedRealtime());
    }

    public static synchronized void stop(Context context, String id) {
        machine(context).stop(id);
    }

    public static synchronized void stopAll(Context context) {
        machine(context).stopAll();
    }

    public static synchronized void recover(Context context) {
        machine(context).recover();
    }

    private static synchronized void tick(Context context) {
        machine(context).tick(SystemClock.elapsedRealtime());
    }

    /** The Found it button. done runs exactly once. */
    static void found(Context context, String id, Runnable done) {
        boolean tell;
        synchronized (Ringer.class) {
            tell = id != null && machine(context).found(id);
        }
        if (!tell) {
            done.run();
            return;
        }
        try {
            QuickAnswer.send(context.getApplicationContext(), "ring.found", new JSONObject().put("id", id), done);
        } catch (JSONException e) {
            done.run();
        }
    }

    private static final class Android implements Device {

        private final Context app;
        private final AudioManager audio;
        private final Handler main = new Handler(Looper.getMainLooper());
        private final PowerManager.WakeLock wakeLock;
        private final Runnable tick;
        private MediaPlayer player;

        Android(Context app) {
            this.app = app;
            audio = (AudioManager) app.getSystemService(Context.AUDIO_SERVICE);
            wakeLock = ((PowerManager) app.getSystemService(Context.POWER_SERVICE)).newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "Rabtix:ring");
            wakeLock.setReferenceCounted(false);
            tick = () -> Ringer.tick(app);
        }

        private File file() {
            return new File(app.getNoBackupFilesDir(), "ring-volume");
        }

        @Override
        public int volume() {
            return audio.getStreamVolume(AudioManager.STREAM_ALARM);
        }

        @Override
        public int maxVolume() {
            return audio.getStreamMaxVolume(AudioManager.STREAM_ALARM);
        }

        @Override
        public void setVolume(int volume) {
            try {
                audio.setStreamVolume(AudioManager.STREAM_ALARM, volume, 0);
            } catch (SecurityException e) { // some do-not-disturb settings
                Log.w(TAG, "volume not allowed");
            }
        }

        @Override
        public Integer kept() {
            try (InputStream in = new FileInputStream(file())) {
                byte[] b = new byte[12];
                int n = in.read(b);
                return n <= 0 ? null : Integer.valueOf(new String(b, 0, n, StandardCharsets.US_ASCII));
            } catch (IOException | NumberFormatException e) {
                return null;
            }
        }

        @Override
        public boolean keep(Integer volume) {
            if (volume == null) return file().delete();
            try (FileOutputStream out = new FileOutputStream(file())) {
                out.write(String.valueOf(volume).getBytes(StandardCharsets.US_ASCII));
                out.getFD().sync();
                return true;
            } catch (IOException e) {
                return false;
            }
        }

        @Override
        @SuppressWarnings("deprecation") // the older vibrate calls are for Android 7 to 12
        public void start(String id, int seconds) {
            silence();
            wakeLock.acquire((seconds + 5) * 1000L);
            AudioAttributes alarm = new AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_ALARM)
                .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION).build();
            for (int type : new int[] { RingtoneManager.TYPE_ALARM, RingtoneManager.TYPE_RINGTONE, RingtoneManager.TYPE_NOTIFICATION }) {
                Uri tone = RingtoneManager.getDefaultUri(type);
                if (tone == null) continue;
                MediaPlayer p = new MediaPlayer();
                try {
                    p.setAudioAttributes(alarm);
                    p.setDataSource(app, tone);
                    p.setLooping(true);
                    p.prepare();
                    p.start();
                    player = p;
                    break;
                } catch (IOException | RuntimeException e) {
                    p.release();
                }
            }
            long[] beat = { 0, 800, 600 };
            Vibrator vibrator = (Vibrator) app.getSystemService(Context.VIBRATOR_SERVICE);
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) vibrator.vibrate(VibrationEffect.createWaveform(beat, 0), alarm);
            else vibrator.vibrate(beat, 0, alarm);
            show(id);
            main.postDelayed(tick, seconds * 1000L);
        }

        private void silence() {
            main.removeCallbacks(tick);
            if (player != null) player.release();
            player = null;
            ((Vibrator) app.getSystemService(Context.VIBRATOR_SERVICE)).cancel();
        }

        @Override
        public void stop() {
            silence();
            manager().cancel(NOTE);
            wakeLock.release();
        }

        private NotificationManager manager() {
            return (NotificationManager) app.getSystemService(Context.NOTIFICATION_SERVICE);
        }

        @SuppressWarnings("deprecation") // the old constructor and setPriority are for Android 7
        private void show(String id) {
            Notification.Builder b;
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                NotificationChannel c = new NotificationChannel(CHANNEL, "Ring my phone", NotificationManager.IMPORTANCE_HIGH);
                c.setSound(null, null); // the ringing makes its own
                c.enableVibration(false);
                manager().createNotificationChannel(c);
                b = new Notification.Builder(app, CHANNEL);
            } else {
                b = new Notification.Builder(app).setPriority(Notification.PRIORITY_MAX);
            }
            PendingIntent found = PendingIntent.getBroadcast(app, 0,
                new Intent(app, ExtrasReceiver.class).setData(Uri.parse("dashy:ring/" + id)).putExtra(ExtrasReceiver.ID, id),
                PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
            manager().notify(NOTE, b.setSmallIcon(R.drawable.ic_watch)
                .setContentTitle("Your laptop is looking for this phone")
                .setCategory(Notification.CATEGORY_ALARM)
                .setVisibility(Notification.VISIBILITY_PUBLIC)
                .setOngoing(true)
                .addAction(new Notification.Action.Builder(null, "Found it", found).build())
                .build());
        }
    }
}
