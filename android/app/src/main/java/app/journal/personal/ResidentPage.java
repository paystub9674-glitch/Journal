package app.journal.personal;

import android.annotation.SuppressLint;
import android.content.Context;
import android.net.Uri;
import android.os.Handler;
import android.os.Looper;
import android.util.Base64;
import android.view.View;
import android.webkit.JsPromptResult;
import android.webkit.JsResult;
import android.webkit.RenderProcessGoneDetail;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import androidx.annotation.VisibleForTesting;
import androidx.webkit.JavaScriptReplyProxy;
import androidx.webkit.WebViewCompat;
import androidx.webkit.WebViewFeature;
import androidx.webkit.WebViewRenderProcess;
import java.io.ByteArrayInputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.util.Collections;
import java.util.Set;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/**
 * 화면 없는 페이지. 앱 화면과 같은 주소(https://localhost)로 앱에 든 resident.html을 열므로 앱과 같은 메모를 본다.
 * 앱 화면의 Capacitor는 화면(Activity)이 있어야 하므로, 여기서는 맡은 일에 쓰는 것만 직접 이어 준다.
 */
final class ResidentPage implements Quiet {
    interface Host {
        /** 페이지를 새로 여는 중이다 */
        void loading();
        void ready();
        /** 일하는 중이다 */
        void alive();
        /** 한 차례를 마쳤다. @param said 알림에 보일 말 */
        void done(String said);
        void gone(String why);
        void quit();
    }

    private static final String HOME = "https://localhost";
    private static final String FILES = "/_capacitor_file_";
    /** 페이지가 부를 수 있는 것. src/core/native.ts의 이름과 같다 */
    private static final String[][] CALLS = {
        {"Resident", "ready", "alive", "done", "quit", "folder", "thaws", "open", "write", "check", "keep", "cancel"},
        {"WebPages", "get", "snap", "drop"},
        {"Reminders", "takeFaults", "doneFaults"}
    };

    private final Context c;
    private final Host host;
    private final WebView web;
    private final BackupFolder folder;
    private final Handler ui = new Handler(Looper.getMainLooper());
    /** 파일은 차례대로, 웹페이지는 따로 다룬다 */
    private final ExecutorService disk = Executors.newSingleThreadExecutor();
    private final ExecutorService net = Executors.newFixedThreadPool(2);
    private boolean ready;
    private boolean closed;

