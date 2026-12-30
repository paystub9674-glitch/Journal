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
import androidx.annotation.VisibleForTesting;
import androidx.core.app.ServiceCompat;
import androidx.core.content.ContextCompat;
import org.json.JSONException;
import org.json.JSONObject;

/**
 * 상주 기기가 일하는 동안 떠 있는 서비스. 화면 없는 페이지(ResidentPage)를 하나 열어 두고, 때마다 일할 차례를 알려 준다.
 * Wi-Fi가 아니거나 절전 모드이면 일하지 않는다. 앱 화면이 열려 있으면 동기화는 그쪽이 하므로 페이지에 그렇다고 알린다.
 */
public class ResidentService extends Service implements ResidentPage.Host {
    /** 전원에 꽂혀 있을 때와 아닐 때 일하는 간격 */
    private static final long PLUGGED = 30_000;
    private static final long BATTERY = 5 * 60_000;
    /** 오래 열어 둔 페이지는 하루에 한 번 새로 연다 */
    private static final long OLD = 24 * 3_600_000L;
    /** Wi-Fi가 끊긴 채 이만큼 지나면 페이지를 닫아 메모리를 비운다 */
    private static final long ALONE = 15 * 60_000;
    /** 페이지가 거듭 죽으면 다시 여는 간격을 늘린다 */
    private static final long[] RETRY = {60_000, 5 * 60_000, 30 * 60_000};
    /** 멈춘 것 같으면 이만큼 더 기다려 본다. 기기가 막 깨어나 밀린 답이 오는 중일 수 있다 */
    private static final long SURE = 10_000;
    /** 앱 화면을 떠난 지 이만큼 지나야 앱 화면까지 함께 닫는다 */
    private static final long AWAY = 3 * 60_000;
    /** 되살려도 멈추면 앱을 통째로 다시 시작한다. 되풀이하지 않게 이만큼에 한 번만 한다 */
    private static final long RESTART = 6 * 3_600_000L;
    private static final String RESTARTED = "residentRestarted";

    /** 시험에서 바꿔 끼운다 */
    @VisibleForTesting static Quiet.Opener opener = ResidentPage::new;
    @VisibleForTesting static Runnable exit = () -> Runtime.getRuntime().exit(0);

    private static ResidentService live;

