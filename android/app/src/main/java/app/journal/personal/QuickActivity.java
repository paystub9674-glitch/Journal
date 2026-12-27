package app.journal.personal;

import android.app.Activity;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.graphics.Typeface;
import android.os.Bundle;
import android.util.TypedValue;
import android.view.View;
import android.view.ViewGroup;
import android.widget.EditText;
import android.widget.TextView;
import android.widget.Toast;
import androidx.core.content.pm.ShortcutInfoCompat;
import androidx.core.content.pm.ShortcutManagerCompat;
import androidx.core.content.res.ResourcesCompat;
import androidx.core.graphics.Insets;
import androidx.core.graphics.drawable.IconCompat;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsCompat;
import java.io.IOException;
import java.util.Collections;
import org.json.JSONException;

/**
 * 빠른 메모. 홈 화면 바로가기나 One Hand Operation +에서 부르면 쓰던 앱 위에 작은 입력창과 자판을 띄운다.
 * 적은 것은 공유로 받은 글과 같은 길로 Inbox에 들어간다. 적기만 할 뿐 있는 메모를 보여 주지 않으므로 앱 잠금을 묻지 않는다.
 * 저장하지 않고 닫은 글은 남겨 두었다가 다음에 열 때 그대로 보여 준다.
 */
public class QuickActivity extends Activity {
    /** res/xml/shortcuts.xml에 적은 이름 */
    private static final String SHORTCUT = "quick";
    private static final String DRAFT = "text";
    private EditText text;
    private boolean saved;

    private static SharedPreferences prefs(Context c) {
        return c.getSharedPreferences("quick", Context.MODE_PRIVATE);
    }

    private static ShortcutInfoCompat shortcut(Context c) {
        return new ShortcutInfoCompat.Builder(c, SHORTCUT).setShortLabel(c.getString(R.string.quick)).setIcon(IconCompat.createWithResource(c, R.drawable.quick_icon))
            .setIntent(new Intent(c, QuickActivity.class).setAction(Intent.ACTION_VIEW)).build();
    }

    /** 홈 화면에 놓을지 묻는 창을 띄운다. @return 홈 화면 앱이 받아 주지 않으면 false */
    static boolean pin(Context c) {
        return ShortcutManagerCompat.isRequestPinShortcutSupported(c) && ShortcutManagerCompat.requestPinShortcut(c, shortcut(c), null);
    }

    @Override
    protected void onCreate(Bundle state) {
        super.onCreate(state);
        // 홈 화면의 위젯 목록이나 다른 앱의 '바로가기 고르기'에서 골랐다
        if (Intent.ACTION_CREATE_SHORTCUT.equals(getIntent().getAction())) {
            setResult(RESULT_OK, ShortcutManagerCompat.createShortcutResultIntent(this, shortcut(this)));
            finish();
            return;
        }
        WindowCompat.setDecorFitsSystemWindows(getWindow(), false);
        setContentView(R.layout.quick);
        text = findViewById(R.id.quick_text);
        // 위젯은 홈 화면 앱이 그리므로 앱에 든 글꼴을 쓸 수 없다. 이 창은 우리 것이라 앱과 같은 글꼴로 맞춘다.
        Typeface round = ResourcesCompat.getFont(this, R.font.nanum_square_round);
        for (int id : new int[] {R.id.quick_text, R.id.quick_close}) ((TextView) findViewById(id)).setTypeface(round);
        ((TextView) findViewById(R.id.quick_save)).setTypeface(round, Typeface.BOLD);
        text.setText(prefs(this).getString(DRAFT, ""));
        text.setSelection(text.length());
        text.requestFocus();
        findViewById(R.id.quick_save).setOnClickListener((v) -> save());
        findViewById(R.id.quick_close).setOnClickListener((v) -> finish());
        View out = findViewById(R.id.quick_out), card = findViewById(R.id.quick_card);
        out.setOnClickListener((v) -> finish());
        // 태블릿에서 입력창이 끝에서 끝까지 늘어나지 않게 한다
        int most = Math.round(TypedValue.applyDimension(TypedValue.COMPLEX_UNIT_DIP, 600, getResources().getDisplayMetrics()));
        out.addOnLayoutChangeListener((v, l, t, r, b, ol, ot, or, ob) -> {
            int want = r - l - v.getPaddingLeft() - v.getPaddingRight() > most ? most : ViewGroup.LayoutParams.MATCH_PARENT;
            ViewGroup.LayoutParams p = card.getLayoutParams();
            if (p.width == want) return;
            p.width = want;
            card.post(() -> card.setLayoutParams(p));
        });
        int below = card.getPaddingBottom();
        ViewCompat.setOnApplyWindowInsetsListener(out, (v, in) -> {
            Insets bars = in.getInsets(WindowInsetsCompat.Type.systemBars() | WindowInsetsCompat.Type.displayCutout());
            v.setPadding(bars.left, bars.top, bars.right, 0);
            card.setPadding(card.getPaddingLeft(), card.getPaddingTop(), card.getPaddingRight(), below + Math.max(bars.bottom, in.getInsets(WindowInsetsCompat.Type.ime()).bottom));
            return WindowInsetsCompat.CONSUMED;
        });
    }

    @Override
    public void onWindowFocusChanged(boolean has) {
        super.onWindowFocusChanged(has);
        // 창이 뜨는 중에는 자판을 불러도 나오지 않는다
        if (has && text != null) WindowCompat.getInsetsController(getWindow(), text).show(WindowInsetsCompat.Type.ime());
    }

    private void save() {
        if (isFinishing()) return;
        String t = text.getText().toString();
        if (t.trim().isEmpty()) {
            finish();
            return;
        }
        Context app = getApplicationContext();
        try {
            Shared.add(app, null, t, Collections.emptyList());
        } catch (IOException | JSONException | RuntimeException e) {
            Toast.makeText(app, R.string.share_failed, Toast.LENGTH_SHORT).show();
            return;
        }
        saved = true;
        prefs(this).edit().clear().apply();
        Shared.schedule(app);
        RemindersPlugin.wake();
        Toast.makeText(app, R.string.share_saved, Toast.LENGTH_SHORT).show();
        finish();
    }

    @Override
    protected void onPause() {
        super.onPause();
        if (text != null && !saved) prefs(this).edit().putString(DRAFT, text.getText().toString()).apply();
    }

    @Override
    protected void onStop() {
        super.onStop();
        if (text != null && !saved && isFinishing() && !text.getText().toString().trim().isEmpty()) Toast.makeText(getApplicationContext(), R.string.quick_kept, Toast.LENGTH_SHORT).show();
        // 뒤에 남은 입력창이 다음에 연 것과 따로 놀지 않게 한다
        if (!isChangingConfigurations()) finish();
    }
}
