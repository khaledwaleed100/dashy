package dev.laptopdashboard.app.files;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Base64;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/** The laptop, the phone's files, the clock and the timers, all in memory. Nothing happens until run() is called. */
final class FakeLaptop implements TransferEngine.Net, TransferEngine.Io, TransferEngine.Clock, TransferEngine.Timer, TransferEngine.Out {

    static final class Msg {
        final Conn conn;
        final String text;
        Msg(Conn conn, String text) { this.conn = conn; this.text = text; }
    }

    final class Conn implements TransferEngine.Link {
        final TransferEngine.Events events;
        boolean open = true;
        Conn(TransferEngine.Events events) { this.events = events; }
        @Override public boolean send(String text) {
            if (open) toLaptop.add(new Msg(this, text));
            return open;
        }
        @Override public void close() { open = false; }
    }

    static final class Later {
        final long at;
        final Runnable run;
        Later(long at, Runnable run) { this.at = at; this.run = run; }
    }

    final List<Msg> toLaptop = new ArrayList<>(), toPhone = new ArrayList<>();
    final List<Later> later = new ArrayList<>();
    final List<String> log = new ArrayList<>(); // commands handled
    Conn conn;
    int opened, maxWaiting, idles;
    long now = 1000, free = 1L << 40;
    String features = "xfer";

    // what the laptop holds
    String state = "asking", answerState = "running"; // answerState: what it says once an upload offer is looked at
    final List<String> names = new ArrayList<>();
    final List<byte[]> contents = new ArrayList<>();
    final List<ByteArrayOutputStream> received = new ArrayList<>();
    final Map<Integer, String> saved = new HashMap<>();
    final Map<Integer, Boolean> got = new HashMap<>();
    String offerError;
    // faults
    String loseBefore, loseAfter; // drop the connection before / after handling the first command of this name
    String errorOn, silentOn, twiceOn;
    int errorTimes, silentTimes;
    Object odd; // used as "received" or "data" once
    boolean reorder;

    // the phone's storage
    final Map<String, byte[]> sources = new HashMap<>();
    final Map<String, byte[]> sinks = new HashMap<>();
    int sinksOpened, sinksAborted, sourcesClosed;

    @Override public TransferEngine.Link open(TransferEngine.Events events) {
        opened++;
        conn = new Conn(events);
        send(conn, "{\"type\":\"ready\",\"features\":[\"" + features + "\"]}");
        return conn;
    }

    void send(Conn c, String text) { toPhone.add(new Msg(c, text)); }

    void push(String state) { this.state = state; send(conn, "{\"type\":\"xfer\",\"offerId\":\"" + TransferEngineTest.ID + "\",\"state\":\"" + state + "\"}"); }

    void drop() {
        Conn c = conn;
        if (c == null || !c.open) return;
        c.open = false;
        toLaptop.clear();
        toPhone.clear();
        c.events.closed(1006, "");
    }

    /** One message either way, or the next timer. false when nothing is left within limit ms. */
    boolean step(long until) {
        if (!toLaptop.isEmpty()) {
            int waiting = 0;
            for (Msg m : toLaptop) if (m.text.contains("xfer.chunk") || m.text.contains("xfer.read")) waiting++;
            maxWaiting = Math.max(maxWaiting, waiting);
            Msg m = toLaptop.remove(0);
            if (m.conn.open) handle(m.conn, m.text);
            return true;
        }
        if (!toPhone.isEmpty()) {
            Msg m = toPhone.remove(reorder && toPhone.size() > 1 ? 1 : 0);
            if (m.conn.open) m.conn.events.message(m.text);
            return true;
        }
        Later next = null;
        for (Later l : later) if (next == null || l.at < next.at) next = l;
        if (next == null || next.at > until) return false;
        later.remove(next);
        now = Math.max(now, next.at);
        next.run.run();
        return true;
    }

    void run() { run(30 * 60_000); }

    void run(long ms) {
        long until = now + ms;
        for (int i = 0; i < 100_000; i++) if (!step(until)) return;
        throw new AssertionError("never settles: " + log.subList(log.size() - 10, log.size()));
    }

    private void handle(Conn c, String text) {
        try {
            JSONObject m = new JSONObject(text);
            String cmd = m.getString("cmd");
            if (cmd.equals(loseBefore)) { loseBefore = null; drop(); return; }
            log.add(cmd);
            JSONObject a = m.getJSONObject("args");
            if (cmd.equals(errorOn) && errorTimes-- > 0) { reply(c, m, false, "That file got out of order. Try again."); return; }
            if (cmd.equals(silentOn) && silentTimes-- > 0) return;
            Object data = act(cmd, a);
            if (cmd.equals(loseAfter)) { loseAfter = null; drop(); return; }
            if (data instanceof String) reply(c, m, false, data);
            else reply(c, m, true, data);
            if (cmd.equals(twiceOn)) reply(c, m, true, data);
        } catch (JSONException e) {
            throw new AssertionError(e);
        }
    }

