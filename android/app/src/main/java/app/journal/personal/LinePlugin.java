package app.journal.personal;

import android.content.ActivityNotFoundException;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.net.ConnectivityManager;
import android.net.Network;
import android.net.NetworkCapabilities;
import android.net.Uri;
import android.os.Handler;
import android.os.Looper;
import android.os.PowerManager;
import android.provider.Settings;
import androidx.annotation.NonNull;
import androidx.core.content.ContextCompat;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/** 지금이 셀룰러인지 Wi-Fi인지, 절전 모드인지를 앱 화면에 알려 준다. 셈은 Line이 한다 */
@CapacitorPlugin(name = "Line")
public class LinePlugin extends Plugin {
    /** 바뀐 직후에는 안드로이드의 값이 아직 예전 것일 수 있어 조금 뒤에 읽는다 */
    private static final long SETTLE = 700;
    private final Handler h = new Handler(Looper.getMainLooper());
    private String last = "";
    private boolean hears;

    private final ConnectivityManager.NetworkCallback net = new ConnectivityManager.NetworkCallback() {
        @Override
        public void onCapabilitiesChanged(@NonNull Network n, @NonNull NetworkCapabilities c) {
            soon();
        }

        @Override
        public void onLost(@NonNull Network n) {
            soon();
        }
    };
    private final BroadcastReceiver power = new BroadcastReceiver() {
        @Override
        public void onReceive(Context c, Intent i) {
            soon();
        }
    };

    @Override
    public void load() {
        try {
            getContext().getSystemService(ConnectivityManager.class).registerDefaultNetworkCallback(net);
            hears = true;
        } catch (RuntimeException e) {
            // 듣지 못해도 화면으로 돌아올 때마다 다시 읽는다
            Faults.keep(getContext(), "연결 듣기", e);
        }
        IntentFilter f = new IntentFilter(PowerManager.ACTION_POWER_SAVE_MODE_CHANGED);
        f.addAction(Intent.ACTION_POWER_CONNECTED);
        f.addAction(Intent.ACTION_POWER_DISCONNECTED);
        ContextCompat.registerReceiver(getContext(), power, f, ContextCompat.RECEIVER_NOT_EXPORTED);
    }

    @Override
    protected void handleOnDestroy() {
        h.removeCallbacksAndMessages(null);
        if (hears) getContext().getSystemService(ConnectivityManager.class).unregisterNetworkCallback(net);
        hears = false;
        try {
            getContext().unregisterReceiver(power);
        } catch (IllegalArgumentException e) {
            // 듣기 시작하지 못했다
        }
    }

    private void soon() {
        h.removeCallbacks(tell);
        h.postDelayed(tell, SETTLE);
    }

    private final Runnable tell = this::tell;

    private void tell() {
        try {
            JSONObject s = Line.state(getContext());
            // 신호 세기만 바뀌어도 불린다
            String now = s.getString("net") + s.getBoolean("saver") + s.getBoolean("plugged");
            if (now.equals(last)) return;
            last = now;
            notifyListeners("line", JSObject.fromJSONObject(s));
        } catch (JSONException | RuntimeException e) {
            Faults.keep(getContext(), "연결 알리기", e);
        }
    }

    @PluginMethod
    public void state(PluginCall call) {
        try {
            call.resolve(JSObject.fromJSONObject(Line.state(getContext())));
        } catch (JSONException | RuntimeException e) {
            call.reject("연결 상태를 읽지 못했습니다", e);
        }
    }

    /** spans: [[시작, 끝], …] */
    @PluginMethod
    public void usage(PluginCall call) {
        new Thread(() -> {
            try {
                JSONArray spans = call.getArray("spans"), list = new JSONArray();
                for (int i = 0; i < spans.length(); i++) list.put(Line.used(getContext(), spans.getJSONArray(i).getLong(0), spans.getJSONArray(i).getLong(1)));
                call.resolve(new JSObject().put("list", list));
            } catch (JSONException | RuntimeException e) {
                call.reject("통신 사용량을 읽지 못했습니다", e);
            }
        }).start();
    }

    @PluginMethod
    public void worked(PluginCall call) {
        new Thread(() -> {
            try {
                call.resolve(JSObject.fromJSONObject(Line.worked(getContext(), System.currentTimeMillis())));
            } catch (JSONException | RuntimeException e) {
                call.reject("배터리 사용량을 읽지 못했습니다", e);
            }
        }).start();
    }

    /** 이 앱의 배터리 화면. 없는 기기에서는 앱 정보 화면을 연다 */
    @PluginMethod
    public void openBattery(PluginCall call) {
        Uri me = Uri.parse("package:" + getContext().getPackageName());
        for (String to : new String[] {"android.settings.VIEW_ADVANCED_POWER_USAGE_DETAIL", Settings.ACTION_APPLICATION_DETAILS_SETTINGS}) {
            try {
                getActivity().startActivity(new Intent(to, me));
                call.resolve();
                return;
            } catch (ActivityNotFoundException | SecurityException e) {
                // 다음 화면을 열어 본다
            }
        }
        call.reject("배터리 화면을 열지 못했습니다");
    }
}
