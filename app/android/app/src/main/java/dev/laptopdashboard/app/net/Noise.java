package dev.laptopdashboard.app.net;

import com.google.crypto.tink.subtle.X25519;
import java.nio.ByteBuffer;
import java.security.GeneralSecurityException;
import java.security.MessageDigest;
import java.util.Arrays;
import javax.crypto.Cipher;
import javax.crypto.Mac;
import javax.crypto.spec.GCMParameterSpec;
import javax.crypto.spec.SecretKeySpec;

/**
 * The encryption to the laptop: Noise_NNpsk0_25519_AESGCM_SHA256, the phone's side. The laptop's is agent/src/noise.ts and
 * the app's is noise.ts; all three are checked against the same published test vector.
 */
final class Noise {

    private static final byte[] NAME = "Noise_NNpsk0_25519_AESGCM_SHA256".getBytes(java.nio.charset.StandardCharsets.US_ASCII); // 32 bytes
    private static final byte[] NONE = new byte[0];

    private Noise() {}

    /** One direction: a key and the count of what it has sealed. A record opens only in its turn. */
    private static final class Direction {

        private final SecretKeySpec key;
        private long n;

        Direction(byte[] key) {
            this.key = new SecretKeySpec(key, "AES");
        }

        private byte[] run(int mode, byte[] data, int from, int length, byte[] ad) throws GeneralSecurityException {
            Cipher c = Cipher.getInstance("AES/GCM/NoPadding");
            c.init(mode, key, new GCMParameterSpec(128, ByteBuffer.allocate(12).putInt(0).putLong(n).array()));
            c.updateAAD(ad);
            byte[] out = c.doFinal(data, from, length); // throws if it was changed
            n++;
            return out;
        }

        byte[] seal(byte[] plain, byte[] ad) throws GeneralSecurityException {
            return run(Cipher.ENCRYPT_MODE, plain, 0, plain.length, ad);
        }

        byte[] open(byte[] data, byte[] ad) throws GeneralSecurityException {
            return run(Cipher.DECRYPT_MODE, data, 0, data.length, ad);
        }
    }

    static final class Session {

        private final Direction out, in;
        final byte[] hash;

        private Session(byte[] send, byte[] receive, byte[] hash) {
            this.out = new Direction(send);
            this.in = new Direction(receive);
            this.hash = hash;
        }

        byte[] seal(byte[] plain) throws GeneralSecurityException {
            return out.seal(plain, NONE);
        }

        byte[] open(byte[] data) throws GeneralSecurityException {
            return in.open(data, NONE);
        }
    }

    /** The phone speaks first: send message(), then give finish() what comes back. */
    static final class Handshake {

        private byte[] ck = NAME, h;
        private Direction c;
        private final byte[] secret;
        final byte[] message;

        /** ephemeral: null, except in tests. */
        Handshake(byte[] psk, byte[] prologue, byte[] ephemeral, byte[] payload) throws GeneralSecurityException {
            if (psk.length != 32) throw new GeneralSecurityException("key");
            h = sha(NAME, prologue);
            byte[][] k = hkdf(ck, psk); // "psk"
            ck = k[0];
            mixHash(k[1]);
            c = new Direction(k[2]);
            secret = ephemeral != null ? ephemeral : X25519.generatePrivateKey();
            byte[] mine = X25519.publicFromPrivate(secret);
            mixHash(mine); // "e": with a pre-shared key the public key goes into the keys too
            mixKey(mine);
            byte[] sealed = c.seal(payload, h);
            mixHash(sealed);
            message = join(mine, sealed);
        }

        Session finish(byte[] reply) throws GeneralSecurityException {
            if (reply.length < 48) throw new GeneralSecurityException("short");
            byte[] their = Arrays.copyOf(reply, 32), rest = Arrays.copyOfRange(reply, 32, reply.length);
            mixHash(their);
            mixKey(their);
            mixKey(X25519.computeSharedSecret(secret, their)); // "ee"
            c.open(rest, h);
            mixHash(rest);
            byte[][] k = hkdf(ck, NONE);
            return new Session(k[0], k[1], h);
        }

        private void mixHash(byte[] data) throws GeneralSecurityException {
            h = sha(h, data);
        }

        private void mixKey(byte[] input) throws GeneralSecurityException {
            byte[][] k = hkdf(ck, input);
            ck = k[0];
            c = new Direction(k[1]);
        }
    }

    static byte[] join(byte[]... parts) {
        int length = 0;
        for (byte[] p : parts) length += p.length;
        byte[] out = new byte[length];
        int at = 0;
        for (byte[] p : parts) {
            System.arraycopy(p, 0, out, at, p.length);
            at += p.length;
        }
        return out;
    }

    private static byte[] sha(byte[] a, byte[] b) throws GeneralSecurityException {
        MessageDigest d = MessageDigest.getInstance("SHA-256");
        d.update(a);
        return d.digest(b);
    }

    private static byte[] hmac(byte[] key, byte[] data) throws GeneralSecurityException {
        Mac m = Mac.getInstance("HmacSHA256");
        m.init(new SecretKeySpec(key, "HmacSHA256"));
        return m.doFinal(data);
    }

    private static byte[][] hkdf(byte[] ck, byte[] input) throws GeneralSecurityException {
        byte[] temp = hmac(ck, input), a = hmac(temp, new byte[] { 1 }), b = hmac(temp, join(a, new byte[] { 2 }));
        return new byte[][] { a, b, hmac(temp, join(b, new byte[] { 3 })) };
    }
}
