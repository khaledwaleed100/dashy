package dev.laptopdashboard.app.files;

import java.io.IOException;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/**
 * Moves the files. Plain Java: the socket, the files, the clock and the timers come from outside, and every method and
 * every event must be called on one thread. Base64 too: Android 7 has no java.util.Base64.
 */
final class TransferEngine {

    interface Events {
        void message(String raw);
        void closed(int code, String reason); // also for a connection that never opened
    }

    interface Link {
        boolean send(String text);
        void close(); // no events after this are needed
    }

    interface Net {
        Link open(Events events); // says hello itself; null when not paired
    }

    interface Source {
        int read(long offset, byte[] into) throws IOException; // fills into as far as the file goes; 0 at its end
        void close();
    }

    interface Sink {
        void write(byte[] bytes) throws IOException;
        String finish() throws IOException; // the name it was saved under
        void abort();
    }

    interface Io {
        Source source(String ref) throws IOException;
        Sink sink(String name, long size) throws IOException;
        long free();
        String encode(byte[] b);
        byte[] decode(String s); // throws IllegalArgumentException
    }

    interface Clock {
        long now();
    }

    interface Timer {
        Runnable after(long ms, Runnable run); // returns how to take it back
    }

    interface Out {
        void changed();
        void idle(); // nothing left to do
    }

    static final String WHERE = "Download/Rabtix";
    private static final int WINDOW = 4, RUNNING = 2, LIVE = 4, KEPT = 20, TRIES = 3;
    private static final long ANSWER = 35_000, END_ANSWER = 70_000, HELLO = 15_000, LOST_AFTER = 600_000, CANCEL_WAIT = 15_000;
    private static final long ROOM_SPARE = 268_435_456, RUN_SPARE = 52_428_800, CHECK_EVERY = 67_108_864;
    private static final long[] WAITS = { 1000, 2000, 4000, 8000, 10_000 };

    private static final class Transfer {
        final String id;
        final boolean up;
        final List<Offer.Item> files = new ArrayList<>();
        int count, file, tries, inflight; // file: the one being moved; inflight: chunks or reads on their way
        long total, finished, sent, moved, best, checked; // finished: bytes of whole files; sent, moved: within this file
        String end, error; // end: the final state, null while live
        boolean offered, accepted, sync, control; // control: a command other than a chunk or read is on its way
        Source source;
        Sink sink;
        boolean sinkDone;
        final Map<Long, byte[]> early = new HashMap<>(); // read answers that came before their turn
        final Rate rate = new Rate();

        Transfer(String id, boolean up) {
            this.id = id;
            this.up = up;
        }

        long done() {
            return finished + moved;
        }
    }

    private static final class Request {
        Transfer transfer; // null for a cancel
        String cmd, cancelled;
        int file, length;
        long offset;
        Runnable timeout;
    }

    private final Net net;
    private final Io io;
    private final Clock clock;
    private final Timer timer;
    private final Out out;
    private final LinkedHashMap<String, Transfer> transfers = new LinkedHashMap<>();
    private final LinkedHashMap<String, String> cancels = new LinkedHashMap<>(); // id -> reason, still to be told
    private final Map<Integer, Request> waiting = new HashMap<>();
    private Link link;
    private int generation, lastId, attempt, turn;
    private boolean ready, pumping, wasBusy;
    private Runnable retry, hello, lost, cancelLimit;

    TransferEngine(Net net, Io io, Clock clock, Timer timer, Out out) {
        this.net = net;
        this.io = io;
        this.clock = clock;
        this.timer = timer;
        this.out = out;
    }

    // ---- what the app asks for ----

    void send(String id, List<Offer.Item> files) {
        Transfer t = add(id, true);
        if (t == null) return;
        long total = 0;
        for (Offer.Item f : files) total += f.size;
        t.files.addAll(files);
        t.count = files.size();
        t.total = total;
        if (files.isEmpty() || files.size() > Offer.MAX_FILES || total < 0 || total > Wire.MAX) finish(t, "failed", Wire.LIST);
        else if (live() > LIVE) finish(t, "failed", Wire.MANY);
        pump();
    }

    /** The user said yes to an offer. */
    void receive(Offer offer) {
        Transfer t = add(offer.id, false);
        if (t == null) return;
        t.files.addAll(offer.files);
        t.count = offer.count;
        t.total = offer.total;
        if (live() > LIVE) finish(t, "failed", Wire.MANY);
        pump();
    }

    void cancel(String id) {
        Transfer t = transfers.get(id);
        if (t == null || t.end != null) return;
        cancels.put(id, "");
        finish(t, "cancelled", null);
        pump();
    }

