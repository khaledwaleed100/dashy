package dev.laptopdashboard.app.watch;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.util.Log;
import java.io.IOException;

/** Starts the service again after a phone restart or an app update, passes on its alarm, and handles its "Off" button. */
public class RestartReceiver extends BroadcastReceiver {

    static final String ALARM = "dev.laptopdashboard.app.watch.ALARM", OFF = "dev.laptopdashboard.app.watch.OFF";

    @Override
    public void onReceive(Context context, Intent intent) {
        String action = intent.getAction();
        if (OFF.equals(action)) {
            try {
                WatchConfig.erase(WatchService.file(context));
            } catch (IOException e) {
                Log.w("RabtixWatch", "could not turn alerts off");
            }
            WatchService.settingsErased(context);
            return;
        }
        if (ALARM.equals(action)) {
            PendingResult result = goAsync(); // the phone stays awake until the service has looked at the time
            if (WatchService.alarm(result::finish)) return;
            result.finish();
        } else if (!Intent.ACTION_BOOT_COMPLETED.equals(action) && !Intent.ACTION_MY_PACKAGE_REPLACED.equals(action)) {
            return;
        }
        // after a restart or an update, or the alarm outlived a service that Android had ended
        if (WatchConfig.load(WatchService.file(context)).on && !WatchService.start(context)) WatchService.showStopped(context);
    }
}
