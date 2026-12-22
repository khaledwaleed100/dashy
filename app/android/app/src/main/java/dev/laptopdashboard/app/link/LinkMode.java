package dev.laptopdashboard.app.link;

import android.net.wifi.WifiManager;

/** Which kind of Wi-Fi lock to ask this Android version for. */
final class LinkMode {

    private LinkMode() {}

    /** Android 10 (API 29) added the low-latency mode; older ones only know high performance. */
    @SuppressWarnings("deprecation")
    static int forApi(int sdk) {
        return sdk >= 29 ? WifiManager.WIFI_MODE_FULL_LOW_LATENCY : WifiManager.WIFI_MODE_FULL_HIGH_PERF;
    }
}