    void cancelAll() {
        for (String id : new ArrayList<>(transfers.keySet())) cancel(id);
    }

    /** The pairing is going: tell the old laptop what can still be told, and keep nothing for the next one. */
    void reset() {
        cancelAll();
        cancels.clear();
        drop();
        pump();
    }

    void clear() {
        for (String id : new ArrayList<>(transfers.keySet())) if (transfers.get(id).end != null) transfers.remove(id);
        out.changed();
    }

    void networkUp() {
        if (ready || !busy()) return;
        drop(); // whatever was being tried used the old network
        attempt = 0;
        pump();
    }

    boolean busy() {
        return live() > 0 || !cancels.isEmpty();
    }

    boolean has(String id) {
        return transfers.containsKey(id);
    }

    /** As PhoneTransfer in Contract C, newest first. Holds no address of any file. */
    JSONArray snapshot() {
        List<JSONObject> list = new ArrayList<>();
        try {
            for (Transfer t : transfers.values()) {
                String state = t.end != null ? t.end
                    : !ready ? (t.accepted ? "waiting" : "connecting")
                    : t.accepted ? "running" : t.offered ? "asking" : "connecting";
                JSONArray files = new JSONArray();
                for (int i = 0; i < t.files.size() && i < Offer.SHOWN; i++) {
                    files.put(new JSONObject().put("name", t.files.get(i).name).put("size", t.files.get(i).size));
                }
                Long rate = state.equals("running") ? t.rate.perSecond(clock.now()) : null;
                JSONObject o = new JSONObject().put("id", t.id).put("dir", t.up ? "up" : "down").put("state", state)
                    .put("files", files).put("count", t.count).put("total", t.total).put("done", t.done())
                    .put("rate", rate == null ? JSONObject.NULL : rate)
                    .put("left", rate == null || rate <= 0 ? JSONObject.NULL : (t.total - t.done() + rate - 1) / rate);
                if (t.error != null) o.put("error", t.error);
                if (!t.up && state.equals("done")) o.put("where", WHERE);
                list.add(0, o);
            }
        } catch (JSONException e) {
            throw new IllegalStateException("snapshot");
        }
        return new JSONArray(list);
    }

    // ---- the connection ----

    private Transfer add(String id, boolean up) {
        if (transfers.containsKey(id)) return null;
        for (String old : new ArrayList<>(transfers.keySet())) {
            if (transfers.size() >= KEPT && transfers.get(old).end != null) transfers.remove(old);
        }
        Transfer t = new Transfer(id, up);
        transfers.put(id, t);
        wasBusy = true;
        return t;
    }

    private int live() {
        int n = 0;
        for (Transfer t : transfers.values()) if (t.end == null) n++;
        return n;
    }

    private void connect() {
        if (link != null || retry != null) return;
        final int mine = ++generation;
        if (lost == null) {
            lost = timer.after(LOST_AFTER, () -> {
                lost = null;
                failAll(Wire.LOST);
                pump();
            });
        }
        link = net.open(new Events() {
            @Override
            public void message(String raw) {
                if (mine == generation) heard(raw);
            }

            @Override
            public void closed(int code, String reason) {
                if (mine != generation) return;
                if (code == 1008 && "unauthorized".equals(reason)) failAll(Wire.PAIR);
                else again();
                pump();
            }
        });
        if (link == null) failAll(Wire.PAIR);
        else hello = timer.after(HELLO, () -> {
            again();
            pump();
        });
    }

    private void again() {
        drop();
        if (!busy()) return;
        retry = timer.after(WAITS[Math.min(attempt++, WAITS.length - 1)], () -> {
            retry = null;
            pump();
        });
    }

    /** Lets go of the connection; everything on its way is asked again on the next one. */
    private void drop() {
        generation++;
        if (link != null) link.close();
        link = null;
        ready = false;
        for (Request r : waiting.values()) r.timeout.run();
        waiting.clear();
        hello = stop(hello);
        retry = stop(retry);
        for (Transfer t : transfers.values()) {
            t.offered = t.control = false;
            t.inflight = 0;
            t.sync = true;
            t.early.clear();
        }
    }

    private static Runnable stop(Runnable timer) {
        if (timer != null) timer.run();
        return null;
    }

    private void failAll(String why) {
        cancels.clear();
        drop();
        for (Transfer t : transfers.values()) if (t.end == null) finish(t, "failed", why);
    }

