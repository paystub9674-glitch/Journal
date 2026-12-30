package app.journal.personal;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;
import static org.robolectric.Shadows.shadowOf;

import android.app.KeyguardManager;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ActivityInfo;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import android.hardware.biometrics.BiometricManager;
import android.os.Bundle;
import android.webkit.ServiceWorkerClient;
import android.webkit.ServiceWorkerController;
import android.webkit.ServiceWorkerWebSettings;
import android.webkit.WebView;
import androidx.test.core.app.ApplicationProvider;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Paths;
import java.time.Duration;
import org.junit.Before;
import org.junit.Test;
import org.junit.runner.RunWith;
import org.robolectric.Robolectric;
import org.robolectric.RobolectricTestRunner;
import org.robolectric.android.controller.ActivityController;
import org.robolectric.annotation.Config;
import org.robolectric.annotation.Implementation;
import org.robolectric.annotation.Implements;
import org.robolectric.shadow.api.Shadow;
import org.robolectric.shadows.ShadowBiometricManager;
import org.robolectric.shadows.ShadowSystemClock;
import org.robolectric.shadows.ShadowWebView;

/** 창을 두 개 열었을 때 */
@RunWith(RobolectricTestRunner.class)
@Config(sdk = 35)
public class WindowTest {
    private Context c;

    @Before
    public void start() {
        c = ApplicationProvider.getApplicationContext();
        shadowOf(c.getSystemService(KeyguardManager.class)).setIsDeviceSecure(true);
        able(c);
        Lock.restart();
    }

    private static void able(Context c) {
        ((ShadowBiometricManager) Shadow.extract(c.getSystemService(BiometricManager.class))).setCanAuthenticate(true);
    }

    /** 지문을 댈 수 있는지는 화면마다 따로 물어본다 */
    private static ActivityController<MainActivity> open() {
        ActivityController<MainActivity> a = Robolectric.buildActivity(MainActivity.class, new Intent(Intent.ACTION_MAIN));
        able(a.get());
        return a.setup();
    }

    @Test
    public void 휴대폰에_창을_여러_개_열_수_있다고_알린다() throws Exception {
        PackageManager pm = c.getPackageManager();
        ActivityInfo main = pm.getActivityInfo(new ComponentName(c, MainActivity.class), 0);
        assertEquals(ActivityInfo.LAUNCH_SINGLE_INSTANCE_PER_TASK, main.launchMode);
        // Robolectric은 <property>를 읽어 주지 않으므로 적어 둔 파일을 본다
        String all = new String(Files.readAllBytes(Paths.get("src/main/AndroidManifest.xml")), StandardCharsets.UTF_8);
        assertTrue(all.contains("<property android:name=\"android.window.PROPERTY_SUPPORTS_MULTI_INSTANCE_SYSTEM_UI\" android:value=\"true\" />"));
        Bundle more = pm.getApplicationInfo(c.getPackageName(), PackageManager.GET_META_DATA).metaData;
        assertTrue(more.getBoolean("com.samsung.android.sdk.multiwindow.multiinstance.enable"));
    }

    @Test
    public void 새_창은_있던_창을_두고_하나를_더_연다() {
        WindowActivity a = Robolectric.buildActivity(WindowActivity.class).setup().get();
        Intent i = shadowOf(a).getNextStartedActivity();
        assertEquals(MainActivity.class.getName(), i.getComponent().getClassName());
        int both = Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_MULTIPLE_TASK;
        assertEquals(both, i.getFlags() & both);
        assertTrue(a.isFinishing());
    }

    /** 시험하는 자리에는 진짜 WebView가 없다 */
    @Implements(ServiceWorkerController.class)
    public static class NoWorkers {
        @Implementation
        protected static ServiceWorkerController getInstance() {
            return new ServiceWorkerController() {
                @Override
                public ServiceWorkerWebSettings getServiceWorkerWebSettings() {
                    return null;
                }

                @Override
                public void setServiceWorkerClient(ServiceWorkerClient x) {}
            };
        }
    }

    /** Capacitor가 WebView의 판을 물어본다 */
    @Implements(WebView.class)
    public static class SomeWeb extends ShadowWebView {
        @Implementation
        protected static PackageInfo getCurrentWebViewPackage() {
            PackageInfo p = new PackageInfo();
            p.packageName = "com.google.android.webview";
            p.versionName = "140.0.0.0";
            return p;
        }
    }

    @Test
    @Config(sdk = 35, shadows = { NoWorkers.class, SomeWeb.class })
    public void 한_창이라도_보이면_떠난_것이_아니다() {
        Lock.setApp(c, true);
        ActivityController<MainActivity> a = open();
        ActivityController<MainActivity> b = open();
        assertFalse(a.get().covered());
        assertFalse(b.get().covered());
        // 멈춘 화면은 restart로 되돌려야 다음에 멈출 때 onStop이 온다
        a.pause().stop();
        ShadowSystemClock.advanceBy(Duration.ofMinutes(5));
        a.restart().resume();
        assertFalse("다른 창을 보고 있었다", a.get().covered());
        // 두 창을 잠깐 떠났다가 한 창으로 돌아와 오래 쓴 다음, 다른 창을 본다
        a.pause().stop();
        b.pause().stop();
        ShadowSystemClock.advanceBy(Duration.ofSeconds(30));
        a.restart().resume();
        ShadowSystemClock.advanceBy(Duration.ofMinutes(5));
        b.restart().resume();
        assertFalse("한 창을 쓰고 있었다", b.get().covered());
        a.pause().stop();
        b.pause().stop();
        ShadowSystemClock.advanceBy(Duration.ofMinutes(5));
        a.restart().resume();
        assertTrue("두 창을 모두 떠났다", a.get().covered());
        b.restart().resume();
        assertTrue(b.get().covered());
        a.pause().stop().destroy();
        b.pause().stop().destroy();
    }
}
