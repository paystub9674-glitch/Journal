package app.journal.personal;

import android.app.Activity;
import android.content.Context;
import android.content.Intent;
import android.os.Bundle;
import androidx.annotation.VisibleForTesting;

/** 아이콘을 길게 눌러 고르는 '새 창'. 이미 열린 창은 그대로 두고 Journal을 하나 더 연다. */
public class WindowActivity extends Activity {
    @VisibleForTesting
    static Intent another(Context c) {
        return new Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_LAUNCHER).setClass(c, MainActivity.class)
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_MULTIPLE_TASK);
    }

    @Override
    protected void onCreate(Bundle saved) {
        super.onCreate(saved);
        if (saved == null) startActivity(another(this));
        finish();
    }
}
