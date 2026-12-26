package dev.laptopdashboard.app.files;

import static org.junit.Assert.*;

import dev.laptopdashboard.app.net.SecureSocket;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.io.RandomAccessFile;
import java.net.Proxy;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Base64;
import java.util.List;
import java.util.Random;
import java.util.concurrent.Callable;
import java.util.concurrent.Executors;
import java.util.concurrent.LinkedBlockingQueue;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.ScheduledFuture;
import java.util.concurrent.TimeUnit;
import java.util.function.BooleanSupplier;
import okhttp3.MediaType;
import okhttp3.OkHttpClient;
import okhttp3.Request;
import okhttp3.RequestBody;
import okhttp3.Response;
import org.json.JSONArray;
import org.json.JSONObject;
import org.junit.Assume;
import org.junit.Test;

/**
 * The real TransferEngine, over OkHttp, against the real laptop program (FAKE=1), said yes to through the window's API.
 * test-java.sh starts the program and names its folder; without that (Gradle) this is skipped.
 */
public class LiveAgentTest {

    private static final long SIZE = 200_000_000;
    private static final String MODEL = "Test phone";

    private final OkHttpClient http = new OkHttpClient.Builder().proxy(Proxy.NO_PROXY).readTimeout(120, TimeUnit.SECONDS).build();
    private final ScheduledExecutorService thread = Executors.newSingleThreadScheduledExecutor(); // the engine's one thread
    private final LinkedBlockingQueue<JSONObject> pushed = new LinkedBlockingQueue<>(); // to the app connection
    private volatile SecureSocket filer; // the engine's connection, to be cut
    private volatile int opened;

    private File dir, received, phone;
    private String token, key, ui, ws;
    private TransferEngine engine;

    @Test
    public void filesGoBothWaysThroughTheRealLaptopProgram() throws Exception {
        String live = System.getenv("DASHY_LIVE_DIR");
        Assume.assumeNotNull(live);
        dir = new File(live);
        received = new File(dir, "received");
        phone = new File(dir, "phone");
        phone.mkdirs();
        JSONObject config = new JSONObject(read(new File(dir, "config.json")));
        JSONObject window = new JSONObject(read(new File(dir, "ui.json")));
        ws = "ws://127.0.0.1:" + config.getInt("port");
        token = enrol(config.getString("pairSecret"));
        key = window.getString("key");
        ui = "http://127.0.0.1:" + window.getInt("port");
        engine = engine();

        // sent while only the background watcher is there: the app, opened later, still gets it
        SecureSocket watcher = socket(new JSONObject().put("type", "hello").put("role", "watch").put("device", "live-phone")
            .put("name", MODEL).put("can", new JSONArray().put("xfer").put("link").put("sent").put("ring")), new LinkedBlockingQueue<>());
        until("the watcher is in", () -> state().optJSONObject("can").optBoolean("link"));
        api("/api/link", new JSONObject().put("url", "https://example.com/a?x=1|2&y={3}"));
        SecureSocket app = socket(new JSONObject().put("type", "hello").put("name", MODEL)
            .put("can", new JSONArray().put("xfer").put("link").put("sent")), pushed);
        JSONObject link = next("sent");
        String opens = Links.parse(link.getString("url"));
        assertNotNull("the phone takes the laptop's link", opens);
        app.send(Wire.cmd(1, "link.open", new JSONObject().put("url", Links.parse("https://example.com/a|b?q={c}#d|e"))));
        assertTrue("the laptop takes the phone's link", next("result").getBoolean("ok"));

        File original = random(new File(dir, "original.bin"), SIZE);
        byte[] sha = sha(original);

        // phone to laptop, the connection cut in the middle
        String id = "000000000000000000000001";
        upload(id, original);
        yes(id);
        cutMidway(id);
        done(id);
        assertEquals(MODEL, laptop(id).getString("phone"));
        assertArrayEquals(sha, sha(new File(received, "up.bin")));
        assertEquals(Arrays.asList("up.bin"), names(received));

        // laptop to phone, the connection cut in the middle
        id = offer("down.bin", original);
        cutMidway(id);
        done(id);
        assertArrayEquals(sha, sha(new File(phone, "down.bin")));
        assertEquals(Arrays.asList("down.bin"), names(phone));

        // cancelled from each side, both ways
        for (boolean fromPhone : new boolean[] { true, false }) {
            id = "00000000000000000000001" + (fromPhone ? "0" : "1");
            upload(id, original);
            yes(id);
            cancel(id, fromPhone);
            id = offer("gone.bin", original);
            cancel(id, fromPhone);
        }
        until("no part is left", () -> names(received).equals(Arrays.asList("up.bin")) && names(phone).equals(Arrays.asList("down.bin"))
            && names(new File(dir, "outbox")).isEmpty());

        app.close(1000, null);
        watcher.close(1000, null);
        thread.shutdownNow();
    }

    // ---- the phone ----