    private void finish(Transfer t, String end, String error) {
        t.end = end;
        t.error = error;
        t.early.clear();
        if (t.source != null) t.source.close();
        t.source = null;
        if (t.sink != null && !t.sinkDone) t.sink.abort();
        t.sink = null;
    }

    private void fail(Transfer t, String why) {
        cancels.put(t.id, why.equals(Wire.PHONE_ROOM) ? "no-room" : "failed");
        finish(t, "failed", why);
    }

    private void tryAgain(Transfer t, String why) {
        t.sync = true;
        t.early.clear();
        if (++t.tries >= TRIES) fail(t, why);
    }

    // ---- what to say next ----

    private void pump() {
        if (pumping) return;
        pumping = true;
        if (busy()) {
            wasBusy = true;
            if (!ready) connect();
        }
        if (ready) say();
        if (live() > 0 || cancels.isEmpty()) cancelLimit = stop(cancelLimit);
        else if (cancelLimit == null) {
            cancelLimit = timer.after(CANCEL_WAIT, () -> {
                cancelLimit = null;
                cancels.clear();
                pump();
            });
        }
        pumping = false;
        if (!busy()) {
            drop();
            lost = stop(lost);
            attempt = 0;
            out.changed();
            if (wasBusy) {
                wasBusy = false;
                out.idle();
            }
            return;
        }
        out.changed();
    }

    private void say() {
        for (Map.Entry<String, String> c : cancels.entrySet()) {
            boolean asked = false;
            for (Request r : waiting.values()) asked |= c.getKey().equals(r.cancelled);
            if (asked) continue;
            JSONObject a = args(c.getKey());
            if (!c.getValue().isEmpty()) put(a, "reason", c.getValue());
            Request r = new Request();
            r.cancelled = c.getKey();
            ask(r, "xfer.cancel", a, ANSWER);
        }
        for (Transfer t : transfers.values()) if (t.end == null && !t.control) control(t);
        // the four places are shared in turn between the first two that have bytes to move
        List<Transfer> movers = new ArrayList<>();
        for (Transfer t : transfers.values()) {
            if (movers.size() < RUNNING && t.end == null && t.accepted && !t.sync && !t.control) movers.add(t);
        }
        int places = WINDOW;
        for (Transfer t : transfers.values()) places -= t.inflight;
        for (int idle = 0; places > 0 && idle < movers.size(); ) {
            Transfer t = movers.get(turn++ % movers.size());
            if (move(t)) {
                places--;
                idle = 0;
            } else {
                idle++;
            }
        }
    }

    private void control(Transfer t) {
        Request r = new Request();
        r.transfer = t;
        JSONObject a = args(t.id);
        if (!t.accepted) {
            if (t.up) {
                if (t.offered) return;
                JSONArray files = new JSONArray();
                for (Offer.Item f : t.files) {
                    JSONObject o = new JSONObject();
                    put(o, "name", f.name);
                    put(o, "size", f.size);
                    files.put(o);
                }
                put(a, "files", files);
                ask(r, "xfer.offer", a, ANSWER);
            } else {
                put(a, "accept", true);
                ask(r, "xfer.answer", a, ANSWER);
            }
            return;
        }
        if (t.inflight > 0) return;
        if (t.sync) {
            if (t.up) {
                ask(r, "xfer.state", a, ANSWER);
                return;
            }
            t.sent = t.moved; // our own file says where to go on from
            t.sync = false;
        }
        if (t.file >= t.files.size()) return;
        Offer.Item f = t.files.get(t.file);
        if (t.moved < f.size) return;
        r.file = t.file;
        put(a, "file", t.file);
        if (t.up) {
            if (t.source == null && !open(t, f)) return;
            try {
                if (t.source.read(f.size, new byte[1]) > 0) {
                    fail(t, Wire.CHANGED);
                    return;
                }
            } catch (IOException e) {
                fail(t, Wire.CHANGED);
                return;
            }
            ask(r, "xfer.end", a, END_ANSWER);
        } else {
            if (!t.sinkDone) {
                try {
                    if (t.sink == null) t.sink = io.sink(f.name, f.size); // an empty file
                    t.sink.finish();
                    t.sinkDone = true;
                } catch (IOException e) {
                    fail(t, Wire.SAVE);
                    return;
                }
            }
            ask(r, "xfer.got", a, ANSWER);
        }
    }

    private boolean open(Transfer t, Offer.Item f) {
        try {
            t.source = io.source(f.ref);
            return true;
        } catch (IOException e) {
            fail(t, Wire.CHANGED);
            return false;
        }
    }

