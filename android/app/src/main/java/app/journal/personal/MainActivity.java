package app.journal.personal;

import android.content.res.Configuration;
import android.os.Build;
import android.os.Bundle;
import android.os.SystemClock;
import android.view.Gravity;
import android.view.MotionEvent;
import android.view.View;
import android.view.ViewGroup;
import android.view.WindowManager;
import android.webkit.RenderProcessGoneDetail;
import android.webkit.WebView;
import android.widget.Button;
import android.widget.ImageView;
import android.widget.LinearLayout;
import androidx.activity.OnBackPressedCallback;
import androidx.annotation.NonNull;
import androidx.biometric.BiometricPrompt;
import androidx.core.content.ContextCompat;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowInsetsAnimationCompat;
import androidx.core.view.WindowInsetsCompat;
import androidx.lifecycle.Lifecycle;
import com.getcapacitor.BridgeActivity;
import com.getcapacitor.WebViewListener;
import java.util.ArrayList;
import java.util.List;

public class MainActivity extends BridgeActivity {
    /** 열려 있는 창들. 지문을 한 번 대면 모두 함께 열리고, 모두 보이지 않아야 떠난 것으로 친다. */
    private static final List<MainActivity> windows = new ArrayList<>();
    private final PenButton pen = new PenButton();
    /** 이 창이 보이는지 */
    private boolean seen;
    /** 이 창을 만든 때 */
    private long born;
    /** 앱 잠금이 켜져 있을 때 지문을 확인하기 전까지 메모를 가리는 것 */
    private View cover;
    private boolean asking;
    /** 화면을 연 뒤 이미 한 번 물었는지. 취소했는데 또 묻지 않는다. */
    private boolean asked;
    /** 이 화면은 죽어서 새로 만드는 중 */
    private boolean gone;
    /** 자판이 메모 화면을 가린 높이로 마지막에 알린 것 */
    private int covered;
    private final OnBackPressedCallback back = new OnBackPressedCallback(false) {
        @Override
        public void handleOnBackPressed() {
            moveTaskToBack(true);
        }
    };

    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(RemindersPlugin.class);
        registerPlugin(ReaderPlugin.class);
        registerPlugin(WebPagesPlugin.class);
        registerPlugin(SaverPlugin.class);
        registerPlugin(LockPlugin.class);
        registerPlugin(GooglePlugin.class);
        registerPlugin(LinePlugin.class);
        super.onCreate(savedInstanceState);
        born = SystemClock.elapsedRealtime();
        windows.add(this);
        // 나중에 더한 것이 먼저 받으므로, 가려져 있는 동안 뒤로 단추가 메모 화면에 닿지 않는다
        getOnBackPressedDispatcher().addCallback(this, back);
        lockChanged();
        if (Lock.closed(this)) hide();
        watchKeys();
        getBridge().addWebViewListener(new WebViewListener() {
            @Override
            public boolean onRenderProcessGone(WebView web, RenderProcessGoneDetail why) {
                return revive(why.didCrash());
            }
        });
    }

    /** 메모 화면을 그리는 쪽만 죽었다. 그대로 두면 안드로이드가 앱을 통째로 끈다. 글자마다 저장해 두므로 화면을 새로 만들면 이어서 쓸 수 있다. */
    private boolean revive(boolean crashed) {
        // 한 번 죽은 것을 두 번 알려 주기도 한다. 또 죽은 것으로 보면 앱이 통째로 꺼진다
        if (gone) return true;
        boolean shown = getLifecycle().getCurrentState().isAtLeast(Lifecycle.State.STARTED);
        if (!Faults.screen(this, crashed, shown, born, SystemClock.elapsedRealtime())) return false;
        gone = true;
        // 보이지 않으면 닫아 두고 다음에 열 때 새로 만든다
        if (shown) recreate();
        else finish();
        return true;
    }

    /** 화면 자판이 메모 화면을 실제로 가린 높이를 알려 준다. 자판이 뜰 때 화면을 줄이는 방식이 휴대폰과 WebView 판마다 달라 보이는 자리로 잰다. */
    private void watchKeys() {
        View all = getWindow().getDecorView();
        all.getViewTreeObserver().addOnGlobalLayoutListener(this::tellKeys);
        ViewCompat.setWindowInsetsAnimationCallback(findViewById(android.R.id.content), new WindowInsetsAnimationCompat.Callback(WindowInsetsAnimationCompat.Callback.DISPATCH_MODE_CONTINUE_ON_SUBTREE) {
            @NonNull
            @Override
            public WindowInsetsCompat onProgress(@NonNull WindowInsetsCompat insets, @NonNull List<WindowInsetsAnimationCompat> running) {
                return insets;
            }

            @Override
            public void onEnd(@NonNull WindowInsetsAnimationCompat done) {
                all.post(MainActivity.this::tellKeys);
            }
        });
    }

    private void tellKeys() {
        WebView web = getBridge() == null ? null : getBridge().getWebView();
        View all = getWindow().getDecorView();
        WindowInsetsCompat in = ViewCompat.getRootWindowInsets(all);
        if (web == null || in == null) return;
        int keys = in.isVisible(WindowInsetsCompat.Type.ime()) ? in.getInsets(WindowInsetsCompat.Type.ime()).bottom : 0;
        int[] at = new int[2];
        web.getLocationInWindow(at);
        int over = keys == 0 ? 0 : Math.max(0, at[1] + web.getHeight() - (all.getHeight() - keys));
        // 화면을 새로 불러오면 앞서 알린 것을 잊으므로 자판이 떠 있는 동안에는 되풀이해 알린다
        if (keys == 0 && over == covered) return;
        covered = over;
        web.evaluateJavascript("window.journalKeys=" + Math.round(over / getResources().getDisplayMetrics().density) + ";dispatchEvent(new Event('journal-keys'))", null);
    }

    @Override
    public void onStart() {
        super.onStart();
        seen = true;
        asked = false;
        if (Lock.closed(this)) hide();
        else if (cover == null) Lock.back();
    }

    @Override
    public void onResume() {
        super.onResume();
        if (cover != null && !asked) ask();
    }

    @Override
    public void onDestroy() {
        windows.remove(this);
        super.onDestroy();
    }

    @Override
    public void onStop() {
        super.onStop();
        seen = false;
        // 휴대폰의 비밀번호 화면으로 넘어간 것은 떠난 것이 아니다. 다른 창이 아직 보이는 것도 그렇다.
        for (MainActivity w : windows) if (w.seen || w.asking) return;
        Lock.left(cover != null);
    }

    /** 최근 앱 목록에 메모가 비치지 않게 한다. 안드로이드 12까지는 화면 캡처까지 막아야만 가려진다. */
    void lockChanged() {
        for (MainActivity w : windows) w.shade();
    }

    private void shade() {
        boolean on = Lock.app(this);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) setRecentsScreenshotEnabled(!on);
        else if (on) getWindow().addFlags(WindowManager.LayoutParams.FLAG_SECURE);
        else getWindow().clearFlags(WindowManager.LayoutParams.FLAG_SECURE);
    }

    boolean covered() {
        return cover != null;
    }

    private void hide() {
        if (cover != null) return;
        boolean dark = (getResources().getConfiguration().uiMode & Configuration.UI_MODE_NIGHT_MASK) == Configuration.UI_MODE_NIGHT_YES;
        LinearLayout v = new LinearLayout(this);
        v.setOrientation(LinearLayout.VERTICAL);
        v.setGravity(Gravity.CENTER);
        v.setBackgroundColor(dark ? 0xFF121212 : 0xFFF4F4F4);
        // 뒤의 메모가 눌리지 않게 한다
        v.setClickable(true);
        ImageView icon = new ImageView(this);
        icon.setImageResource(R.drawable.w_lock);
        int d = Math.round(getResources().getDisplayMetrics().density);
        v.addView(icon, new LinearLayout.LayoutParams(48 * d, 48 * d));
        Button b = new Button(this);
        b.setText(R.string.lock_open);
        b.setOnClickListener((x) -> ask());
        LinearLayout.LayoutParams at = new LinearLayout.LayoutParams(160 * d, 52 * d);
        at.topMargin = 24 * d;
        v.addView(b, at);
        cover = v;
        back.setEnabled(true);
        page(View.INVISIBLE);
        addContentView(v, new ViewGroup.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
    }

    private void show() {
        Lock.opened();
        for (MainActivity w : windows) w.uncover();
    }

    private void uncover() {
        if (cover == null) return;
        ((ViewGroup) cover.getParent()).removeView(cover);
        cover = null;
        back.setEnabled(false);
        page(View.VISIBLE);
    }

    private void page(int how) {
        if (getBridge() != null && getBridge().getWebView() != null) getBridge().getWebView().setVisibility(how);
    }

    private void ask() {
        if (cover == null) return;
        // 다른 창이 묻는 중에 또 물으면 앞의 것이 취소된다. 그쪽에서 대면 이 창도 함께 열린다.
        for (MainActivity w : windows) if (w.asking) return;
        asking = asked = true;
        new BiometricPrompt(this, ContextCompat.getMainExecutor(this), new BiometricPrompt.AuthenticationCallback() {
            @Override
            public void onAuthenticationSucceeded(@NonNull BiometricPrompt.AuthenticationResult r) {
                asking = false;
                show();
            }

            @Override
            public void onAuthenticationError(int code, @NonNull CharSequence said) {
                // 가린 채로 두고 '열기'를 다시 누르게 한다
                asking = false;
            }
        }).authenticate(new BiometricPrompt.PromptInfo.Builder().setTitle(getString(R.string.lock_title)).setAllowedAuthenticators(Lock.screen()).setConfirmationRequired(false).build());
    }

    @Override
    public boolean dispatchTouchEvent(MotionEvent e) {
        boolean[] used = { false };
        pen.dispatch(e, (x) -> {
            // 안드로이드는 펜이 보낸 점들을 화면 주기에 맞춰 묶어 주는데, 웹 화면은 묶음의 마지막 점만 받고 나머지를 버린다.
            // 획마다 묶지 말라고 해야 점이 제때 닿는다. 그래도 묶여 온 점은 PenButton이 풀어서 보낸다.
            if (x.getActionMasked() == MotionEvent.ACTION_DOWN && x.getToolType(0) != MotionEvent.TOOL_TYPE_FINGER) getWindow().getDecorView().requestUnbufferedDispatch(x);
            used[0] |= super.dispatchTouchEvent(x);
        });
        return used[0];
    }
}