    private void reply(Conn c, JSONObject m, boolean ok, Object value) throws JSONException {
        send(c, new JSONObject().put("type", "result").put("id", m.getInt("id")).put("ok", ok).put(ok ? "data" : "error", value).toString());
    }

    /** A String is an error. */
    private Object act(String cmd, JSONObject a) throws JSONException {
        int f = a.optInt("file");
        switch (cmd) {
            case "xfer.offer": {
                if (offerError != null) return offerError;
                if (received.isEmpty()) {
                    JSONArray files = a.getJSONArray("files");
                    for (int i = 0; i < files.length(); i++) {
                        names.add(files.getJSONObject(i).getString("name"));
                        received.add(new ByteArrayOutputStream());
                    }
                }
                String was = state;
                if (state.equals("asking") && !answerState.equals("asking")) push(answerState);
                return new JSONObject().put("state", was);
            }
            case "xfer.state": {
                JSONArray files = new JSONArray();
                for (int i = 0; i < received.size(); i++) {
                    JSONObject o = new JSONObject().put("received", received.get(i).size());
                    if (saved.containsKey(i)) o.put("name", saved.get(i));
                    files.put(o);
                }
                return new JSONObject().put("state", state).put("files", files);
            }
            case "xfer.chunk": {
                if (a.getLong("offset") != received.get(f).size()) return "That file got out of order. Try again.";
                byte[] b = Base64.getDecoder().decode(a.getString("data"));
                received.get(f).write(b, 0, b.length);
                Object r = odd != null ? odd : (Object) received.get(f).size();
                odd = null;
                return new JSONObject().put("received", r);
            }
            case "xfer.end":
                saved.put(f, names.get(f));
                if (saved.size() == names.size()) state = "done";
                return new JSONObject().put("name", names.get(f));
            case "xfer.answer": {
                JSONArray files = new JSONArray();
                for (int i = 0; i < names.size(); i++) files.put(new JSONObject().put("name", names.get(i)).put("size", contents.get(i).length));
                state = "running";
                return new JSONObject().put("files", files);
            }
            case "xfer.read": {
                byte[] all = contents.get(f);
                int off = (int) a.getLong("offset"), n = Math.min((int) a.getLong("length"), all.length - off);
                Object d = odd != null ? odd : (Object) Base64.getEncoder().encodeToString(Arrays.copyOfRange(all, off, off + n));
                odd = null;
                return new JSONObject().put("data", d).put("size", all.length).put("eof", off + n == all.length);
            }
            case "xfer.got":
                got.put(f, true);
                if (got.size() == names.size()) state = "done";
                return new JSONObject();
            case "xfer.cancel":
                state = "cancelled";
                return new JSONObject();
            default:
                return "That isn't allowed here.";
        }
    }

    @Override public TransferEngine.Source source(String ref) throws IOException {
        final byte[] b = sources.get(ref);
        if (b == null) throw new IOException("gone");
        return new TransferEngine.Source() {
            @Override public int read(long offset, byte[] into) {
                if (offset >= b.length) return 0;
                int n = (int) Math.min(into.length, b.length - offset);
                System.arraycopy(b, (int) offset, into, 0, n);
                return n;
            }
            @Override public void close() { sourcesClosed++; }
        };
    }

    @Override public TransferEngine.Sink sink(final String name, long size) {
        sinksOpened++;
        final ByteArrayOutputStream out = new ByteArrayOutputStream();
        return new TransferEngine.Sink() {
            @Override public void write(byte[] b) { out.write(b, 0, b.length); }
            @Override public String finish() {
                sinks.put(name, out.toByteArray());
                return name;
            }
            @Override public void abort() { sinksAborted++; }
        };
    }

    @Override public String encode(byte[] b) { return Base64.getEncoder().encodeToString(b); }
    @Override public byte[] decode(String s) { return Base64.getDecoder().decode(s); }
    @Override public long free() { return free; }
    @Override public long now() { return now; }

    @Override public Runnable after(long ms, Runnable run) {
        final Later l = new Later(now + ms, run);
        later.add(l);
        return () -> later.remove(l);
    }

    @Override public void changed() {}
    @Override public void idle() { idles++; }
}
