package app.journal.personal;

import android.content.Context;
import android.net.Uri;
import android.os.Handler;
import android.os.Looper;
import android.util.Base64;
import android.webkit.WebSettings;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/** 메모에 적은 주소의 페이지를 읽고 통째로 저장한다 */
@CapacitorPlugin(name = "WebPages")
public class WebPagesPlugin extends Plugin {
    private static final int REDIRECTS = 10;

    private final ExecutorService pool = Executors.newFixedThreadPool(2);
    private final Handler ui = new Handler(Looper.getMainLooper());

    static boolean isWeb(String url) {
        String scheme = url == null ? null : Uri.parse(url).getScheme();
        return "http".equalsIgnoreCase(scheme) || "https".equalsIgnoreCase(scheme);
    }

    /** 이 앱의 화면이 쓰는 주소. 저장하려는 페이지가 이 주소로 들어오지 못하게 한다. */
    static boolean isOwn(Uri u) {
        String host = u.getHost();
        return host != null && (host.equalsIgnoreCase("localhost") || host.endsWith(".localhost"));
    }

    static final class Got {
        int status;
        String url;
        String type;
        byte[] body;
    }

    /** 앞부분만 받는다. 쿠키는 보내지도 받지도 않는다. */
    static Got fetch(String url, int max, String agent) throws IOException {
        for (int i = 0; i <= REDIRECTS; i++) {
            if (!isWeb(url)) throw new IOException("열 수 없는 주소입니다");
            HttpURLConnection c = (HttpURLConnection) new URL(url).openConnection();
            try {
                c.setInstanceFollowRedirects(false);
                c.setConnectTimeout(12_000);
                c.setReadTimeout(15_000);
                c.setRequestProperty("User-Agent", agent);
                c.setRequestProperty("Accept", "text/html,application/xhtml+xml,image/*;q=0.9,*/*;q=0.8");
                c.setRequestProperty("Accept-Language", "ko-KR,ko;q=0.9,en;q=0.7");
                int status = c.getResponseCode();
                String next = c.getHeaderField("Location");
                if (status >= 300 && status < 400 && next != null) {
                    url = new URL(new URL(url), next).toString();
                    continue;
                }
                Got g = new Got();
                g.status = status;
                g.url = url;
                g.type = c.getContentType() == null ? "" : c.getContentType();
                ByteArrayOutputStream out = new ByteArrayOutputStream();
                InputStream in = status >= 400 ? c.getErrorStream() : c.getInputStream();
                byte[] b = new byte[16_384];
                for (int n; in != null && out.size() < max && (n = in.read(b, 0, Math.min(b.length, max - out.size()))) > 0; ) out.write(b, 0, n);
                g.body = out.toByteArray();
                return g;
            } finally {
                c.disconnect();
            }
        }
        throw new IOException("주소가 계속 다른 곳으로 넘어갑니다");
    }

    private String agent;

    private String agent() {
        return agent == null ? agent = agent(getContext()) : agent;
    }

    /** 사람이 쓰는 브라우저와 같은 이름 */
    static String agent(Context c) {
        return WebSettings.getDefaultUserAgent(c).replace("; wv)", ")");
    }

    @PluginMethod
    public void get(PluginCall call) {
        pool.execute(() -> {
            try {
                Got g = fetch(call.getString("url", ""), call.getInt("max", 1_000_000), agent());
                call.resolve(new JSObject().put("status", g.status).put("url", g.url).put("type", g.type).put("data", Base64.encodeToString(g.body, Base64.NO_WRAP)));
            } catch (IOException | RuntimeException e) {
                call.reject("사이트에 연결하지 못했습니다");
            }
        });
    }

    @PluginMethod
    public void snap(PluginCall call) {
        ui.post(() -> PageSnap.start(getActivity(), call.getString("url", ""), agent(), getBridge().getWebView(), (out, error) -> {
            if (out != null) call.resolve(new JSObject().put("path", out.getPath()));
            else call.reject(error);
        }));
    }

    @PluginMethod
    public void drop(PluginCall call) {
        PageSnap.drop(getContext(), call.getString("path", ""));
        call.resolve();
    }

    @Override
    protected void handleOnDestroy() {
        PageSnap.stop(getActivity());
        pool.shutdown();
    }
}
