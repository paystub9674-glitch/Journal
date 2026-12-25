package app.journal.personal;

import android.app.Activity;
import android.content.ContentValues;
import android.content.Intent;
import android.net.Uri;
import android.os.Build;
import android.os.Environment;
import android.provider.DocumentsContract;
import android.provider.MediaStore;
import android.util.Base64;
import android.view.WindowManager;
import android.webkit.MimeTypeMap;
import androidx.activity.result.ActivityResult;
import androidx.annotation.VisibleForTesting;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.FileNotFoundException;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.util.Locale;
import java.util.zip.CRC32;

/** 백업처럼 큰 파일을 사용자가 고른 자리에 조금씩 나눠 쓴다. 자리는 휴대폰의 파일 고르기 화면에서 정하므로 저장 공간 권한이 필요 없다. */
@CapacitorPlugin(name = "Saver")
public class SaverPlugin extends Plugin {
    private Uri to;
    private OutputStream out;
    /** 다운로드 폴더에 쓰는 중. 다 쓸 때까지 다른 앱에는 보이지 않는다. */
    private boolean pending;

    @PluginMethod
    public void start(PluginCall call) {
        if (Boolean.TRUE.equals(call.getBoolean("down")) && Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            down(call);
            return;
        }
        startActivityForResult(call, new Intent(Intent.ACTION_CREATE_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE)
            .setType(call.getString("mime", "application/zip")).putExtra(Intent.EXTRA_TITLE, call.getString("name")), "picked");
    }

    @ActivityCallback
    private void picked(PluginCall call, ActivityResult r) {
        if (call == null) return;
        Uri u = r.getResultCode() == Activity.RESULT_OK && r.getData() != null ? r.getData().getData() : null;
        if (u == null) {
            call.resolve(new JSObject().put("ok", false));
            return;
        }
        try {
            begin(u);
            awake(true);
            call.resolve(new JSObject().put("ok", true));
        } catch (IOException | RuntimeException e) {
            call.reject("고른 자리에 쓸 수 없습니다", e);
        }
    }

    /** 여러 파일을 이어서 받을 때는 묻지 않고 다운로드 폴더에 새 파일로 쓴다. 같은 이름이 있으면 휴대폰이 번호를 붙인다. */
    private void down(PluginCall call) {
        String name = call.getString("name", "");
        // 이름의 끝과 맞지 않는 종류를 적으면 휴대폰이 이름 뒤에 다른 확장자를 덧붙인다
        String ext = name.substring(name.lastIndexOf('.') + 1).toLowerCase(Locale.ROOT);
        String mime = MimeTypeMap.getSingleton().getMimeTypeFromExtension(ext);
        ContentValues v = new ContentValues();
        v.put(MediaStore.MediaColumns.DISPLAY_NAME, name);
        v.put(MediaStore.MediaColumns.MIME_TYPE, mime == null ? "application/octet-stream" : mime);
        v.put(MediaStore.MediaColumns.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS);
        v.put(MediaStore.MediaColumns.IS_PENDING, 1);
        Uri u = null;
        try {
            u = getContext().getContentResolver().insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, v);
            if (u == null) throw new FileNotFoundException();
            begin(u);
            pending = true;
            awake(true);
            call.resolve(new JSObject().put("ok", true));
        } catch (IOException | RuntimeException e) {
            // 쓰지 못한 빈 파일을 남기지 않는다
            if (u != null) getContext().getContentResolver().delete(u, null, null);
            call.reject("다운로드 폴더에 쓸 수 없습니다", e);
        }
    }

    @VisibleForTesting
    void begin(Uri u) throws IOException {
        out = getContext().getContentResolver().openOutputStream(u, "wt");
        if (out == null) throw new FileNotFoundException();
        to = u;
    }

    @PluginMethod
    public void write(PluginCall call) {
        try {
            out.write(Base64.decode(call.getString("data", ""), Base64.DEFAULT));
            call.resolve();
        } catch (IOException | RuntimeException e) {
            call.reject("파일을 쓰지 못했습니다. 저장 공간이 모자란지 확인해 주세요", e);
        }
    }

    /** 다 썼다. 저장된 것을 처음부터 다시 읽어 크기와 CRC-32를 돌려준다. */
    @PluginMethod
    public void end(PluginCall call) {
        boolean cancel = Boolean.TRUE.equals(call.getBoolean("cancel"));
        try {
            if (out != null) out.close();
            if (cancel) {
                if (to != null && pending) getContext().getContentResolver().delete(to, null, null);
                else if (to != null) DocumentsContract.deleteDocument(getContext().getContentResolver(), to);
                call.resolve(new JSObject().put("size", 0).put("crc", 0));
                return;
            }
            CRC32 crc = new CRC32();
            long size = 0;
            try (InputStream in = getContext().getContentResolver().openInputStream(to)) {
                byte[] buf = new byte[1 << 16];
                for (int k; (k = in.read(buf)) > 0; size += k) crc.update(buf, 0, k);
            }
            if (pending) {
                ContentValues v = new ContentValues();
                v.put(MediaStore.MediaColumns.IS_PENDING, 0);
                getContext().getContentResolver().update(to, v, null, null);
            }
            call.resolve(new JSObject().put("size", size).put("crc", crc.getValue()));
        } catch (IOException | RuntimeException e) {
            call.reject("저장한 파일을 확인하지 못했습니다", e);
        } finally {
            out = null;
            to = null;
            pending = false;
            awake(false);
        }
    }

    /** 쓰는 동안 화면이 꺼지면 앱이 멈춘다 */
    private void awake(boolean on) {
        Activity a = getActivity();
        if (a == null) return;
        a.runOnUiThread(() -> {
            if (on) a.getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
            else a.getWindow().clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        });
    }
}
