package app.journal.personal;

import android.annotation.SuppressLint;
import android.graphics.Bitmap;
import android.net.Uri;
import android.os.Handler;
import android.os.Looper;
import android.util.Base64;
import android.view.View;
import android.view.ViewGroup;
import android.webkit.JsPromptResult;
import android.webkit.JsResult;
import android.webkit.RenderProcessGoneDetail;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import androidx.webkit.Profile;
import androidx.webkit.ProfileStore;
import androidx.webkit.WebViewCompat;
import androidx.webkit.WebViewFeature;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.IOException;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.util.UUID;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/** 메모에 적은 주소의 페이지를 읽고 통째로 저장한다 */
@CapacitorPlugin(name = "WebPages")
public class WebPagesPlugin extends Plugin {
    private static final int REDIRECTS = 10;
    private static final int LOAD_MS = 30_000;
    private static final long PAGE_MAX = 40_000_000;
    private static final String PROFILE = "pages";

    private final ExecutorService pool = Executors.newFixedThreadPool(2);
    private final Handler ui = new Handler(Looper.getMainLooper());
    private Snap snap;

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
        if (agent == null) agent = WebSettings.getDefaultUserAgent(getContext()).replace("; wv)", ")");
        return agent;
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

    private File dir() {
        return new File(getContext().getCacheDir(), "pages");
    }

    @PluginMethod
    public void snap(PluginCall call) {
        String url = call.getString("url", "");
        if (!isWeb(url) || isOwn(Uri.parse(url))) {
            call.reject("열 수 없는 주소입니다");
            return;
        }
        ui.post(() -> {
            if (snap != null) {
                call.reject("다른 페이지를 저장하고 있습니다");
                return;
            }
            // 전에 저장하다 만 것을 치운다
            File[] old = dir().listFiles();
            if (old != null) for (File f : old) f.delete();
            try {
                snap = new Snap(call);
                snap.start(url);
            } catch (RuntimeException e) {
                if (snap != null) snap.finish(null, "페이지를 열지 못했습니다");
                else call.reject("페이지를 열지 못했습니다");
            }
        });
    }

    @PluginMethod
    public void drop(PluginCall call) {
        File f = new File(call.getString("path", ""));
        if (dir().equals(f.getParentFile())) f.delete();
        call.resolve();
    }

    @Override
    protected void handleOnDestroy() {
        if (snap != null) snap.finish(null, "앱이 닫혔습니다");
        pool.shutdown();
    }

    /** 앱 화면 뒤에 숨긴 브라우저에서 페이지를 열어 저장한다 */
    private final class Snap {
        private final PluginCall call;
        private final WebView web;
        private boolean saving;
        private boolean done;
        private boolean loaded;

        @SuppressLint("SetJavaScriptEnabled")
        Snap(PluginCall call) {
            this.call = call;
            web = new WebView(getActivity());
            // 이 앱의 메모와 저장 공간을 나누어 쓰지 않게 한다
            if (WebViewFeature.isFeatureSupported(WebViewFeature.MULTI_PROFILE)) {
                ProfileStore.getInstance().getOrCreateProfile(PROFILE);
                WebViewCompat.setProfile(web, PROFILE);
            }
            WebSettings s = web.getSettings();
            s.setJavaScriptEnabled(true);
            s.setDomStorageEnabled(true);
            s.setAllowFileAccess(false);
            s.setAllowContentAccess(false);
            s.setGeolocationEnabled(false);
            s.setJavaScriptCanOpenWindowsAutomatically(false);
            s.setMediaPlaybackRequiresUserGesture(true);
            s.setMixedContentMode(WebSettings.MIXED_CONTENT_COMPATIBILITY_MODE);
            s.setUseWideViewPort(true);
            s.setLoadWithOverviewMode(true);
            s.setUserAgentString(agent());
            web.setFocusable(false);
            web.setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_NO_HIDE_DESCENDANTS);
            web.setWebViewClient(new Client());
            web.setWebChromeClient(new Quiet());
        }

        void start(String url) {
            WebView main = getBridge().getWebView();
            ((ViewGroup) main.getParent()).addView(web, 0, new ViewGroup.LayoutParams(main.getWidth(), main.getHeight()));
            ui.postDelayed(late, LOAD_MS);
            web.loadUrl(url);
        }

        /** 다 열리지 않아도 여기까지 받은 것을 저장한다 */
        private final Runnable late = () -> {
            if (loaded) scroll();
            else finish(null, "시간 안에 열리지 않았습니다");
        };

