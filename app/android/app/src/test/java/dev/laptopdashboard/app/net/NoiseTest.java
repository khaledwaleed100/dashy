package dev.laptopdashboard.app.net;

import static org.junit.Assert.*;

import java.nio.charset.StandardCharsets;
import java.security.GeneralSecurityException;
import org.junit.Test;

/** The published test vector for Noise_NNpsk0_25519_AESGCM_SHA256 (cacophony), as in agent/test/noise-vector.json. */
public class NoiseTest {

    private static byte[] hex(String s) {
        byte[] out = new byte[s.length() / 2];
        for (int i = 0; i < out.length; i++) out[i] = (byte) Integer.parseInt(s.substring(2 * i, 2 * i + 2), 16);
        return out;
    }

    private static String out(byte[] b) {
        StringBuilder s = new StringBuilder();
        for (byte x : b) s.append(String.format("%02x", x & 255));
        return s.toString();
    }

    private static final String PSK = "54686973206973206d7920417573747269616e20706572737065637469766521";
    private static final String PROLOGUE = "4a6f686e2047616c74";
    private static final String EPHEMERAL = "893e28b9dc6ca8d611ab664754b8ceb7bac5117349a4439a6b0569da977c464a";
    private static final String HASH = "9f3b1f9afd7767767b5b9d1069844a6154fdbdcc36dfb3e31c0fffc5c973d530";
    private static final String[][] MESSAGES = { // what was said, and what goes over the wire
        { "4c756477696720766f6e204d69736573", "ca35def5ae56cec33dc2036731ab14896bc4c75dbb07a61f879f8e3afa4c79447c37a89fc17813788d30df2d59501d6066f5f8aecc3406bbd9829f2d24a531b1" },
        { "4d757272617920526f746862617264", "95ebc60d2b1fa672c1f46a8aa265ef51bfe38e7ccb39ec5be34069f1448088432f29d79368ef9de4e1ae7a362fb05bf0ad668e026bf5714554497b3a720461" },
        { "462e20412e20486179656b", "7c01e898a6201f36aecee532e29cd0b7f8ffa29d3366ad0dce39a6" },
        { "4361726c204d656e676572", "a9ff535aace3db6a1da1a7fb00fe2de2622bb373abad9fb42c00e0" },
        { "4a65616e2d426170746973746520536179", "6cfc49a3e65472edc2d0152abe5ce950170a8a47c959f30bd48b5f0aacf29adbfd" },
        { "457567656e2042f6686d20766f6e2042617765726b", "9bc86e6d974ed21ba04604a94aa68de21677eb409ead070c0cd569b069ee19ba142aa4c1a9" },
    };

    private static Noise.Handshake start() throws GeneralSecurityException {
        return new Noise.Handshake(hex(PSK), hex(PROLOGUE), hex(EPHEMERAL), hex(MESSAGES[0][0]));
    }

    @Test
    public void matchesThePublishedVector() throws Exception {
        Noise.Handshake h = start();
        assertEquals(MESSAGES[0][1], out(h.message));
        Noise.Session s = h.finish(hex(MESSAGES[1][1]));
        assertEquals(HASH, out(s.hash));
        for (int i = 2; i < MESSAGES.length; i++) {
            if (i % 2 == 0) assertEquals(MESSAGES[i][1], out(s.seal(hex(MESSAGES[i][0]))));
            else assertEquals(MESSAGES[i][0], out(s.open(hex(MESSAGES[i][1]))));
        }
    }

    @Test
    public void refusesAChangedReply() throws Exception {
        byte[] reply = hex(MESSAGES[1][1]);
        reply[reply.length - 1] ^= 1;
        assertThrows(GeneralSecurityException.class, () -> start().finish(reply));
        assertThrows(GeneralSecurityException.class, () -> start().finish(new byte[10]));
    }

    @Test
    public void onlyAWholeCredentialIsAccepted() {
        StringBuilder key = new StringBuilder();
        for (int i = 0; i < 64; i++) key.append('a');
        assertTrue(SecureSocket.isCredential("0123456789ab:" + key));
        for (String bad : new String[] { null, "", "s3cret", "null:null", "0123456789ab:short", "xyz:" + key }) assertFalse(SecureSocket.isCredential(bad));
    }
}