    private final Handler h = new Handler(Looper.getMainLooper());
    private PowerManager.WakeLock awake;
    @Nullable private Quiet page;
    private final Pulse pulse = new Pulse();
    /** 페이지를 연 때, Wi-Fi가 끊기거나 절전 모드가 되어 쉬기 시작한 때 */
    private long opened;
    private long lost;
    private boolean saver;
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
        f.addAction(PowerManager.ACTION_POWER_SAVE_MODE_CHANGED);
        ContextCompat.registerReceiver(this, power, f, ContextCompat.RECEIVER_NOT_EXPORTED);
    }

    private final ConnectivityManager.NetworkCallback net = new ConnectivityManager.NetworkCallback() {
        @Override
        public void onCapabilitiesChanged(@NonNull Network n, @NonNull NetworkCapabilities c) {
            // 신호 세기만 바뀌어도 불린다
            h.post(() -> { if (lost != 0 && !saver) soon(1000); });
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
        saver = Line.saver(this);
        Resident.arm(this);
        soon(plugged && !saver ? PLUGGED : BATTERY);
        if (saver) {
            // 충전하고 있어도 쉰다. 절전 모드를 끄면 바로 알게 된다
            if (lost == 0) lost = now;
            tell(getString(R.string.resident_saver));
            if (now - lost > ALONE) shut();
            if (page != null) page.tick(what(false, plugged, ""));
            if (awake.isHeld()) awake.release();
            return;
        }
        // 전원에 꽂혀 있으면 잠들지 않게 한다. 아니면 한 번 일할 만큼만 깨어 있는다.
        awake.acquire(plugged ? 10 * 60_000 : 3 * 60_000);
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
        if (page != null && pulse.ask(now)) page.probe(pulse::answer);
        if (page != null && pulse.stuck(now, busy)) {
            h.postDelayed(sure, SURE);
            return;
        }
        if (page != null && !busy && now - opened > OLD && !MainActivity.shown()) shut();
        if (page == null) {
            if (now < rest) return;
            try {
                page = opener.open(this, this);
            } catch (RuntimeException e) {
                // WebView를 업데이트하는 중이거나 이 기기의 것이 너무 낮다
                failed(e.getMessage());
                return;
            }
            opened = now;
            pulse.load(now);
            // 페이지가 준비되면 ready를 부른다
            busy = true;
            return;
        }
        if (!page.ready()) return;
        String x = asked;
        asked = "";
        // 일하는 중이면 끝난 다음에 이어서 한다. 페이지가 겹치지 않게 막는다
        if (!busy) pulse.work(now);
        busy = true;
        page.tick(what(true, plugged, x));
    }

    private JSONObject what(boolean wifi, boolean plugged, String ask) {
        try {
            return new JSONObject().put("wifi", wifi).put("plugged", plugged).put("free", Line.free(this)).put("shown", MainActivity.shown()).put("ask", ask);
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

    private final Runnable sure = this::sure;
    /** 그리는 쪽을 일부러 끝내는 중이다 */
    private boolean ending;

    /** 정말 멈췄는지 한 번 더 보고 되살린다 */
    private void sure() {
        long now = SystemClock.elapsedRealtime();
        if (page == null || !pulse.stuck(now, busy)) return;
        if (pulse.refused()) {
            failed("페이지를 시작하지 못함");
            return;
        }
        if (MainActivity.near(now, AWAY)) {
            // 보고 있는 화면은 건드리지 않는다. 페이지만 새로 열고, 화면을 떠난 뒤에도 멈춰 있으면 그때 되살린다
            shut();
            rest = now + RETRY[0];
            tell(getString(R.string.resident_again));
            return;
        }
        int row = pulse.again();
        MainActivity.expect();
        ending = true;
        boolean ended = page.terminate();
        ending = false;
        shut();
        tell(getString(R.string.resident_again));
        if (ended && row == 1) {
            // 흔한 일이다. 세어 두었다가 잦으면 이상 감시가 알린다
            Resident.thawed(this, System.currentTimeMillis());
            rest = 0;
            soon(2000);
            return;
        }
        Faults.keep(this, "상주 기기의 페이지", new IllegalStateException("다시 시작해도 응답하지 않음"));
        rest = now + RETRY[Math.min(row, RETRY.length - 1)];
        // 서비스는 안드로이드가 다시 켜고(START_STICKY), 그러지 않아도 걸어 둔 알람이 켠다
        if (restarts(System.currentTimeMillis())) exit.run();
    }

    /** 앱을 통째로 다시 시작해도 되는지. 되면 적어 둔다 */
    private boolean restarts(long now) {
        long last = Reminders.prefs(this).getLong(RESTARTED, 0);
        if (last <= now && now - last < RESTART) return false;
        // 곧바로 꺼지므로 다 적힐 때까지 기다린다
        return Reminders.prefs(this).edit().putLong(RESTARTED, now).commit();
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
    public void loading() {
        pulse.load(SystemClock.elapsedRealtime());
        busy = true;
    }

    @Override
    public void ready() {
        pulse.ready(SystemClock.elapsedRealtime());
        busy = false;
        soon(0);
    }

    @Override
    public void alive() {
        pulse.news(SystemClock.elapsedRealtime());
    }

    @Override
    public void done(String said) {
        alive();
        pulse.done();
        busy = false;
        fails = 0;
        if (!said.isEmpty()) tell(said);
        if (asked.isEmpty()) rest();
        else soon(0);
    }

    @Override
    public void gone(String why) {
        if (!ending) failed(why);
    }

    /** 다른 기기를 상주 기기로 정했거나 로그아웃했다 */
    @Override
    public void quit() {
        Resident.set(this, false);
    }
}
