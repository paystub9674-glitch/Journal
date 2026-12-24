package app.journal.personal;

import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.Context;
import android.content.Intent;
import android.net.Uri;
import android.os.Bundle;
import android.provider.MediaStore;
import android.widget.Toast;
import androidx.core.content.FileProvider;
import java.io.File;
import java.io.FileInputStream;
import java.io.IOException;
import java.text.SimpleDateFormat;
import java.util.Collections;
import java.util.Date;
import java.util.Locale;
import org.json.JSONException;

/** 위젯의 사진 단추. 카메라로 찍은 것을 새 노트에 담고 그 노트를 연다. */
public class SnapActivity extends Activity {
    private static final int CAMERA = 1;
    private File shot;

    @Override
    protected void onCreate(Bundle saved) {
        super.onCreate(saved);
        // 카메라를 쓰는 동안 휴대폰이 이 앱을 내렸다가 다시 띄울 수 있다
        if (saved != null) {
            shot = new File(saved.getString("shot", ""));
            return;
        }
        File dir = new File(getCacheDir(), "shots");
        dir.mkdirs();
        File[] old = dir.listFiles();
        if (old != null) for (File f : old) f.delete();
        shot = new File(dir, "사진 " + new SimpleDateFormat("yyyy-MM-dd HHmmss", Locale.KOREA).format(new Date()) + ".jpg");
        Uri to = FileProvider.getUriForFile(this, getPackageName() + ".fileprovider", shot);
        try {
            startActivityForResult(new Intent(MediaStore.ACTION_IMAGE_CAPTURE).putExtra(MediaStore.EXTRA_OUTPUT, to)
                .addFlags(Intent.FLAG_GRANT_WRITE_URI_PERMISSION | Intent.FLAG_GRANT_READ_URI_PERMISSION), CAMERA);
        } catch (ActivityNotFoundException e) {
            Toast.makeText(this, R.string.snap_none, Toast.LENGTH_SHORT).show();
            finish();
        }
    }

    @Override
    protected void onSaveInstanceState(Bundle out) {
        super.onSaveInstanceState(out);
        out.putString("shot", shot.getPath());
    }

    @Override
    protected void onActivityResult(int request, int result, Intent data) {
        if (request == CAMERA && result == RESULT_OK && shot.length() > 0) keep();
        shot.delete();
        finish();
    }

    private void keep() {
        Context app = getApplicationContext();
        try (Shared.Item x = new Shared.Item(new FileInputStream(shot), shot.getName(), "image/jpeg")) {
            String id = Shared.add(app, null, null, Collections.singletonList(x));
            // 바로 화면을 열어 넘기므로 여기서는 올리지 않는다. 열지 못하면 SyncWorker가 챙긴다.
            startActivity(new Intent(this, MainActivity.class).setAction("open:" + id).putExtra(Reminders.EXTRA_ID, id)
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP));
        } catch (IOException | JSONException e) {
            Toast.makeText(app, R.string.share_failed, Toast.LENGTH_SHORT).show();
        }
    }
}
