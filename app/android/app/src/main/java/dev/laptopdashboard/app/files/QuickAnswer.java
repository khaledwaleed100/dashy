package dev.laptopdashboard.app.files;

import android.content.Context;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import dev.laptopdashboard.app.net.LaptopNet;
import dev.laptopdashboard.app.net.SecureSocket;
import java.util.concurrent.atomic.AtomicBoolean;
import org.json.JSONObject;

/** One command over a short "files" connection of its own, without a service. */
public final class QuickAnswer {

    private static final long LIMIT = 8000;

    private QuickAnswer() {}

    /** done runs exactly once, on any thread, whether or not it worked. */
    public static void send(Context context, String cmd, JSONObject args, Runnable done) {
        Pairing pairing = Pairing.load(context);
        AtomicBoolean over = new AtomicBoolean();
        if (!pairing.paired()) {
            done.run();
            return;
        }
        SecureSocket[] socket = new SecureSocket[1];
        Handler main = new Handler(Looper.getMainLooper());
        Runnable end = () -> {
            if (!over.compareAndSet(false, true)) return;
            synchronized (socket) {
                if (socket[0] != null) socket[0].close(1000, null);
            }
            done.run();
        };
        try {
            synchronized (socket) {
                socket[0] = LaptopNet.open(context, pairing.url, pairing.token, new SecureSocket.Listener() {
                    @Override
                    public void onOpen(SecureSocket ws) {
                        // its own device name, so that a running transfer's connection is not replaced
                        ws.send(Wire.hello(pairing.device + (cmd.equals("xfer.answer") ? "-answer" : "-quick"), Build.MODEL));
                    }

                    @Override
                    public void onMessage(SecureSocket ws, String raw) {
                        JSONObject m = Wire.parse(raw);
                        if (m == null) return;
                        if ("ready".equals(m.opt("type"))) {
                            if (Wire.lists(m.opt("features"), "xfer")) ws.send(Wire.cmd(1, cmd, args));
                            else end.run();
                        } else if ("result".equals(m.opt("type"))) {
                            end.run();
                        }
                    }

                    @Override
                    public void onClosing(SecureSocket ws, int code, String reason) {
                        end.run();
                    }

                    @Override
                    public void onFailure(SecureSocket ws, Throwable t) {
                        end.run();
                    }
                });
            }
        } catch (RuntimeException e) {
            end.run();
            return;
        }
        main.postDelayed(end, LIMIT);
    }
}