    @SuppressLint("SetJavaScriptEnabled")
    ResidentPage(Context c, Host host) {
        if (!WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER) || !WebViewFeature.isFeatureSupported(WebViewFeature.DOCUMENT_START_SCRIPT))
            throw new IllegalStateException("이 기기의 WebView가 너무 낮음");
        this.c = c;
        this.host = host;
        folder = new BackupFolder(c);
        web = new WebView(c);
        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setAllowFileAccess(false);
        s.setAllowContentAccess(false);
        s.setGeolocationEnabled(false);
        s.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        web.setWebViewClient(new Client());
        web.setWebChromeClient(new Quiet());
        Set<String> only = Collections.singleton(HOME);
        WebViewCompat.addWebMessageListener(web, "JournalResident", only, (v, m, from, top, reply) -> {
            if (top && m.getData() != null) call(m.getData(), reply);
        });
        WebViewCompat.addDocumentStartJavaScript(web, script(), only);
        // 창이 없으므로 크기를 직접 정한다. 그림을 줄이는 일에는 화면이 필요 없다
        web.measure(View.MeasureSpec.makeMeasureSpec(1080, View.MeasureSpec.EXACTLY), View.MeasureSpec.makeMeasureSpec(1920, View.MeasureSpec.EXACTLY));
        web.layout(0, 0, 1080, 1920);
        web.loadUrl(HOME + "/resident.html");
    }

    @Override
    public boolean ready() {
        return ready;
    }

    @Override
    public void tick(JSONObject what) {
        if (ready && !closed) web.evaluateJavascript("window.residentTick&&residentTick(" + what + ")", null);
    }

    @Override
    public void probe(Runnable answer) {
        if (!closed) web.evaluateJavascript("1", (v) -> { if (!closed) answer.run(); });
    }

    /**
     * 페이지를 그리는 쪽을 끝낸다. 얼어 있어도 끝난다. 앱 화면도 같은 쪽을 쓰므로 함께 사라지고, 그 일은 MainActivity.revive가 받는다.
     */
    @Override
    public boolean terminate() {
        if (closed || !WebViewFeature.isFeatureSupported(WebViewFeature.GET_WEB_VIEW_RENDERER) || !WebViewFeature.isFeatureSupported(WebViewFeature.WEB_VIEW_RENDERER_TERMINATE)) return false;
        WebViewRenderProcess r = WebViewCompat.getWebViewRenderProcess(web);
        return r != null && r.terminate();
    }

    @Override
    public void close() {
        if (closed) return;
        closed = true;
        PageSnap.stop(c);
        web.stopLoading();
        web.destroy();
        disk.execute(folder::cancel);
        disk.shutdown();
        net.shutdown();
    }

    /** 앱 화면에서 Capacitor가 해 주는 일 가운데 @capacitor/core가 찾는 것만 만들어 둔다 */
    @VisibleForTesting
    static String script() {
        try {
            JSONArray heads = new JSONArray();
            for (String[] p : CALLS) {
                JSONArray ms = new JSONArray();
                for (int i = 1; i < p.length; i++) ms.put(new JSONObject().put("name", p[i]).put("rtype", "promise"));
                heads.put(new JSONObject().put("name", p[0]).put("methods", ms));
            }
            return "(function(){if(window.top!==window)return;var port=window.JournalResident,seq=0,waits={};" +
                "window.CapacitorCustomPlatform={name:'android',plugins:{}};" +
                "port.onmessage=function(e){var m=JSON.parse(e.data),w=waits[m.id];delete waits[m.id];if(!w)return;" +
                "if(m.error===undefined)w[0](m.value);else w[1](Object.assign(new Error(m.error),{code:m.code}))};" +
                "window.Capacitor={PluginHeaders:" + heads + "," +
                "convertFileSrc:function(p){return '" + FILES + "'+p}," +
                "nativePromise:function(p,m,o){return new Promise(function(ok,no){var id=++seq;waits[id]=[ok,no];port.postMessage(JSON.stringify({id:id,to:p+'.'+m,o:o||{}}))})}," +
                "nativeCallback:function(){return Promise.reject(new Error('화면이 없습니다'))}}})()";
        } catch (JSONException e) {
            throw new IllegalStateException(e);
        }
    }

    /* ---------- 페이지가 부르는 것 ---------- */
    private interface Job {
        Object run() throws IOException, JSONException;
    }

    private void call(String text, JavaScriptReplyProxy reply) {
        long id;
        String to;
        JSONObject o;
        try {
            JSONObject m = new JSONObject(text);
            id = m.getLong("id");
            to = m.getString("to");
            o = m.getJSONObject("o");
        } catch (JSONException e) {
            return;
        }
        if (closed) return;
        // 무엇이든 부르면 일하고 있는 것이다
        host.alive();
        switch (to) {
            case "Resident.ready":
                ready = true;
                host.ready();
                answer(reply, id, null);
                break;
            case "Resident.alive":
                answer(reply, id, null);
                break;
            case "Resident.done":
                answer(reply, id, null);
                host.done(o.optString("said"));
                break;
            case "Resident.quit":
                answer(reply, id, null);
                host.quit();
                break;
            case "Resident.folder":
                on(disk, reply, id, "저장할 폴더를 읽지 못했습니다", () -> BackupFolder.state(c));
                break;
            case "Resident.thaws":
                on(disk, reply, id, "", () -> Resident.thaws(c, System.currentTimeMillis()));
                break;
            case "Resident.open":
                on(disk, reply, id, "저장할 폴더에 파일을 만들지 못했습니다", () -> { folder.open(o.getString("name")); return null; });
                break;
            case "Resident.write":
                on(disk, reply, id, "저장할 폴더에 쓰지 못했습니다", () -> { folder.write(Base64.decode(o.getString("data"), Base64.DEFAULT)); return null; });
                break;
            case "Resident.check":
                on(disk, reply, id, "저장한 백업을 다시 읽지 못했습니다", folder::check);
                break;
            case "Resident.keep":
                on(disk, reply, id, "새 백업의 이름을 붙이거나 오래된 백업을 지우지 못했습니다", () -> { folder.keep(o.getString("name"), o.getInt("keep")); return null; });
                break;
            case "Resident.cancel":
                on(disk, reply, id, "", () -> { folder.cancel(); return null; });
                break;
            case "WebPages.get":
                on(net, reply, id, "사이트에 연결하지 못했습니다", () -> {
                    WebPagesPlugin.Got g = WebPagesPlugin.fetch(o.getString("url"), o.optInt("max", 1_000_000), WebPagesPlugin.agent(c));
                    return new JSONObject().put("status", g.status).put("url", g.url).put("type", g.type).put("data", Base64.encodeToString(g.body, Base64.NO_WRAP));
                });
                break;
            case "WebPages.snap":
                PageSnap.start(c, o.optString("url"), WebPagesPlugin.agent(c), null, (out, error) -> {
                    if (out == null) refuse(reply, id, error, null);
                    else
                        try {
                            answer(reply, id, new JSONObject().put("path", out.getPath()));
                        } catch (JSONException e) {
                            refuse(reply, id, "페이지를 저장하지 못했습니다", null);
                        }
                });
                break;
            case "WebPages.drop":
                PageSnap.drop(c, o.optString("path"));
                answer(reply, id, null);
                break;
            case "Reminders.takeFaults":
                on(disk, reply, id, "오류 기록을 읽지 못했습니다", () -> new JSONObject().put("list", Faults.take(c)));
                break;
            case "Reminders.doneFaults":
                on(disk, reply, id, "", () -> { Faults.done(c, o.getJSONArray("ids")); return null; });
                break;
            default:
                refuse(reply, id, "없는 일입니다", null);
        }
    }

    private void on(ExecutorService where, JavaScriptReplyProxy reply, long id, String no, Job job) {
        where.execute(() -> {
            try {
                answer(reply, id, job.run());
            } catch (IOException | JSONException | RuntimeException e) {
                refuse(reply, id, no, e);
            }
        });
    }

    private void answer(JavaScriptReplyProxy reply, long id, Object value) {
        send(reply, id, "value", value == null ? JSONObject.NULL : value, null);
    }

    private void refuse(JavaScriptReplyProxy reply, long id, String why, Throwable e) {
        // 무엇 때문인지는 종류만 넘긴다. 오류의 글에는 파일의 자리가 들어 있을 수 있다
        send(reply, id, "error", why, e == null ? null : e.getClass().getSimpleName());
    }

    private void send(JavaScriptReplyProxy reply, long id, String key, Object value, String code) {
        String out;
        try {
            out = new JSONObject().put("id", id).put(key, value).put("code", code).toString();
        } catch (JSONException e) {
            return;
        }
        ui.post(() -> { if (!closed) reply.postMessage(out); });
    }

    /* ---------- 앱에 든 파일 ---------- */
    @VisibleForTesting
    static String typeOf(String path) {
        switch (path.substring(path.lastIndexOf('.') + 1)) {
            case "html": return "text/html";
            case "js": return "text/javascript";
            case "css": return "text/css";
            case "json": return "application/json";
            case "svg": return "image/svg+xml";
            case "png": return "image/png";
            case "wasm": return "application/wasm";
            case "woff2": return "font/woff2";
            default: return "application/octet-stream";
        }
    }

    private WebResourceResponse serve(Uri u) {
        String path = u.getPath() == null ? "" : u.getPath();
        try {
            InputStream in;
            if (path.startsWith(FILES)) {
                // 방금 저장한 웹페이지만 내준다
                File f = new File(path.substring(FILES.length()));
                if (!PageSnap.dir(c).equals(f.getParentFile())) return none(404);
                in = new FileInputStream(f);
            } else in = c.getAssets().open("public" + path);
            return new WebResourceResponse(typeOf(path), "utf-8", in);
        } catch (IOException e) {
            return none(404);
        }
    }

    private static WebResourceResponse none(int code) {
        return new WebResourceResponse("text/plain", "utf-8", code, "None", null, new ByteArrayInputStream(new byte[0]));
    }

    private final class Client extends WebViewClient {
        @Override
        public WebResourceResponse shouldInterceptRequest(WebView v, WebResourceRequest r) {
            return WebPagesPlugin.isOwn(r.getUrl()) ? serve(r.getUrl()) : null;
        }

        @Override
        public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest r) {
            return !WebPagesPlugin.isOwn(r.getUrl());
        }

        @Override
        public void onPageStarted(WebView v, String url, android.graphics.Bitmap icon) {
            // 다른 화면에서 로그인을 바꾸면 페이지가 스스로 새로 열리기도 한다
            ready = false;
            if (!closed) host.loading();
        }

        @Override
        public boolean onRenderProcessGone(WebView v, RenderProcessGoneDetail d) {
            if (!closed) host.gone(d.didCrash() ? "그리는 쪽이 죽음" : "메모리가 모자라 치워짐");
            return true;
        }
    }

    /** 볼 사람이 없으므로 묻는 창은 모두 취소한다 */
    private static final class Quiet extends WebChromeClient {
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