    /** Sends one chunk or asks for one, if there is one to. */
    private boolean move(Transfer t) {
        if (t.end != null || t.file >= t.files.size()) return false;
        Offer.Item f = t.files.get(t.file);
        if (t.sent >= f.size) return false;
        Request r = new Request();
        r.transfer = t;
        r.file = t.file;
        r.offset = t.sent;
        r.length = (int) Math.min(Wire.CHUNK, f.size - t.sent);
        JSONObject a = args(t.id);
        put(a, "file", t.file);
        put(a, "offset", r.offset);
        if (t.up) {
            if (t.source == null && !open(t, f)) return false;
            byte[] b = new byte[r.length];
            try {
                if (t.source.read(r.offset, b) != r.length) throw new IOException("short");
            } catch (IOException e) {
                fail(t, Wire.CHANGED);
                return false;
            }
            put(a, "data", io.encode(b));
        } else {
            if (t.done() - t.checked >= CHECK_EVERY || t.checked == 0) {
                t.checked = Math.max(1, t.done());
                if (io.free() < t.total - t.done() + RUN_SPARE) {
                    fail(t, Wire.PHONE_ROOM);
                    return false;
                }
            }
            put(a, "length", r.length);
            put(a, "saved", t.done());
        }
        t.sent += r.length;
        t.inflight++;
        ask(r, t.up ? "xfer.chunk" : "xfer.read", a, ANSWER);
        return true;
    }

    private void ask(Request r, String cmd, JSONObject a, long limit) {
        final int id = ++lastId;
        r.cmd = cmd;
        if (r.transfer != null && !cmd.equals("xfer.chunk") && !cmd.equals("xfer.read")) r.transfer.control = true;
        r.timeout = timer.after(limit, () -> {
            if (waiting.remove(id) == null) return;
            if (r.transfer != null && r.transfer.end == null) tryAgain(r.transfer, Wire.LOST);
            again(); // an answer that never came: start afresh
            pump();
        });
        waiting.put(id, r);
        link.send(Wire.cmd(id, cmd, a));
    }

    private static JSONObject args(String offerId) {
        JSONObject a = new JSONObject();
        put(a, "offerId", offerId);
        return a;
    }

    private static void put(JSONObject o, String key, Object value) {
        try {
            o.put(key, value);
        } catch (JSONException e) {
            throw new IllegalStateException("args");
        }
    }

    // ---- what the laptop says ----

    private void heard(String raw) {
        JSONObject m = Wire.parse(raw);
        if (m == null) return;
        Object type = m.opt("type");
        if ("ready".equals(type)) {
            if (!Wire.lists(m.opt("features"), "xfer")) {
                failAll(Wire.OLD_LAPTOP);
            } else {
                ready = true;
                attempt = 0;
                hello = stop(hello);
                lost = stop(lost);
            }
        } else if ("xfer".equals(type)) {
            Transfer t = transfers.get(String.valueOf(m.opt("offerId")));
            if (t != null && t.end == null) state(t, m);
        } else if ("result".equals(type)) {
            long id = Wire.whole(m, "id");
            Request r = id < 0 || id > lastId ? null : waiting.remove((int) id);
            if (r == null) return;
            r.timeout.run();
            answered(r, Boolean.TRUE.equals(m.opt("ok")), m);
        } else {
            return;
        }
        pump();
    }

    /** A state of the offer, pushed or asked for. */
    private void state(Transfer t, JSONObject o) {
        Object s = o.opt("state");
        if ("running".equals(s)) {
            if (t.up && !t.accepted) {
                t.accepted = true;
                t.sync = true; // where to start is asked, never assumed
            }
        } else if ("done".equals(s)) {
            if (!t.up && t.file < t.files.size()) return; // our own files say when it is done
            complete(t);
        } else if ("declined".equals(s) || "cancelled".equals(s) || "expired".equals(s) || "failed".equals(s)) {
            String why = Wire.clean(o.opt("error"), 200);
            finish(t, (String) s, why.isEmpty() ? null : why);
        }
    }

    private void complete(Transfer t) {
        t.file = t.files.size();
        t.finished = t.total;
        t.moved = 0;
        finish(t, "done", null);
    }

