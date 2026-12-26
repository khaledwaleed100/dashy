package dev.laptopdashboard.app.net;

import java.io.ByteArrayOutputStream;
import java.nio.charset.StandardCharsets;
import java.security.GeneralSecurityException;
import java.util.Arrays;
import java.util.regex.Pattern;
import okhttp3.OkHttpClient;
import okhttp3.Request;
import okhttp3.Response;
import okhttp3.WebSocket;
import okhttp3.WebSocketListener;
import okio.ByteString;

/**
 * A connection to the laptop that does the handshake and encrypts: text in and out. How records travel: see
 * agent/src/secure.ts. The credential is "id:key", this phone's own name and key at the laptop.
 */
public final class SecureSocket {

    public interface Listener {
        /** Safe to talk: the handshake is done. */
        default void onOpen(SecureSocket socket) {}
        default void onMessage(SecureSocket socket, String text) {}
        default void onClosing(SecureSocket socket, int code, String reason) {}
        default void onFailure(SecureSocket socket, Throwable t) {}
    }

    private static final Pattern CREDENTIAL = Pattern.compile("(pair|local|[0-9a-f]{12}):[0-9a-f]{64}");
    private static final int CHUNK = 65_518; // 65535 minus the 16-byte tag and the flag
    private static final int MAX_MESSAGE = 16_500_000;

    private final Listener listener;
    private final String id;
    private final byte[] psk;
    private final ByteArrayOutputStream parts = new ByteArrayOutputStream();
    private Noise.Handshake hand;
    private Noise.Session session;
    private volatile WebSocket raw;

    public static boolean isCredential(String s) {
        return s != null && CREDENTIAL.matcher(s).matches();
    }

    private SecureSocket(String credential, Listener listener) {
        if (!isCredential(credential)) throw new IllegalArgumentException("credential"); // never says what it was
        this.listener = listener;
        this.id = credential.substring(0, credential.indexOf(':'));
        this.psk = new byte[32];
        String hex = credential.substring(id.length() + 1);
        for (int i = 0; i < 32; i++) psk[i] = (byte) Integer.parseInt(hex.substring(2 * i, 2 * i + 2), 16);
    }

    public static SecureSocket open(OkHttpClient client, String url, String credential, Listener listener) {
        SecureSocket s = new SecureSocket(credential, listener);
        WebSocket ws = client.newWebSocket(new Request.Builder().url(url).build(), s.new Raw());
        s.raw = ws;
        return s;
    }

    /** false if the connection isn't open (yet, or any more). */
    public synchronized boolean send(String text) {
        if (session == null) return false;
        byte[] bytes = text.getBytes(StandardCharsets.UTF_8);
        int at = 0;
        try {
            do {
                int n = Math.min(CHUNK, bytes.length - at);
                byte[] record = new byte[n + 1];
                record[0] = (byte) (at + n < bytes.length ? 1 : 0);
                System.arraycopy(bytes, at, record, 1, n);
                at += n;
                if (!raw.send(ByteString.of(session.seal(record)))) return false;
            } while (at < bytes.length);
        } catch (GeneralSecurityException e) {
            raw.cancel();
            return false;
        }
        return true;
    }

    public long queueSize() {
        return raw.queueSize();
    }

    public boolean close(int code, String reason) {
        return raw.close(code, reason);
    }

    public void cancel() {
        raw.cancel();
    }

    /** The records of one message, joined; null until the last has come. */
    private synchronized String take(byte[] frame) throws GeneralSecurityException {
        byte[] record = session.open(frame);
        if (record.length < 1 || record[0] < 0 || record[0] > 1 || parts.size() + record.length - 1 > MAX_MESSAGE) throw new GeneralSecurityException("record");
        parts.write(record, 1, record.length - 1);
        if (record[0] == 1) return null;
        String text = new String(parts.toByteArray(), StandardCharsets.UTF_8);
        parts.reset();
        return text;
    }

    private final class Raw extends WebSocketListener {

        @Override
        public void onOpen(WebSocket ws, Response response) {
            raw = ws;
            try {
                byte[] name = id.getBytes(StandardCharsets.US_ASCII);
                synchronized (SecureSocket.this) {
                    hand = new Noise.Handshake(psk, ("dashy/2|" + id).getBytes(StandardCharsets.US_ASCII), null, new byte[0]);
                    ws.send(ByteString.of(Noise.join(new byte[] { 2, (byte) name.length }, name, hand.message)));
                }
            } catch (GeneralSecurityException e) {
                ws.cancel();
            }
        }

        @Override
        public void onMessage(WebSocket ws, ByteString frame) {
            try {
                boolean first;
                synchronized (SecureSocket.this) {
                    first = session == null;
                    if (first) session = hand.finish(frame.toByteArray());
                }
                if (first) {
                    listener.onOpen(SecureSocket.this);
                    return;
                }
                String text = take(frame.toByteArray());
                if (text != null) listener.onMessage(SecureSocket.this, text);
            } catch (GeneralSecurityException e) {
                ws.cancel(); // not from the laptop, or damaged: onFailure follows
            }
        }

        @Override
        public void onMessage(WebSocket ws, String text) {
            ws.cancel(); // the laptop never speaks in the open
        }

        @Override
        public void onClosing(WebSocket ws, int code, String reason) {
            listener.onClosing(SecureSocket.this, code, reason);
        }

        @Override
        public void onFailure(WebSocket ws, Throwable t, Response response) {
            listener.onFailure(SecureSocket.this, t);
        }
    }
}
