package app.journal.personal;

import android.app.Service;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.content.pm.ServiceInfo;
import android.net.ConnectivityManager;
import android.net.Network;
import android.net.NetworkCapabilities;
import android.os.Build;
import android.os.Handler;
import android.os.IBinder;
import android.os.Looper;
import android.os.PowerManager;
import android.os.SystemClock;
import androidx.annotation.NonNull;
import androidx.annotation.Nullable;
import androidx.core.app.ServiceCompat;
import androidx.core.content.ContextCompat;
import org.json.JSONException;
import org.json.JSONObject;

/**
 * 상주 기기가 일하는 동안 떠 있는 서비스. 화면 없는 페이지(ResidentPage)를 하나 열어 두고, 때마다 일할 차례를 알려 준다.
 * Wi-Fi가 아니면 일하지 않는다. 앱 화면이 열려 있으면 동기화는 그쪽이 하므로 페이지에 그렇다고 알린다.
 */
public class ResidentService extends Service implements ResidentPage.Host {
    /** 전원에 꽂혀 있을 때와 아닐 때 일하는 간격 */
    private static final long PLUGGED = 30_000;
    private static final long BATTERY = 5 * 60_000;
    /** 이만큼 소식이 없으면 페이지가 멈춘 것으로 본다. 백업하는 동안에는 한 걸음마다 소식을 보낸다. */
    private static final long SILENT = 10 * 60_000;
    /** 오래 열어 둔 페이지는 하루에 한 번 새로 연다 */
    private static final long OLD = 24 * 3_600_000L;
    /** Wi-Fi가 끊긴 채 이만큼 지나면 페이지를 닫아 메모리를 비운다 */
    private static final long ALONE = 15 * 60_000;
    /** 페이지가 거듭 죽으면 다시 여는 간격을 늘린다 */
    private static final long[] RETRY = {60_000, 5 * 60_000, 30 * 60_000};

    private static ResidentService live;

    private final Handler h = new Handler(Looper.getMainLooper());
    private PowerManager.WakeLock awake;
    @Nullable private ResidentPage page;
    /** 페이지를 연 때, 마지막으로 소식을 들은 때, Wi-Fi가 끊긴 때 */
    private long opened;
    private long heard;
    private long lost;
    /** 페이지가 일하는 중 */
    private boolean busy;
    private int fails;
    private long rest;
    /** 화면에서 '지금 하기'를 눌렀다 */
    private String asked = "";
    private String text = "";

    static boolean running() {
        return live != null;
    }

    /** 바로 한 번 일하게 한다 */
    static void poke() {
        if (live != null) live.soon(0);
    }

    /** @param what 때를 기다리지 않고 할 일(backup, watch) */
    static boolean ask(String what) {
        if (live == null) return false;
        live.asked = what;
        live.rest = 0;
        live.soon(0);
        return true;
    }