    private void upload(String id, File f) throws Exception {
        on(() -> {
            engine.send(id, Arrays.asList(new Offer.Item("up.bin", f.length(), f.getPath())));
            return null;
        });
        until("the laptop asks", () -> "asking".equals(laptop(id).optString("state")));
    }

    private void yes(String id) throws Exception {
        api("/api/transfers/answer", new JSONObject().put("id", id).put("accept", true));
    }

    /** The laptop sends a copy of f, the way a dropped file goes, and the phone says yes. */
    private String offer(String name, File f) throws Exception {
        String drop = api("/api/send/drop", new JSONObject().put("files", new JSONArray().put(new JSONObject().put("name", name).put("size", f.length()))))
            .getJSONObject("data").getString("drop");
        call(new Request.Builder().url(ui + "/api/send/drop/" + drop + "/0").put(RequestBody.create(f, MediaType.parse("application/octet-stream"))));
        api("/api/send/drop/done", new JSONObject().put("drop", drop));
        Offer o = Offer.parse(next("offer"));
        assertNotNull(o);
        on(() -> {
            engine.receive(o);
            return null;
        });
        return o.id;
    }

    private JSONObject mine(String id) {
        try {
            return on(() -> {
                JSONArray a = engine.snapshot();
                for (int i = 0; i < a.length(); i++) if (id.equals(a.getJSONObject(i).getString("id"))) return a.getJSONObject(i);
                return new JSONObject();
            });
        } catch (Exception e) {
            throw new AssertionError(e);
        }
    }

    private void midway(String id) throws Exception {
        until("some of it is over", () -> {
            assertNotEquals("finished before it could be interrupted", "done", mine(id).optString("state"));
            return mine(id).optLong("done") > SIZE / 10;
        });
    }

    private void cutMidway(String id) throws Exception {
        midway(id);
        int before = opened;
        filer.cancel();
        until("it connects again", () -> opened > before);
    }

    private void cancel(String id, boolean fromPhone) throws Exception {
        midway(id);
        if (fromPhone) {
            on(() -> {
                engine.cancel(id);
                return null;
            });
        } else {
            api("/api/transfers/cancel", new JSONObject().put("id", id));
        }
        until("both say cancelled: " + id, () -> "cancelled".equals(mine(id).optString("state")) && "cancelled".equals(laptop(id).optString("state")));
    }

    private void done(String id) throws Exception {
        until("both say done: " + id, () -> {
            String a = mine(id).optString("state"), b = laptop(id).optString("state");
            assertNotEquals(mine(id).optString("error"), "failed", a);
            return a.equals("done") && b.equals("done");
        });
    }

    private TransferEngine engine() {
        TransferEngine.Net net = events -> {
            SecureSocket s = SecureSocket.open(http, ws, token, new SecureSocket.Listener() {
                @Override
                public void onOpen(SecureSocket socket) {
                    opened++;
                    socket.send(Wire.hello("live-phone", MODEL));
                }

                @Override
                public void onMessage(SecureSocket socket, String raw) {
                    thread.execute(() -> events.message(raw));
                }

                @Override
                public void onClosing(SecureSocket socket, int code, String reason) {
                    thread.execute(() -> events.closed(code, reason));
                }

                @Override
                public void onFailure(SecureSocket socket, Throwable t) {
                    thread.execute(() -> events.closed(1006, ""));
                }
            });
            filer = s;
            return new TransferEngine.Link() {
                @Override
                public boolean send(String text) {
                    return s.send(text);
                }

                @Override
                public void close() {
                    if (!s.close(1000, null)) s.cancel();
                }
            };
        };
        TransferEngine.Io io = new TransferEngine.Io() {
            @Override
            public TransferEngine.Source source(String ref) throws IOException {
                RandomAccessFile f = new RandomAccessFile(ref, "r");
                return new TransferEngine.Source() {
                    @Override
                    public int read(long offset, byte[] into) throws IOException {
                        f.seek(offset);
                        int n = 0;
                        for (int r; n < into.length && (r = f.read(into, n, into.length - n)) >= 0; ) n += r;
                        return n;
                    }

                    @Override
                    public void close() {
                        try {
                            f.close();
                        } catch (IOException e) {
                            throw new AssertionError(e);
                        }
                    }
                };
            }

            @Override
            public TransferEngine.Sink sink(String name, long size) throws IOException {
                File part = new File(phone, name + ".part");
                OutputStream out = new FileOutputStream(part);
                return new TransferEngine.Sink() {
                    @Override
                    public void write(byte[] bytes) throws IOException {
                        out.write(bytes);
                    }

                    @Override
                    public String finish() throws IOException {
                        out.close();
                        if (!part.renameTo(new File(phone, name))) throw new IOException("rename");
                        return name;
                    }

                    @Override
                    public void abort() {
                        try {
                            out.close();
                        } catch (IOException e) {
                            throw new AssertionError(e);
                        }
                        part.delete();
                    }
                };
            }

            @Override public long free() { return phone.getUsableSpace(); }
            @Override public String encode(byte[] b) { return Base64.getEncoder().encodeToString(b); }
            @Override public byte[] decode(String s) { return Base64.getDecoder().decode(s); }
        };
        TransferEngine.Timer timer = (ms, run) -> {
            ScheduledFuture<?> f = thread.schedule(run, ms, TimeUnit.MILLISECONDS);
            return () -> f.cancel(false);
        };
        TransferEngine.Out out = new TransferEngine.Out() {
            @Override public void changed() {}
            @Override public void idle() {}
        };
        return new TransferEngine(net, io, () -> System.nanoTime() / 1_000_000, timer, out);
    }

