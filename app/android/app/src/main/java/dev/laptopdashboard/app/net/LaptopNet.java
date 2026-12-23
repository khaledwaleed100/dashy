package dev.laptopdashboard.app.net;

import android.content.Context;
import android.net.ConnectivityManager;
import android.net.Network;
import android.net.NetworkCapabilities;
import java.net.Proxy;
import java.util.Arrays;
import java.util.concurrent.TimeUnit;
import okhttp3.OkHttpClient;
import okhttp3.Request;
import okhttp3.WebSocket;
import okhttp3.WebSocketListener;

/** The way to the laptop: over Wi-Fi or Ethernet, never mobile data, no proxy, no redirects (as WatchService). */
public final class LaptopNet {

    private static OkHttpClient client;

    private LaptopNet() {}

    /** Throws a RuntimeException for an address OkHttp can't use. */
    public static WebSocket open(Context context, String url, WebSocketListener listener) {
        ConnectivityManager connectivity = (ConnectivityManager) context.getSystemService(Context.CONNECTIVITY_SERVICE);
        OkHttpClient c = base();
        Network network = local(connectivity);
        // behind a VPN Android may forbid choosing a network; the normal route is then the one the app itself uses
        NetworkCapabilities active = connectivity.getNetworkCapabilities(connectivity.getActiveNetwork());
        if (network != null && (active == null || !active.hasTransport(NetworkCapabilities.TRANSPORT_VPN))) {
            c = c.newBuilder()
                .socketFactory(network.getSocketFactory()) // Android may prefer mobile data when the Wi-Fi has no internet
                .dns(host -> Arrays.asList(network.getAllByName(host)))
                .build();
        }
        return c.newWebSocket(new Request.Builder().url(url).build(), listener);
    }

    private static synchronized OkHttpClient base() {
        if (client == null) {
            client = new OkHttpClient.Builder()
                .connectTimeout(10, TimeUnit.SECONDS)
                .pingInterval(10, TimeUnit.SECONDS)
                .proxy(Proxy.NO_PROXY)
                .followRedirects(false) // the code goes to the paired laptop only
                .build();
        }
        return client;
    }

    @SuppressWarnings("deprecation") // getAllNetworks: asked once per connection, a callback would be more code
    private static Network local(ConnectivityManager connectivity) {
        for (Network n : connectivity.getAllNetworks()) {
            NetworkCapabilities c = connectivity.getNetworkCapabilities(n);
            if (c == null || c.hasTransport(NetworkCapabilities.TRANSPORT_VPN)) continue;
            if (c.hasTransport(NetworkCapabilities.TRANSPORT_WIFI) || c.hasTransport(NetworkCapabilities.TRANSPORT_ETHERNET)) return n;
        }
        return null;
    }
}