    @Override
    public void onCreate() {
        super.onCreate();
        live = this;
        text = getString(R.string.resident_begin);
        awake = getSystemService(PowerManager.class).newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "Journal:resident");
        awake.setReferenceCounted(false);
        try {
            getSystemService(ConnectivityManager.class).registerDefaultNetworkCallback(net);
        } catch (RuntimeException e) {
            // 듣지 못해도 때마다 스스로 살핀다
            Faults.keep(this, "상주 기기: 연결 듣기", e);
        }
        IntentFilter f = new IntentFilter(Intent.ACTION_POWER_CONNECTED);
        f.addAction(Intent.ACTION_POWER_DISCONNECTED);
        ContextCompat.registerReceiver(this, power, f, ContextCompat.RECEIVER_NOT_EXPORTED);
    }

    private final ConnectivityManager.NetworkCallback net = new ConnectivityManager.NetworkCallback() {
        @Override
        public void onCapabilitiesChanged(@NonNull Network n, @NonNull NetworkCapabilities c) {
            // 신호 세기만 바뀌어도 불린다
            h.post(() -> { if (lost != 0) soon(1000); });
        }

        @Override
        public void onLost(@NonNull Network n) {
            h.post(() -> soon(1000));
        }
    };
    private final BroadcastReceiver power = new BroadcastReceiver() {
        @Override
        public void onReceive(Context c, Intent i) {
            soon(1000);
        }
    };

    @Override
    public int onStartCommand(@Nullable Intent intent, int flags, int id) {
        try {
            ServiceCompat.startForeground(this, Resident.NOTICE, Resident.notice(this, getString(R.string.resident_title), text, true),
                Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE ? ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE : 0);
        } catch (RuntimeException e) {
            // 화면 뒤에서 켜는 것을 막은 기기다. 알람이 다시 해 본다
            stopSelf();
            return START_NOT_STICKY;
        }
        if (!Resident.on(this)) {
            stopSelf();
            return START_NOT_STICKY;
        }
        soon(0);
        return START_STICKY;
    }

    @Nullable
    @Override
    public IBinder onBind(Intent i) {
        return null;
    }

    @Override
    public void onDestroy() {
        if (live == this) live = null;
        h.removeCallbacksAndMessages(null);
        shut();
        try {
            getSystemService(ConnectivityManager.class).unregisterNetworkCallback(net);
        } catch (RuntimeException e) {
            // 듣기 시작하지 못했다
        }
        unregisterReceiver(power);
        if (awake.isHeld()) awake.release();
        super.onDestroy();
    }

    private void soon(long ms) {
        h.removeCallbacks(beat);
        h.postDelayed(beat, ms);
    }

    private final Runnable beat = this::beat;

    private void beat() {
        long now = SystemClock.elapsedRealtime();
        boolean plugged = Resident.plugged(this), wifi = Resident.wifi(this);
        Resident.arm(this);
        soon(plugged ? PLUGGED : BATTERY);
        // 전원에 꽂혀 있으면 잠들지 않게 한다. 아니면 한 번 일할 만큼만 깨어 있는다.
        awake.acquire(plugged ? SILENT : 3 * 60_000);
        if (!wifi) {
            if (lost == 0) lost = now;
            tell(getString(R.string.resident_wifi));
            if (now - lost > ALONE) shut();
            // 하던 일을 그만두게 한다
            if (page != null) page.tick(what(false, plugged, ""));
            else rest();
            return;
        }
        lost = 0;
        if (page != null && busy && now - heard > SILENT) {
            failed("응답하지 않음");
            return;
        }
        if (page != null && !busy && now - opened > OLD && !MainActivity.shown()) shut();
        if (page == null) {
            if (now < rest) return;
            try {
                page = new ResidentPage(this, this);
            } catch (RuntimeException e) {
                // WebView를 업데이트하는 중이거나 이 기기의 것이 너무 낮다
                failed(e.getMessage());
                return;
            }
            opened = heard = now;
            // 페이지가 준비되면 ready를 부른다
            busy = true;
            return;
        }
        if (!page.ready()) return;
        String x = asked;
        asked = "";
        // 일하는 중이면 끝난 다음에 이어서 한다. 페이지가 겹치지 않게 막는다
        if (!busy) heard = now;
        busy = true;
        page.tick(what(true, plugged, x));
    }

    private JSONObject what(boolean wifi, boolean plugged, String ask) {
        try {
            return new JSONObject().put("wifi", wifi).put("plugged", plugged).put("shown", MainActivity.shown()).put("ask", ask);
        } catch (JSONException e) {
            throw new IllegalStateException(e);
        }
    }

    /** 할 일이 없으면 기기가 잠들게 둔다 */
    private void rest() {
        if (!Resident.plugged(this) && awake.isHeld()) awake.release();
    }

    private void shut() {
        if (page != null) page.close();
        page = null;
        busy = false;
    }

    private void failed(String why) {
        Faults.keep(this, "상주 기기의 페이지", new IllegalStateException(why));
        shut();
        rest = SystemClock.elapsedRealtime() + RETRY[Math.min(fails, RETRY.length - 1)];
        fails++;
        tell(getString(R.string.resident_again));
    }

    private void tell(String s) {
        if (s.equals(text)) return;
        text = s;
        Resident.say(this, getString(R.string.resident_title), s, true);
    }

    /* ---------- 페이지가 부르는 것 ---------- */
    @Override
    public void ready() {
        busy = false;
        soon(0);
    }

    @Override
    public void alive() {
        heard = SystemClock.elapsedRealtime();
    }

    @Override
    public void done(String said) {
        alive();
        busy = false;
        fails = 0;
        if (!said.isEmpty()) tell(said);
        if (asked.isEmpty()) rest();
        else soon(0);
    }

    @Override
    public void gone(String why) {
        failed(why);
    }

    /** 다른 기기를 상주 기기로 정했거나 로그아웃했다 */
    @Override
    public void quit() {
        Resident.set(this, false);
    }
}