    private <T> T on(Callable<T> c) throws Exception {
        return thread.submit(c).get(60, TimeUnit.SECONDS);
    }

    // ---- the app connection and the window ----

    /** Joins as a new phone does with the QR code, and returns the key it is given. */
    private String enrol(String secret) throws Exception {
        LinkedBlockingQueue<String> got = new LinkedBlockingQueue<>();
        SecureSocket s = SecureSocket.open(http, ws, "pair:" + secret, new SecureSocket.Listener() {
            @Override
            public void onOpen(SecureSocket socket) {
                socket.send("{\"type\":\"hello\",\"can\":[\"key\"]}");
            }

            @Override
            public void onMessage(SecureSocket socket, String raw) {
                JSONObject o = Wire.parse(raw);
                if (o != null && "key".equals(o.opt("type"))) got.add(o.optString("id") + ":" + o.optString("key"));
            }
        });
        String credential = got.poll(30, TimeUnit.SECONDS);
        assertNotNull("the laptop gives the phone its own key", credential);
        s.close(1000, null);
        return credential;
    }

    private SecureSocket socket(JSONObject hello, LinkedBlockingQueue<JSONObject> into) {
        return SecureSocket.open(http, ws, token, new SecureSocket.Listener() {
            @Override
            public void onOpen(SecureSocket socket) {
                socket.send(hello.toString());
            }

            @Override
            public void onMessage(SecureSocket socket, String raw) {
                JSONObject o = Wire.parse(raw);
                if (o != null && Arrays.asList("offer", "sent", "result").contains(o.optString("type"))) into.add(o);
            }
        });
    }

    private JSONObject next(String type) throws Exception {
        for (JSONObject o; (o = pushed.poll(30, TimeUnit.SECONDS)) != null; ) if (type.equals(o.optString("type"))) return o;
        throw new AssertionError("nothing of type " + type + " arrived");
    }

    private JSONObject call(Request.Builder request) throws Exception {
        try (Response r = http.newCall(request.header("X-Rabtix-Key", key).build()).execute()) {
            JSONObject o = new JSONObject(r.body().string());
            assertTrue(o.toString(), o.optBoolean("ok", true));
            return o;
        }
    }

    private JSONObject api(String path, JSONObject body) throws Exception {
        return call(new Request.Builder().url(ui + path).post(RequestBody.create(body.toString().getBytes(StandardCharsets.UTF_8))));
    }

    private JSONObject state() {
        try {
            return call(new Request.Builder().url(ui + "/api/state"));
        } catch (Exception e) {
            throw new AssertionError(e);
        }
    }

    private JSONObject laptop(String id) {
        JSONArray a = state().optJSONArray("transfers");
        for (int i = 0; i < a.length(); i++) if (id.equals(a.optJSONObject(i).optString("id"))) return a.optJSONObject(i);
        return new JSONObject();
    }

    // ---- files ----

    private static void until(String what, BooleanSupplier is) throws InterruptedException {
        long end = System.nanoTime() + TimeUnit.SECONDS.toNanos(120);
        while (!is.getAsBoolean()) {
            assertTrue("waited too long: " + what, System.nanoTime() < end);
            Thread.sleep(5);
        }
    }

    private static List<String> names(File folder) {
        List<String> out = new ArrayList<>();
        File[] all = folder.listFiles();
        if (all != null) {
            for (File f : all) {
                if (f.isFile()) out.add(f.getName());
                else if (!f.getName().equals("To phone")) out.addAll(names(f));
            }
        }
        return out;
    }

    private static File random(File f, long size) throws IOException {
        Random r = new Random(7);
        byte[] b = new byte[1_000_000];
        try (OutputStream out = new FileOutputStream(f)) {
            for (long left = size; left > 0; left -= b.length) {
                r.nextBytes(b);
                out.write(b, 0, (int) Math.min(left, b.length));
            }
        }
        return f;
    }

    private static byte[] sha(File f) throws Exception {
        MessageDigest d = MessageDigest.getInstance("SHA-256");
        byte[] b = new byte[1_000_000];
        try (InputStream in = new FileInputStream(f)) {
            for (int n; (n = in.read(b)) >= 0; ) d.update(b, 0, n);
        }
        return d.digest();
    }

    private static String read(File f) throws IOException {
        byte[] b = new byte[(int) f.length()];
        try (InputStream in = new FileInputStream(f)) {
            assertEquals(b.length, in.read(b));
        }
        return new String(b, StandardCharsets.UTF_8);
    }
}