    private void answered(Request r, boolean ok, JSONObject m) {
        if (r.transfer == null) {
            cancels.remove(r.cancelled);
            return;
        }
        Transfer t = r.transfer;
        boolean bytes = r.cmd.equals("xfer.chunk") || r.cmd.equals("xfer.read");
        if (bytes) t.inflight--;
        else t.control = false;
        if (t.end != null || (bytes && (r.file != t.file || t.sync))) return;
        JSONObject data = m.optJSONObject("data");
        if (!ok) {
            String why = Wire.clean(m.opt("error"), 200);
            if (why.isEmpty()) why = Wire.UNKNOWN;
            // the last "saved" for an offer the laptop has already closed
            if (r.cmd.equals("xfer.got") && r.file == t.files.size() - 1 && why.equals(Wire.UNKNOWN)) complete(t);
            else if (r.cmd.equals("xfer.offer") || r.cmd.equals("xfer.answer")) finish(t, "failed", why);
            else tryAgain(t, why);
            return;
        }
        switch (r.cmd) {
            case "xfer.offer":
                if (data == null) {
                    tryAgain(t, Wire.UNKNOWN);
                    return;
                }
                t.offered = true;
                state(t, data);
                return;
            case "xfer.answer":
                accepted(t, data);
                return;
            case "xfer.state":
                resume(t, data);
                return;
            case "xfer.chunk": {
                long received = Wire.whole(data, "received");
                if (received < r.offset + r.length || received > t.sent) tryAgain(t, Wire.PART);
                else moved(t, Math.max(t.moved, received));
                return;
            }
            case "xfer.read":
                read(t, r, data);
                return;
            default: // xfer.end and xfer.got: this file is over
                next(t);
        }
    }

    private void accepted(Transfer t, JSONObject data) {
        JSONArray a = data == null ? null : data.optJSONArray("files");
        List<Offer.Item> files = a == null || a.length() > Offer.MAX_FILES ? null : Offer.items(a);
        long total = 0;
        if (files != null) for (Offer.Item f : files) total += f.size;
        if (files == null || files.size() != t.count || total != t.total) { // not what the user said yes to
            fail(t, Wire.LIST);
            return;
        }
        t.files.clear();
        t.files.addAll(files);
        if (io.free() < total + ROOM_SPARE) {
            fail(t, Wire.PHONE_ROOM);
            return;
        }
        t.accepted = true;
        t.sync = false;
    }

    private void resume(Transfer t, JSONObject data) {
        if (data == null) {
            finish(t, "failed", Wire.UNKNOWN);
            return;
        }
        state(t, data);
        if (t.end != null) return;
        JSONArray a = data.optJSONArray("files");
        if (a == null || a.length() != t.files.size()) {
            tryAgain(t, Wire.PART);
            return;
        }
        long finished = 0;
        int i = 0;
        while (i < t.files.size() && a.optJSONObject(i) != null && a.optJSONObject(i).opt("name") instanceof String) finished += t.files.get(i++).size;
        long got = i < t.files.size() ? Wire.whole(a.optJSONObject(i), "received") : 0;
        if (got < 0 || (i < t.files.size() && got > t.files.get(i).size)) {
            tryAgain(t, Wire.PART);
            return;
        }
        if (i != t.file && t.source != null) {
            t.source.close();
            t.source = null;
        }
        t.file = i;
        t.finished = finished;
        t.sent = got;
        t.sync = false;
        moved(t, got);
    }

    private void read(Transfer t, Request r, JSONObject data) {
        Offer.Item f = t.files.get(t.file);
        if (data != null && Wire.whole(data, "size") >= 0 && Wire.whole(data, "size") != f.size) {
            fail(t, Wire.CHANGED);
            return;
        }
        byte[] b = null;
        try {
            if (data != null && data.opt("data") instanceof String) b = io.decode((String) data.opt("data"));
        } catch (IllegalArgumentException e) {
            // not base64: as if nothing came
        }
        if (b == null || b.length != r.length) {
            tryAgain(t, Wire.PART);
            return;
        }
        t.early.put(r.offset, b);
        try {
            for (byte[] next; (next = t.early.remove(t.moved)) != null; ) {
                if (t.sink == null) t.sink = io.sink(f.name, f.size);
                t.sink.write(next);
                moved(t, t.moved + next.length);
            }
        } catch (IOException e) {
            fail(t, io.free() < t.total - t.done() + RUN_SPARE ? Wire.PHONE_ROOM : Wire.SAVE);
        }
    }

    private void moved(Transfer t, long to) {
        t.moved = to;
        if (t.done() > t.best) {
            t.best = t.done();
            t.tries = 0;
        }
        t.rate.add(clock.now(), t.done());
    }

    private void next(Transfer t) {
        if (t.source != null) t.source.close();
        t.source = null;
        t.sink = null;
        t.sinkDone = false;
        t.early.clear();
        t.finished += t.files.get(t.file).size;
        t.file++;
        t.sent = t.moved = 0;
        t.tries = 0;
        if (t.file == t.files.size()) complete(t);
    }
}
