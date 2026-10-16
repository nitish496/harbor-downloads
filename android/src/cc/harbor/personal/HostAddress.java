package cc.harbor.personal;
import java.net.URI;
import java.net.URISyntaxException;
/** The wrapper connects only to a local-network IPv4 host, without embedded credentials. */
public final class HostAddress {
    private HostAddress() {}
    public static String normalize(String input) throws IllegalArgumentException {
        String value = input.trim();
        if (!value.contains("://")) value = "http://" + value;
        try {
            URI uri = new URI(value);
            String scheme = uri.getScheme();
            if (!("http".equals(scheme) || "https".equals(scheme)) || uri.getUserInfo() != null
                    || uri.getQuery() != null || uri.getFragment() != null) throw new IllegalArgumentException();
            String host = uri.getHost();
            if (host == null || !host.matches("[0-9]+\\.[0-9]+\\.[0-9]+\\.[0-9]+")) throw new IllegalArgumentException();
            String[] parts = host.split("\\.");
            int[] octets = new int[4];
            for (int i=0; i<4; i++) {
                octets[i] = Integer.parseInt(parts[i]);
                if (octets[i]>255 || parts[i].length()>3 || (parts[i].length()>1 && parts[i].startsWith("0"))) throw new IllegalArgumentException();
            }
            boolean local = octets[0]==10 || (octets[0]==192 && octets[1]==168) || (octets[0]==172 && octets[1]>=16 && octets[1]<=31);
            if (!local || uri.getPort()>65535 || uri.getPort()==0 || uri.getPort() < -1) throw new IllegalArgumentException();
            if (uri.getPath()!=null && !uri.getPath().isEmpty() && !"/".equals(uri.getPath())) throw new IllegalArgumentException();
            return scheme+"://"+host+":"+(uri.getPort()==-1?4310:uri.getPort());
        } catch (URISyntaxException | NumberFormatException e) { throw new IllegalArgumentException(); }
    }
    public static boolean sameOrigin(String base, String candidate) {
        try {
            URI a=new URI(base), b=new URI(candidate);
            return a.getScheme().equals(b.getScheme()) && a.getHost().equals(b.getHost()) && a.getPort()==b.getPort() && b.getUserInfo()==null;
        } catch (Exception e) { return false; }
    }
}
