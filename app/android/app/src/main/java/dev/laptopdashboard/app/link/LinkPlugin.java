package dev.laptopdashboard.app.link;

import android.content.Context;
import android.net.wifi.WifiManager;
import android.os.Build;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/**
 * Keeps the phone's Wi-Fi from dozing while the Touchpad or Screen page is open, so the mouse doesn't stutter.
 * Without the lock the app works as before, so nothing here ever fails a call: the page is only told if it is held.
 */
@CapacitorPlugin(name = "FastLink")
public class LinkPlugin extends Plugin {

    // Both are only touched on the main thread, where Android also pauses and resumes the app.
    private WifiManager.WifiLock lock;
    private boolean paused;

    @PluginMethod
    public void hold(PluginCall call) {
        // Plugin methods arrive on Capacitor's own thread. On the main thread this can't slip in after a pause.
        getActivity().runOnUiThread(() -> {
            if (!paused) acquire();
            answer(call);
        });
    }

    @PluginMethod
    public void release(PluginCall call) {
        getActivity().runOnUiThread(() -> {
            letGo();
            answer(call);
        });
    }

    @Override
    protected void handleOnResume() {
        paused = false; // the page asks again itself
    }

    @Override
    protected void handleOnPause() {
        paused = true;
        letGo();
    }

    @Override
    protected void handleOnDestroy() {
        letGo();
    }

    private void acquire() {
        try {
            if (lock == null) {
                WifiManager wifi = (WifiManager) getContext().getApplicationContext().getSystemService(Context.WIFI_SERVICE);
                if (wifi == null) return; // a device without Wi-Fi
                lock = wifi.createWifiLock(LinkMode.forApi(Build.VERSION.SDK_INT), "dashy:link");
                lock.setReferenceCounted(false); // one release() is enough, however often the page asked
            }
            lock.acquire();
        } catch (RuntimeException e) {
            // Android refused: the answer says it isn't held
        }
    }

    private void letGo() {
        try {
            if (lock != null && lock.isHeld()) lock.release();
        } catch (RuntimeException e) {
            // the answer says whether it is still held
        }
    }

    private void answer(PluginCall call) {
        call.resolve(new JSObject().put("held", lock != null && lock.isHeld()));
    }
}
