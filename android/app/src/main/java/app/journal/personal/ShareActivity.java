package app.journal.personal;

import android.app.Activity;
import android.content.Context;
import android.content.Intent;
import android.net.Uri;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.widget.Toast;
import androidx.annotation.VisibleForTesting;
import java.io.IOException;
import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.Executor;
import java.util.concurrent.Executors;
import org.json.JSONException;

/** 다른 앱의 공유 목록에서 Journal을 골랐을 때. 묻지 않고 새 노트로 적어 두고 쓰던 앱으로 돌아간다. */
public class ShareActivity extends Activity {
    @VisibleForTesting static Executor worker = Executors.newSingleThreadExecutor();
    private final Handler ui = new Handler(Looper.getMainLooper());

    @Override
    protected void onCreate(Bundle saved) {
        super.onCreate(saved);
        // 화면이 다시 만들어진 것이면 처음에 이미 받았다
        if (saved != null) {
            finish();
            return;
        }
        Intent i = getIntent();
        Context app = getApplicationContext();
        Runnable slow = () -> Toast.makeText(app, R.string.share_saving, Toast.LENGTH_SHORT).show();
        ui.postDelayed(slow, 800);
        worker.execute(() -> {
            int said = save(app, i);
            ui.post(() -> {
                ui.removeCallbacks(slow);
                Toast.makeText(app, said, Toast.LENGTH_SHORT).show();
                finish();
            });
        });
    }

    /** @return 보여 줄 말 */
    private int save(Context app, Intent i) {
        List<Shared.Item> items = new ArrayList<>();
        try {
            List<Uri> uris = Shared.uris(i);
            for (Uri u : uris) items.add(Shared.open(app, u, i.getType()));
            String title = i.getStringExtra(Intent.EXTRA_SUBJECT);
            if (title == null) title = i.getStringExtra(Intent.EXTRA_TITLE);
            CharSequence text = i.getCharSequenceExtra(Intent.EXTRA_TEXT);
            // 사진이나 파일에 붙은 제목은 파일 이름을 되풀이하는 것이 많다
            if (title != null && items.size() == 1 && title.equals(items.get(0).name)) title = null;
            if (Shared.add(app, title, text == null ? null : text.toString(), items) == null) return R.string.share_empty;
            Shared.schedule(app);
            RemindersPlugin.wake();
            return R.string.share_saved;
        } catch (IOException | JSONException | RuntimeException e) {
            return R.string.share_failed;
        } finally {
            for (Shared.Item x : items)
                try {
                    x.close();
                } catch (IOException e) {
                    // 이미 다 읽었다
                }
        }
    }
}