        /** 화면에 보일 때 받으려고 미뤄 둔 그림까지 받도록 모두 부르고, 끝까지 한 번 내려 본다 */
        private void scroll() {
            if (saving || done) return;
            saving = true;
            web.evaluateJavascript(
                "(function(){document.querySelectorAll('img,iframe,source').forEach(function(e){var d=e.dataset,l=d.src||d.lazySrc||d.original;" +
                "if(e.localName!=='source'&&l&&(!e.getAttribute('src')||e.src.indexOf('data:')===0))e.src=l;" +
                "if(d.srcset&&!e.srcset)e.srcset=d.srcset;if(e.loading==='lazy')e.loading='eager'});" +
                "var y=0,t=Date.now();(function go(){y+=innerHeight;scrollTo(0,y);" +
                "if(y<Math.min(document.documentElement.scrollHeight,40000)&&Date.now()-t<5000)setTimeout(go,90);else scrollTo(0,0)})()})()", null);
            ui.postDelayed(this::save, 6500);
        }

        private void save() {
            if (done) return;
            File dir = dir();
            dir.mkdirs();
            File out = new File(dir, UUID.randomUUID() + ".mhtml");
            ui.postDelayed(stuck, 20_000);
            web.saveWebArchive(out.getPath(), false, path -> {
                if (path == null || out.length() == 0) finish(null, "이 페이지는 저장할 수 없습니다");
                else if (out.length() > PAGE_MAX) {
                    out.delete();
                    finish(null, "페이지가 너무 커서 저장하지 못했습니다");
                } else finish(out, null);
            });
        }

        private final Runnable stuck = () -> finish(null, "페이지를 저장하지 못했습니다");

        void finish(File out, String error) {
            if (done) return;
            done = true;
            snap = null;
            ui.removeCallbacks(late);
            ui.removeCallbacks(stuck);
            web.stopLoading();
            if (web.getParent() != null) ((ViewGroup) web.getParent()).removeView(web);
            web.destroy();
            if (WebViewFeature.isFeatureSupported(WebViewFeature.MULTI_PROFILE)) {
                // 따로 만든 공간만 비운다. 앱의 메모는 다른 공간에 있다.
                Profile p = ProfileStore.getInstance().getProfile(PROFILE);
                if (p != null) {
                    p.getCookieManager().removeAllCookies(null);
                    p.getWebStorage().deleteAllData();
                }
            }
            if (out != null) call.resolve(new JSObject().put("path", out.getPath()));
            else call.reject(error);
        }

        private final class Client extends WebViewClient {
            private String failed;

            @Override
            public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest r) {
                // 앱 설치 화면이나 다른 앱으로 넘어가지 않게 한다
                return !isWeb(r.getUrl().toString()) || isOwn(r.getUrl());
            }

            @Override
            public WebResourceResponse shouldInterceptRequest(WebView v, WebResourceRequest r) {
                if (!isOwn(r.getUrl())) return null;
                return new WebResourceResponse("text/plain", "utf-8", 403, "Forbidden", null, new ByteArrayInputStream(new byte[0]));
            }

            @Override
            public void onPageStarted(WebView v, String url, Bitmap icon) {
                failed = null;
                loaded = false;
            }

            @Override
            public void onPageCommitVisible(WebView v, String url) {
                loaded = true;
            }

            @Override
            public void onReceivedError(WebView v, WebResourceRequest r, WebResourceError e) {
                if (r.isForMainFrame()) failed = "사이트에 연결하지 못했습니다";
            }

            @Override
            public void onPageFinished(WebView v, String url) {
                // 곧바로 다른 주소로 넘어가는 페이지가 있어 잠시 기다린다
                ui.postDelayed(() -> {
                    if (done || saving) return;
                    if (failed != null) finish(null, failed);
                    else if (loaded && v.getProgress() == 100) scroll();
                }, 1500);
            }

            @Override
            public boolean onRenderProcessGone(WebView v, RenderProcessGoneDetail d) {
                finish(null, "페이지를 여는 중에 멈췄습니다");
                return true;
            }
        }

        /** 페이지가 띄우는 창은 모두 닫는다 */
        private final class Quiet extends WebChromeClient {
            @Override
            public boolean onJsAlert(WebView v, String url, String m, JsResult r) {
                r.cancel();
                return true;
            }

            @Override
            public boolean onJsConfirm(WebView v, String url, String m, JsResult r) {
                r.cancel();
                return true;
            }

            @Override
            public boolean onJsPrompt(WebView v, String url, String m, String d, JsPromptResult r) {
                r.cancel();
                return true;
            }

            @Override
            public boolean onJsBeforeUnload(WebView v, String url, String m, JsResult r) {
                r.confirm();
                return true;
            }
        }
    }
}
