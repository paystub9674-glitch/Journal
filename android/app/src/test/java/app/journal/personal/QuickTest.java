package app.journal.personal;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertTrue;
import static org.robolectric.Shadows.shadowOf;

import android.app.Activity;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.content.pm.ResolveInfo;
import android.content.pm.ShortcutManager;
import android.graphics.Bitmap;
import android.graphics.Canvas;
import android.graphics.Color;
import android.view.View;
import android.widget.EditText;
import androidx.test.core.app.ApplicationProvider;
import androidx.work.Configuration;
import androidx.work.WorkManager;
import java.io.File;
import java.io.FileOutputStream;
import java.util.List;
import org.json.JSONArray;
import org.json.JSONObject;
import org.junit.Before;
import org.junit.Test;
import org.junit.runner.RunWith;
import org.robolectric.Robolectric;
import org.robolectric.RobolectricTestRunner;
import org.robolectric.android.controller.ActivityController;
import org.robolectric.annotation.Config;
import org.robolectric.annotation.GraphicsMode;
import org.robolectric.shadows.ShadowToast;

@RunWith(RobolectricTestRunner.class)
@Config(sdk = 34)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
public class QuickTest {
    private Context c;

    @Before
    public void start() {
        c = ApplicationProvider.getApplicationContext();
        if (!WorkManager.isInitialized()) WorkManager.initialize(c, new Configuration.Builder().build());
        Shared.restart();
    }

    private static ActivityController<QuickActivity> open() {
        return Robolectric.buildActivity(QuickActivity.class, new Intent(Intent.ACTION_MAIN)).setup();
    }

    private static EditText text(ActivityController<QuickActivity> a) {
        return a.get().findViewById(R.id.quick_text);
    }

    @Test
    public void 적고_저장하면_Inbox에_넣고_닫는다() throws Exception {
        ActivityController<QuickActivity> a = open();
        assertTrue("바로 적을 수 있다", text(a).isFocused());
        text(a).setText("레미콘 6㎥ 추가\nhttps://example.com 확인");
        a.get().findViewById(R.id.quick_save).performClick();
        assertTrue(a.get().isFinishing());
        assertEquals(c.getString(R.string.share_saved), ShadowToast.getTextOfLatestToast());
        a.pause().stop().destroy();
        JSONArray got = Shared.take(c, this);
        assertEquals(1, got.length());
        JSONObject n = got.getJSONObject(0).getJSONObject("note");
        assertEquals("레미콘 6㎥ 추가\nhttps://example.com 확인", n.getString("text"));
        assertTrue(n.isNull("folderId"));
        assertEquals(2, n.getJSONObject("content").getJSONArray("content").length());
        assertEquals("다음에 열면 비어 있다", "", text(open()).getText().toString());
    }

    @Test
    public void 저장하지_않고_닫은_글은_다음에_그대로_있다() throws Exception {
        ActivityController<QuickActivity> a = open();
        text(a).setText("쓰다 만 글");
        a.get().findViewById(R.id.quick_out).performClick();
        assertTrue(a.get().isFinishing());
        a.pause().stop().destroy();
        assertEquals(c.getString(R.string.quick_kept), ShadowToast.getTextOfLatestToast());
        assertEquals(0, Shared.take(c, this).length());
        a = open();
        assertEquals("쓰다 만 글", text(a).getText().toString());
        // 홈으로 나가면 창을 닫고 글은 남긴다
        text(a).setText("쓰다 만 글 둘");
        a.pause().stop();
        assertTrue(a.get().isFinishing());
        assertEquals("쓰다 만 글 둘", text(open()).getText().toString());
    }

    @Test
    public void 빈_글은_저장하지_않고_닫기만_한다() throws Exception {
        ActivityController<QuickActivity> a = open();
        text(a).setText("  \n ");
        a.get().findViewById(R.id.quick_save).performClick();
        assertTrue(a.get().isFinishing());
        assertEquals(0, Shared.take(c, this).length());
    }

    @Test
    public void 앱_목록과_바로가기에서_고를_수_있다() {
        PackageManager pm = c.getPackageManager();
        List<ResolveInfo> apps = pm.queryIntentActivities(new Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_LAUNCHER).setPackage(c.getPackageName()), 0);
        assertEquals(2, apps.size());
        assertEquals("Journal을 열면 원래 화면이 뜬다", MainActivity.class.getName(), pm.getLaunchIntentForPackage(c.getPackageName()).getComponent().getClassName());
        assertTrue(apps.stream().anyMatch((r) -> r.activityInfo.name.endsWith(".QuickNote") && r.loadLabel(pm).toString().equals("빠른 메모")));

        ActivityController<QuickActivity> a = Robolectric.buildActivity(QuickActivity.class, new Intent(Intent.ACTION_CREATE_SHORTCUT)).create();
        assertTrue(a.get().isFinishing());
        assertEquals(Activity.RESULT_OK, shadowOf((Activity) a.get()).getResultCode());
        assertNotNull(shadowOf((Activity) a.get()).getResultIntent());

        shadowOf(c.getSystemService(ShortcutManager.class)).setIsRequestPinShortcutSupported(true);
        assertTrue(QuickActivity.pin(c));
        shadowOf(c.getSystemService(ShortcutManager.class)).setIsRequestPinShortcutSupported(false);
        assertFalse(QuickActivity.pin(c));
    }

    /** 눈으로 볼 그림. -Pshots=폴더 를 주면 남긴다. */
    private void draw(String name) throws Exception {
        String dir = System.getProperty("shots");
        ActivityController<QuickActivity> a = open();
        text(a).setText("3층 회의실 콘센트 위치 다시 확인\n내일 오전 전기 소장님 통화");
        shadowOf(android.os.Looper.getMainLooper()).idle();
        View v = a.get().getWindow().getDecorView();
        assertTrue(a.get().findViewById(R.id.quick_card).getHeight() > 0);
        if (dir == null) return;
        Bitmap b = Bitmap.createBitmap(v.getWidth(), v.getHeight(), Bitmap.Config.ARGB_8888);
        Canvas k = new Canvas(b);
        k.drawColor(Color.rgb(150, 150, 150));
        v.draw(k);
        try (FileOutputStream o = new FileOutputStream(new File(dir, "quick-" + name + ".png"))) {
            b.compress(Bitmap.CompressFormat.PNG, 100, o);
        }
    }

    @Test
    @Config(qualifiers = "w384dp-h832dp-xhdpi")
    public void 휴대폰_모양() throws Exception {
        draw("phone");
    }

    @Test
    @Config(qualifiers = "w1280dp-h800dp-night-hdpi")
    public void 태블릿_어두운_모양() throws Exception {
        draw("tablet");
    }
}
