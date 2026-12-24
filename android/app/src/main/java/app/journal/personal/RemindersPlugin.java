package app.journal.personal;

import android.Manifest;
import android.annotation.SuppressLint;
import android.app.SearchManager;
import android.content.Intent;
import android.content.SharedPreferences;
import android.net.Uri;
import android.os.Build;
import android.os.PowerManager;
import android.provider.Settings;
import androidx.core.app.NotificationManagerCompat;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;
import java.lang.ref.WeakReference;
import java.util.HashSet;
import java.util.Set;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

@CapacitorPlugin(name = "Reminders", permissions = @Permission(alias = "notifications", strings = Manifest.permission.POST_NOTIFICATIONS))
public class RemindersPlugin extends Plugin {
    private static WeakReference<RemindersPlugin> live = new WeakReference<>(null);
    private String openId;
    private String query;

    @Override
    public void load() {
        live = new WeakReference<>(this);
        readIntent(getActivity().getIntent());
    }

    @Override
    protected void handleOnNewIntent(Intent intent) {
        if (readIntent(intent)) wake();
    }

    private boolean readIntent(Intent i) {
        if (i == null) return false;
        String id = i.getStringExtra(Reminders.EXTRA_ID);
        Uri link = i.getData();
        // 휴대폰의 검색에서 노트를 눌렀거나, 찾던 말을 그대로 들고 들어왔다
        if (id == null && link != null && "journal".equals(link.getScheme()) && "note".equals(link.getAuthority())) id = link.getLastPathSegment();
        String text = Intent.ACTION_SEARCH.equals(i.getAction()) ? i.getStringExtra(SearchManager.QUERY) : null;
        if (id == null && text == null) return false;
        i.removeExtra(Reminders.EXTRA_ID);
        i.removeExtra(SearchManager.QUERY);
        i.setData(null);
        openId = id;
        query = text;
        return true;
    }

    /** 앱 화면이 떠 있으면 알림창에서 누른 동작을 바로 가져가게 한다. */
    static void wake() {
        RemindersPlugin p = live.get();
        if (p != null) p.notifyListeners("wake", new JSObject());
    }

    @PluginMethod
    public void setAll(PluginCall call) {
        try {
            JSArray items = call.getArray("items");
            JSArray dirty = call.getArray("dirty");
            Set<String> d = new HashSet<>();
            for (int i = 0; i < dirty.length(); i++) d.add(dirty.getString(i));
            SharedPreferences.Editor e = Reminders.prefs(getContext()).edit().putStringSet("dirty", d);
            String cursor = call.getString("cursor");
            if (cursor == null) e.remove("cursor");
            else e.putString("cursor", cursor);
            synchronized (Reminders.class) {
                e.commit();
                Reminders.replaceAll(getContext(), items);
                Alerts.replaceAll(getContext(), call.getArray("alerts"));
            }
            call.resolve();
        } catch (JSONException e) {
            call.reject("알림 목록을 읽지 못했습니다", e);
        }
    }

    @PluginMethod
    public void setAuth(PluginCall call) {
        Reminders.prefs(getContext()).edit()
            .putString("appKey", call.getString("appKey"))
            .putString("refreshToken", call.getString("refreshToken"))
            .commit();
        SyncWorker.start(getContext());
        call.resolve();
    }

    @PluginMethod
    public void clearAuth(PluginCall call) {
        Reminders.prefs(getContext()).edit().remove("appKey").remove("refreshToken").remove("cursor").commit();
        SyncWorker.stop(getContext());
        call.resolve();
    }

    @PluginMethod
    public void takeActions(PluginCall call) {
        JSONArray a = Reminders.takeActions(getContext());
        JSObject r = new JSObject();
        r.put("actions", a);
        r.put("openId", openId);
        r.put("query", query);
        openId = null;
        query = null;
        call.resolve(r);
    }

    @PluginMethod
    public void finderState(PluginCall call) {
        try {
            JSObject r = new JSObject();
            r.put("marks", NoteIndex.of(getContext()).marks());
            r.put("asked", Reminders.prefs(getContext()).getLong("finderAsked", 0));
            call.resolve(r);
        } catch (JSONException e) {
            call.reject("검색할 노트를 읽지 못했습니다", e);
        }
    }

    @PluginMethod
    public void setFinder(PluginCall call) {
        try {
            NoteIndex.of(getContext()).change(Boolean.TRUE.equals(call.getBoolean("on")), call.getArray("put"), call.getArray("drop"));
            call.resolve();
        } catch (JSONException e) {
            call.reject("검색할 노트를 넣지 못했습니다", e);
        }
    }

    @PluginMethod
    public void setTidy(PluginCall call) {
        try {
            Tidy.set(getContext(), call.getString("routine"), call.getString("token"),
                new JSONObject().put("mode", call.getString("mode")).put("days", call.getArray("days")).put("time", call.getString("time")));
            call.resolve();
        } catch (JSONException e) {
            call.reject("정리 주기를 읽지 못했습니다", e);
        }
    }

    @PluginMethod
    public void clearTidy(PluginCall call) {
        Tidy.clear(getContext());
        call.resolve();
    }

    @PluginMethod
    public void tidyState(PluginCall call) {
        SharedPreferences p = Reminders.prefs(getContext());
        JSObject r = new JSObject();
        r.put("done", p.getLong("tidyRan", 0));
        r.put("error", p.getString("tidyError", ""));
        call.resolve(r);
    }

    private JSObject state() {
        PowerManager pm = getContext().getSystemService(PowerManager.class);
        JSObject r = new JSObject();
        r.put("notifications", NotificationManagerCompat.from(getContext()).areNotificationsEnabled());
        r.put("exactAlarm", Reminders.canExact(getContext()));
        r.put("batteryFree", pm.isIgnoringBatteryOptimizations(getContext().getPackageName()));
        return r;
    }

    @PluginMethod
    public void status(PluginCall call) {
        call.resolve(state());
    }

    @PluginMethod
    public void askNotifications(PluginCall call) {
        boolean on = NotificationManagerCompat.from(getContext()).areNotificationsEnabled();
        if (!on && Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU && getPermissionState("notifications") != PermissionState.DENIED) {
            requestPermissionForAlias("notifications", call, "asked");
            return;
        }
        // 이미 거절한 뒤에는 시스템이 다시 묻지 않으므로 설정 화면을 연다
        if (!on) open(new Intent("android.settings.APP_NOTIFICATION_SETTINGS")
            .putExtra("android.provider.extra.APP_PACKAGE", getContext().getPackageName()));
        call.resolve(state());
    }

    @PermissionCallback
    private void asked(PluginCall call) {
        call.resolve(state());
    }

    @PluginMethod
    public void askExactAlarm(PluginCall call) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) open(new Intent(Settings.ACTION_REQUEST_SCHEDULE_EXACT_ALARM, self()));
        call.resolve();
    }

    @SuppressLint("BatteryLife")
    @PluginMethod
    public void askBattery(PluginCall call) {
        open(new Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS, self()));
        call.resolve();
    }

    private Uri self() {
        return Uri.parse("package:" + getContext().getPackageName());
    }

    private void open(Intent i) {
        getActivity().startActivity(i);
    }
}
