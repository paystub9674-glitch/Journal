package app.journal.personal;

import android.content.res.Configuration;
import android.os.Build;
import android.os.Bundle;
import android.view.Gravity;
import android.view.MotionEvent;
import android.view.View;
import android.view.ViewGroup;
import android.view.WindowManager;
import android.widget.Button;
import android.widget.ImageView;
import android.widget.LinearLayout;
import androidx.activity.OnBackPressedCallback;
import androidx.annotation.NonNull;
import androidx.biometric.BiometricPrompt;
import androidx.core.content.ContextCompat;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    private final PenButton pen = new PenButton();
    /** 앱 잠금이 켜져 있을 때 지문을 확인하기 전까지 노트를 가리는 것 */
    private View cover;
    private boolean asking;
    /** 화면을 연 뒤 이미 한 번 물었는지. 취소했는데 또 묻지 않는다. */
    private boolean asked;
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
        super.onCreate(savedInstanceState);
        // 나중에 더한 것이 먼저 받으므로, 가려져 있는 동안 뒤로 단추가 노트 화면에 닿지 않는다
        getOnBackPressedDispatcher().addCallback(this, back);
        lockChanged();
        if (Lock.closed(this)) hide();
    }

    @Override
    public void onStart() {
        super.onStart();
        asked = false;
        if (Lock.closed(this)) hide();
    }

    @Override
    public void onResume() {
        super.onResume();
        if (cover != null && !asked) ask();
    }

    @Override
    public void onStop() {
        super.onStop();
        // 휴대폰의 비밀번호 화면으로 넘어간 것은 떠난 것이 아니다
        if (!asking) Lock.left(cover != null);
    }

    /** 최근 앱 목록에 노트가 비치지 않게 한다. 안드로이드 12까지는 화면 캡처까지 막아야만 가려진다. */
    void lockChanged() {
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
        // 뒤의 노트가 눌리지 않게 한다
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
        if (asking || cover == null) return;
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
        pen.dispatch(e, (x) -> used[0] |= super.dispatchTouchEvent(x));
        return used[0];
    }
}
