package dev.laptopdashboard.app.files;

import java.net.URI;
import java.net.URISyntaxException;
import java.util.Locale;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/** The only links that are sent or opened: http and https, with a host and no user name. */
public final class Links {

    private Links() {}

    // java.net.URI is stricter than the laptop: these may stand unencoded after the host, so they are encoded first.
    private static final Pattern LOOSE = Pattern.compile("[|{}^`\\\\\\[\\]]|%(?![0-9A-Fa-f]{2})|(?<=#.{0,2000})#");
    private static final Pattern START = Pattern.compile("(?i)https?://[^/?#]*");
    // A host java.net.URI doesn't know (one with an underscore) but the laptop does.
    private static final Pattern NAME = Pattern.compile("[\\p{L}\\p{N}._-]+(:[0-9]{1,5})?");

    private static String escape(String link) {
        Matcher start = START.matcher(link);
        if (!start.lookingAt()) return link;
        Matcher m = LOOSE.matcher(link.substring(start.end()));
        StringBuffer out = new StringBuffer(start.group());
        while (m.find()) m.appendReplacement(out, String.format(Locale.ROOT, "%%%02X", (int) m.group().charAt(0)));
        return m.appendTail(out).toString();
    }

    private static boolean host(URI u) {
        if (u.getHost() != null) return u.getRawUserInfo() == null;
        String a = u.getRawAuthority();
        if (a == null || !NAME.matcher(a).matches()) return false;
        int colon = a.indexOf(':');
        return colon < 0 || Integer.parseInt(a.substring(colon + 1)) <= 65535;
    }

    /** The link as it is to be used, or null if it isn't allowed. */
    public static String parse(String link) {
        if (link == null || link.length() > 2000) return null;
        try {
            URI u = new URI(escape(link.trim()));
            String scheme = u.getScheme() == null ? "" : u.getScheme().toLowerCase(Locale.ROOT);
            if (!(scheme.equals("http") || scheme.equals("https")) || !host(u) || u.getPort() > 65535) return null;
            String s = u.toASCIIString();
            return scheme + s.substring(scheme.length());
        } catch (URISyntaxException e) {
            return null;
        }
    }
}
