package app.journal.personal;

import android.annotation.SuppressLint;
import android.content.Context;
import android.graphics.Bitmap;
import android.net.Uri;
import android.os.Handler;
import android.os.Looper;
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
import androidx.annotation.Nullable;
import androidx.webkit.Profile;
import androidx.webkit.ProfileStore;
import androidx.webkit.WebViewCompat;
import androidx.webkit.WebViewFeature;
import java.io.ByteArrayInputStream;
import java.io.File;
import java.util.UUID;

/** 숨긴 브라우저에서 페이지를 열어 저장한다. 한 번에 하나만 한다. */
final class PageSnap {
    interface Done {
        /** 저장한 파일. 하지 못했으면 null과 까닭 */
        void done(@Nullable File out, @Nullable String error);
    }

    private static final int LOAD_MS = 30_000;
    private static final long PAGE_MAX = 40_000_000;
    private static final String PROFILE = "pages";
    private static final int WIDE = 1080;
    private static final int TALL = 1920;
    private static PageSnap now;

    private final Handler ui = new Handler(Looper.getMainLooper());
    private final File dir;
    private final Done back;
    private final WebView web;
    private boolean saving;
    private boolean done;
    private boolean loaded;
    /** 뒤에 숨을 앱 화면이 없다 */
    private boolean alone;

    @SuppressLint("SetJavaScriptEnabled")
    private PageSnap(Context c, String agent, Done back) {
        this.back = back;
        dir = dir(c);
        web = new WebView(c);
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
        s.setUserAgentString(agent);
        web.setFocusable(false);
        web.setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_NO_HIDE_DESCENDANTS);
        web.setWebViewClient(new Client());
        web.setWebChromeClient(new Quiet());
    }

    static File dir(Context c) {
        return new File(c.getCacheDir(), "pages");
    }

    /**
     * 화면을 맡은 스레드에서 부른다.
     * @param behind 이 화면 뒤에 숨긴다. 앱 화면이 없으면(상주 기기) null
     */
    static void start(Context c, String url, String agent, @Nullable View behind, Done back) {
        if (!WebPagesPlugin.isWeb(url) || WebPagesPlugin.isOwn(Uri.parse(url))) {
            back.done(null, "열 수 없는 주소입니다");
            return;
        }
        if (now != null) {
            back.done(null, "다른 페이지를 저장하고 있습니다");
            return;
        }
        // 전에 저장하다 만 것을 치운다
        File[] old = dir(c).listFiles();
        if (old != null) for (File f : old) f.delete();
        try {
            now = new PageSnap(c, agent, back);
            now.open(url, behind);
        } catch (RuntimeException e) {
            if (now != null) now.finish(null, "페이지를 열지 못했습니다");
            else back.done(null, "페이지를 열지 못했습니다");
        }
    }

    /** 앱 화면이 닫히면 그 뒤에 숨겼던 것도 그만둔다 */
    static void stop(Context c) {
        if (now != null && now.web.getContext() == c) now.finish(null, "앱이 닫혔습니다");
    }

    static void drop(Context c, String path) {
        File f = new File(path);
        if (dir(c).equals(f.getParentFile())) f.delete();
    }

    private void open(String url, @Nullable View behind) {
        if (behind != null) ((ViewGroup) behind.getParent()).addView(web, 0, new ViewGroup.LayoutParams(behind.getWidth(), behind.getHeight()));
        else {
            alone = true;
            // 창이 없으므로 크기를 직접 정한다
            web.measure(View.MeasureSpec.makeMeasureSpec(WIDE, View.MeasureSpec.EXACTLY), View.MeasureSpec.makeMeasureSpec(TALL, View.MeasureSpec.EXACTLY));
            web.layout(0, 0, WIDE, TALL);
        }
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
        ui.postDelayed(stuck, 26_500);
    }

    /** 브라우저로 열어도 막는 사이트가 있다. 막는다는 화면을 페이지로 알고 저장하지 않게 지금 화면이 받은 답의 번호를 본다. */
    private void save() {
        if (done) return;
        web.evaluateJavascript("(performance.getEntriesByType('navigation')[0]||{}).responseStatus||0", v -> {
            if (v != null && v.matches("[45]\\d\\d")) finish(null, "HTTP " + v);
            else archive();
        });
    }

    private void archive() {
        if (done) return;
        dir.mkdirs();
        File out = new File(dir, UUID.randomUUID() + ".mhtml");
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
        now = null;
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
        back.done(out, error);
    }

    private final class Client extends WebViewClient {
        private String failed;

        @Override
        public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest r) {
            // 앱 설치 화면이나 다른 앱으로 넘어가지 않게 한다
            return !WebPagesPlugin.isWeb(r.getUrl().toString()) || WebPagesPlugin.isOwn(r.getUrl());
        }

        @Override
        public WebResourceResponse shouldInterceptRequest(WebView v, WebResourceRequest r) {
            if (!WebPagesPlugin.isOwn(r.getUrl())) return null;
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
            // 화면에 그려졌다는 소식은 창이 있을 때만 온다
            if (alone && failed == null) loaded = true;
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
