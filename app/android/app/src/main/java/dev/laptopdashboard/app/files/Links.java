package dev.laptopdashboard.app.files;

import java.net.URI;
import java.net.URISyntaxException;
import java.util.Locale;

/** The only links that are sent or opened: http and https, with a host and no user name. */
public final class Links {

    private Links() {}

    /** The link as it is to be used, or null if it isn't allowed. */
    public static String parse(String link) {
        if (link == null || link.length() > 2000) return null;
        try {
            URI u = new URI(link.trim());
            String scheme = u.getScheme() == null ? "" : u.getScheme().toLowerCase(Locale.ROOT);
            if (!(scheme.equals("http") || scheme.equals("https")) || u.getHost() == null || u.getRawUserInfo() != null || u.getPort() > 65535) return null;
            String s = u.toASCIIString();
            return scheme + s.substring(scheme.length());
        } catch (URISyntaxException e) {
            return null;
        }
    }
}
