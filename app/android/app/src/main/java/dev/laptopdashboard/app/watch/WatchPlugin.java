package dev.laptopdashboard.app.watch;

import android.Manifest;
import android.annotation.SuppressLint;
import android.app.NotificationManager;
import android.content.ActivityNotFoundException;
import android.content.Context;
import android.content.Intent;
import android.net.Uri;
import android.os.Build;
import android.os.PowerManager;
import android.provider.Settings;
import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;
import java.io.IOException;

/** Lets the Settings page turn alerts on and off and see how they are doing. */
@CapacitorPlugin(name = "Watch", permissions = @Permission(alias = "notifications", strings = { Manifest.permission.POST_NOTIFICATIONS }))
public class WatchPlugin extends Plugin {

    /**
     * Opening the app puts things right: a service that Android ended starts again, a permanent notification that was
     * hidden comes back, and a laptop that was away is tried at once.
     */
    @Override
    protected void handleOnResume() {
        startIfOn();
    }

    private void startIfOn() {
        if (WatchConfig.load(WatchService.file(getContext())).on) WatchService.start(getContext());
    }

    @PluginMethod
    public void start(PluginCall call) {
        String url = call.getString("url"), token = call.getString("id") + ":" + call.getString("key");
        if (!WatchConfig.valid(url, token)) {
            call.reject("Pair with your laptop first.");
            return;
        }
        try {
            WatchConfig.begin(WatchService.file(getContext()), url, token, call.getString("name", ""));
        } catch (IOException e) {
            call.reject("Couldn't save the alert settings on this phone.");
            return;
        }
        if (WatchService.start(getContext())) {
            call.resolve();
            return;
        }
        try {
            WatchConfig.erase(WatchService.file(getContext())); // the switch goes back to off, so the settings must too
            WatchService.settingsErased(getContext());
        } catch (IOException e) {
            // they stay on: status() says "stopped", and opening the app tries again
        }
        call.reject("Android didn't let alerts start. Open Rabtix and try again.");
    }

    @PluginMethod
    public void stop(PluginCall call) {
        try {
            WatchConfig.erase(WatchService.file(getContext()));
        } catch (IOException e) {
            call.reject("Couldn't turn alerts off. Try again.");
            return;
        }
        WatchService.settingsErased(getContext());
        call.resolve();
    }

    @PluginMethod
    public void status(PluginCall call) {
        call.resolve(status());
    }

    /** Asks if Android still allows asking. Resolves with the same as status(). */
    @PluginMethod
    public void askNotifications(PluginCall call) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU && getPermissionState("notifications") != PermissionState.GRANTED) {
            requestPermissionForAlias("notifications", call, "notificationsAnswered");
        } else {
            call.resolve(status());
        }
    }

    @PermissionCallback
    private void notificationsAnswered(PluginCall call) {
        startIfOn(); // the permanent notification could not be shown until now
        call.resolve(status());
    }

    @PluginMethod
    @SuppressLint("BatteryLife") // an app that must listen all day is what this question is for
    public void openBatterySettings(PluginCall call) {
        Intent list = new Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS);
        // Android's own yes/no question; once answered yes it would not appear again, so then the list
        open(call, batteryUnrestricted() ? list : new Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS, app()), list);
    }

    @PluginMethod
    public void openNotificationSettings(PluginCall call) {
        Intent details = new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, app());
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) {
            open(call, details, details);
            return;
        }
        open(call, new Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS).putExtra(Settings.EXTRA_APP_PACKAGE, getContext().getPackageName()), details);
    }

    private JSObject status() {
        WatchConfig c = WatchConfig.load(WatchService.file(getContext()));
        String state = c.on ? WatchService.stateOf(c.token) : c.refused ? "refused" : "off";
        return new JSObject()
            .put("running", c.on && !state.equals("stopped"))
            .put("state", state)
            .put("notifications", notificationsAllowed())
            .put("batteryUnrestricted", batteryUnrestricted());
    }

    private boolean notificationsAllowed() {
        NotificationManager manager = (NotificationManager) getContext().getSystemService(Context.NOTIFICATION_SERVICE);
        if (!manager.areNotificationsEnabled()) return false; // includes the Android 13+ permission
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return true;
        WatchService.channels(manager);
        return manager.getNotificationChannel(WatchService.CHANNEL_ALERTS).getImportance() != NotificationManager.IMPORTANCE_NONE;
    }

    private boolean batteryUnrestricted() {
        return ((PowerManager) getContext().getSystemService(Context.POWER_SERVICE)).isIgnoringBatteryOptimizations(getContext().getPackageName());
    }

    private Uri app() {
        return Uri.fromParts("package", getContext().getPackageName(), null);
    }

    private void open(PluginCall call, Intent intent, Intent otherwise) {
        for (Intent i : new Intent[] { intent, otherwise }) {
            try {
                getActivity().startActivity(i);
                call.resolve();
                return;
            } catch (ActivityNotFoundException | SecurityException e) {
                // some brands leave a settings page out
            }
        }
        call.reject("Your phone doesn't have this settings page.");
    }
}
