package app.journal.personal;

import android.Manifest;
import android.annotation.SuppressLint;
import android.app.SearchManager;
import android.content.ActivityNotFoundException;
import android.content.ClipData;
import android.content.ClipboardManager;
import android.content.ComponentName;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.ActivityInfo;
import android.content.pm.PackageManager;
import android.content.pm.verify.domain.DomainVerificationManager;
import android.content.pm.verify.domain.DomainVerificationUserState;
import android.database.ContentObserver;
import android.net.Uri;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.os.PowerManager;
import android.os.VibrationEffect;
import android.os.Vibrator;
import android.provider.CalendarContract;
import android.provider.Settings;
import android.service.notification.NotificationListenerService;
import android.view.HapticFeedbackConstants;
import android.view.View;
import android.view.inputmethod.InputMethodManager;
import androidx.annotation.VisibleForTesting;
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
import java.util.ArrayDeque;
import java.util.Deque;
import java.util.HashSet;
import java.util.Set;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

@CapacitorPlugin(name = "Reminders", permissions = {
    @Permission(alias = "notifications", strings = Manifest.permission.POST_NOTIFICATIONS),
    @Permission(alias = "calendar", strings = {Manifest.permission.READ_CALENDAR, Manifest.permission.WRITE_CALENDAR})
})
public class RemindersPlugin extends Plugin {
    /** 열려 있는 화면들. 마지막에 본 것이 맨 앞이다 */
    private static final Deque<RemindersPlugin> live = new ArrayDeque<>();
    private String openId;
    private String query;
    /** 위젯에서 누른 것: 새 메모를 무엇으로 시작할지, 어느 화면을 열지 */
    private String go;
    /** 카메라로 찍은 로그인 QR에 적힌 것 */
    private String pair;

    @Override
    public void load() {
        live.addFirst(this);
        watchCalendar();
        readIntent(getActivity().getIntent());
    }

    @Override
    protected void handleOnNewIntent(Intent intent) {
        // 창이 둘이면 눌러서 연 이 창이 받는다
        if (readIntent(intent)) notifyListeners("wake", new JSObject());
    }

    @Override
    protected void handleOnResume() {
        if (live.remove(this)) live.addFirst(this);
    }

    @VisibleForTesting
    boolean readIntent(Intent i) {
        if (i == null) return false;
        String id = i.getStringExtra(Reminders.EXTRA_ID);
        Uri link = i.getData();
        // 휴대폰의 검색에서 메모를 눌렀거나, 찾던 말을 그대로 들고 들어왔다
        if (id == null && link != null && "journal".equals(link.getScheme()) && "note".equals(link.getAuthority())) id = link.getLastPathSegment();
        String page = link != null && "https".equals(link.getScheme()) ? link.getFragment() : null;
        if (id == null && page != null && page.startsWith("m/")) id = page.substring(2);
        String ask = page != null && page.startsWith("in=") ? page.substring(3)
            : link != null && "journal".equals(link.getScheme()) && "in".equals(link.getAuthority()) ? link.getLastPathSegment() : null;
        String text = Intent.ACTION_SEARCH.equals(i.getAction()) ? i.getStringExtra(SearchManager.QUERY) : null;
        String to = i.getStringExtra(Widgets.EXTRA_GO);
        if (id == null && text == null && to == null && ask == null) return false;
        i.removeExtra(Reminders.EXTRA_ID);
        i.removeExtra(Widgets.EXTRA_GO);
        i.removeExtra(SearchManager.QUERY);
        i.setData(null);
        openId = id;
        query = text;
        go = id == null ? to : null;
        pair = ask;
        return true;
    }

    private ContentObserver watcher;

    /** 구글 캘린더나 삼성 캘린더에서 고친 것을 화면에 알린다. 한꺼번에 여러 번 바뀌므로 잠잠해지면 한 번만 알린다. */
    private void watchCalendar() {
        if (watcher != null || !Calendars.allowed(getContext())) return;
        Handler h = new Handler(Looper.getMainLooper());
        Runnable tell = () -> notifyListeners("calendar", new JSObject());
        watcher = new ContentObserver(h) {
            @Override
            public void onChange(boolean self) {
                h.removeCallbacks(tell);
                h.postDelayed(tell, 1500);
            }
        };
        getContext().getContentResolver().registerContentObserver(CalendarContract.CONTENT_URI, true, watcher);
    }

    @Override
    protected void handleOnDestroy() {
        live.remove(this);
        Shared.gone(this);
        if (watcher != null) getContext().getContentResolver().unregisterContentObserver(watcher);
        watcher = null;
    }

    @PluginMethod
    public void calState(PluginCall call) {
        call.resolve(new JSObject().put("ok", Calendars.allowed(getContext())));
    }

    @PluginMethod
    public void calAsk(PluginCall call) {
        if (!Calendars.allowed(getContext()) && getPermissionState("calendar") != PermissionState.DENIED) {
            requestPermissionForAlias("calendar", call, "calAsked");
            return;
        }
        // 이미 거절한 뒤에는 시스템이 다시 묻지 않으므로 앱의 권한 화면을 연다
        boolean ok = Calendars.allowed(getContext());
        if (!ok) open(new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, self()));
        else watchCalendar();
        call.resolve(new JSObject().put("ok", ok).put("asked", ok));
    }

    @PermissionCallback
    private void calAsked(PluginCall call) {
        watchCalendar();
        call.resolve(new JSObject().put("ok", Calendars.allowed(getContext())).put("asked", true));
    }

    @PluginMethod
    public void calRead(PluginCall call) {
        try {
            JSObject have = call.getObject("have", new JSObject());
            JSArray drop = call.getArray("drop", new JSArray());
            JSArray off = call.getArray("off", new JSArray());
            watchCalendar();
            call.resolve(new JSObject().put("list", Calendars.read(getContext(), have, drop.<String>toList(), off.<String>toList())));
        } catch (JSONException | RuntimeException e) {
            call.reject("휴대폰의 캘린더를 읽지 못했습니다", new Exception(e));
        }
    }

    @PluginMethod
    public void calApply(PluginCall call) {
        try {
            call.resolve(new JSObject().put("ok", Calendars.apply(getContext(), call.getObject("edit"))));
        } catch (JSONException | RuntimeException e) {
            call.reject("휴대폰의 캘린더가 받지 않았습니다", new Exception(e));
        }
    }

    /** 앱 화면이 떠 있으면 알림창에서 누른 동작을 바로 가져가게 한다. */
    static void wake() {
        RemindersPlugin p = live.peekFirst();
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
        SharedPreferences.Editor e = Reminders.prefs(getContext()).edit()
            .putString("appKey", call.getString("appKey"))
            .putString("refreshToken", call.getString("refreshToken"));
        Safe.set(getContext(), e, call.getString("safeRoot"), call.getString("safeKey"));
        if (Boolean.TRUE.equals(call.getBoolean("plain"))) Safe.release(getContext(), e);
        e.commit();
        SyncWorker.start(getContext());
        call.resolve();
    }

    @PluginMethod
    public void clearAuth(PluginCall call) {
        SharedPreferences.Editor e = Reminders.prefs(getContext()).edit().remove("appKey").remove("refreshToken").remove("cursor");
        Safe.clear(getContext(), e);
        e.commit();
        SyncWorker.stop(getContext());
        call.resolve();
    }

    @PluginMethod
    public void takeActions(PluginCall call) {
        JSObject r = waiting();
        r.put("actions", Reminders.takeActions(getContext()));
        openId = null;
        query = null;
        go = null;
        pair = null;
        call.resolve(r);
    }

    /** 앱을 연 까닭 */
    @VisibleForTesting
    JSObject waiting() {
        JSObject r = new JSObject();
        r.put("openId", openId);
        r.put("query", query);
        r.put("go", go);
        r.put("pair", pair);
        return r;
    }

    /** 다른 앱에서 공유한 것과 위젯에서 찍은 사진. 화면이 저장소에 넣고 나면 doneShared로 알린다. */
    @PluginMethod
    public void takeShared(PluginCall call) {
        try {
            JSObject r = new JSObject();
            r.put("list", Shared.take(getContext(), this));
            call.resolve(r);
        } catch (JSONException e) {
            call.reject("공유로 받은 것을 읽지 못했습니다", e);
        }
    }

    /** ok가 false면 다음에 다시 넘긴다 */
    @PluginMethod
    public void doneShared(PluginCall call) {
        if (Boolean.FALSE.equals(call.getBoolean("ok"))) Shared.back(call.getString("id"));
        else Shared.done(getContext(), call.getString("id"));
        call.resolve();
    }

    /** 화면 뒤에서 난 오류와 앱이 꺼진 까닭. 화면이 적고 나면 doneFaults로 알린다. */
    @PluginMethod
    public void takeFaults(PluginCall call) {
        JSObject r = new JSObject();
        r.put("list", Faults.take(getContext()));
        call.resolve(r);
    }

    @PluginMethod
    public void doneFaults(PluginCall call) {
        Faults.done(getContext(), call.getArray("ids", new JSArray()));
        call.resolve();
    }

    @PluginMethod
    public void pinWidget(PluginCall call) {
        call.resolve(new JSObject().put("ok", Widgets.pin(getContext(), call.getString("kind", Widgets.ALL))));
    }

    @PluginMethod
    public void pinQuick(PluginCall call) {
        call.resolve(new JSObject().put("ok", QuickActivity.pin(getContext())));
    }

    @PluginMethod
    public void showKeyboard(PluginCall call) {
        View page = getBridge().getWebView();
        page.post(() -> {
            page.requestFocus();
            getContext().getSystemService(InputMethodManager.class).showSoftInput(page, InputMethodManager.SHOW_IMPLICIT);
        });
        call.resolve();
    }

    /** 제도하는 동안 화면을 가로로 붙잡는다. 어느 쪽으로 눕히든 따라간다. */
    @PluginMethod
    public void lie(PluginCall call) {
        boolean on = Boolean.TRUE.equals(call.getBoolean("on"));
        getActivity().runOnUiThread(() -> getActivity().setRequestedOrientation(on ? ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE : ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED));
        call.resolve();
    }

    /** 메모를 들고 놓을 때의 진동. 시스템이 정한 느낌을 먼저 쓰고, 그것이 없으면 진동기를 직접 울린다. */
    @PluginMethod
    public void haptic(PluginCall call) {
        String kind = call.getString("kind", "");
        View page = getBridge().getWebView();
        page.post(() -> buzz(page, kind));
        call.resolve();
    }

    @SuppressLint("MissingPermission")
    static void buzz(View page, String kind) {
        boolean lift = "lift".equals(kind);
        boolean drop = "drop".equals(kind);
        int feel = lift ? (Build.VERSION.SDK_INT >= 34 ? HapticFeedbackConstants.DRAG_START : HapticFeedbackConstants.LONG_PRESS)
            : drop && Build.VERSION.SDK_INT >= 30 ? HapticFeedbackConstants.CONFIRM : HapticFeedbackConstants.VIRTUAL_KEY;
        if (page.performHapticFeedback(feel)) return;
        Vibrator v = page.getContext().getSystemService(Vibrator.class);
        if (v == null || !v.hasVibrator()) return;
        if (Build.VERSION.SDK_INT >= 29) v.vibrate(VibrationEffect.createPredefined(lift ? VibrationEffect.EFFECT_HEAVY_CLICK : drop ? VibrationEffect.EFFECT_CLICK : VibrationEffect.EFFECT_TICK));
        else v.vibrate(lift ? 28 : drop ? 20 : 12);
    }

    @PluginMethod
    public void setWidget(PluginCall call) {
        Widgets.replaceAll(getContext(), call.getArray("items"), call.getArray("pins"));
        call.resolve();
    }

    @PluginMethod
    public void finderState(PluginCall call) {
        try {
            JSObject r = new JSObject();
            r.put("marks", NoteIndex.of(getContext()).marks());
            r.put("asked", Reminders.prefs(getContext()).getLong("finderAsked", 0));
            call.resolve(r);
        } catch (JSONException e) {
            call.reject("검색할 메모를 읽지 못했습니다", e);
        }
    }

    @PluginMethod
    public void setFinder(PluginCall call) {
        try {
            NoteIndex.of(getContext()).change(Boolean.TRUE.equals(call.getBoolean("on")), call.getArray("put"), call.getArray("drop"));
            call.resolve();
        } catch (JSONException e) {
            call.reject("검색할 메모를 넣지 못했습니다", e);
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

    @PluginMethod
    public void heardState(PluginCall call) {
        try {
            call.resolve(JSObject.fromJSONObject(Heard.state(getContext())));
        } catch (JSONException e) {
            call.reject("알림 받기 설정을 읽지 못했습니다", e);
        }
    }

    @PluginMethod
    public void setHeard(PluginCall call) {
        try {
            Heard.set(getContext(), call.getBoolean("on"), call.getBoolean("ask"), call.getString("app"), call.getBoolean("appOn"));
            // 앱을 새로 깔았거나 꺼 두었던 사이에 끊긴 연결을 다시 잇는다
            if (Heard.on(getContext()) && Heard.access(getContext())) NotificationListenerService.requestRebind(new ComponentName(getContext(), HeardService.class));
            heardState(call);
        } catch (JSONException e) {
            call.reject("알림 받기 설정을 바꾸지 못했습니다", e);
        }
    }

    @PluginMethod
    public void setLearned(PluginCall call) {
        try {
            JSArray list = call.getArray("list");
            Learn.replaceAll(getContext(), list);
            Bought.replaceAll(getContext(), list);
            call.resolve();
        } catch (JSONException e) {
            call.reject("가계부에서 배운 것을 넘기지 못했습니다", e);
        }
    }

    @PluginMethod
    public void openHeardSettings(PluginCall call) {
        Intent i;
        if ("app".equals(call.getString("page"))) i = new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, self());
        else if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R)
            i = new Intent(Settings.ACTION_NOTIFICATION_LISTENER_DETAIL_SETTINGS)
                .putExtra(Settings.EXTRA_NOTIFICATION_LISTENER_COMPONENT_NAME, new ComponentName(getContext(), HeardService.class).flattenToString());
        else i = new Intent(Settings.ACTION_NOTIFICATION_LISTENER_SETTINGS);
        try {
            open(i);
        } catch (ActivityNotFoundException e) {
            open(new Intent(Settings.ACTION_NOTIFICATION_LISTENER_SETTINGS));
        }
        call.resolve();
    }

    /** 글을 Claude 앱에 넘긴다. 앱이 글을 받지 않는 판일 수 있어 복사도 해 둔다. */
    @PluginMethod
    public void openClaude(PluginCall call) {
        String text = call.getString("text", "");
        getContext().getSystemService(ClipboardManager.class).setPrimaryClip(ClipData.newPlainText("Journal", text));
        Intent send = new Intent(Intent.ACTION_SEND).setType("text/plain").setPackage("com.anthropic.claude").putExtra(Intent.EXTRA_TEXT, text);
        Intent app = getContext().getPackageManager().getLaunchIntentForPackage("com.anthropic.claude");
        Intent web = new Intent(Intent.ACTION_VIEW, Uri.parse("https://claude.ai/new").buildUpon().appendQueryParameter("q", text).build());
        JSObject r = new JSObject();
        for (Intent i : new Intent[] {send, app, web}) {
            if (i == null) continue;
            try {
                open(i);
                call.resolve(r.put("how", i == web ? "web" : "app"));
                return;
            } catch (ActivityNotFoundException e) {
                // 다음 방법으로 연다
            }
        }
        call.reject("Claude를 열지 못했습니다. 질문은 복사해 두었습니다");
    }

    /** 웹 주소를 이 앱이 바로 여는지. 안드로이드 12부터는 사용자가 앱마다 켠다. */
    @PluginMethod
    public void linkState(PluginCall call) {
        boolean can = Build.VERSION.SDK_INT >= Build.VERSION_CODES.S, on = false;
        if (can) {
            try {
                DomainVerificationUserState s = getContext().getSystemService(DomainVerificationManager.class).getDomainVerificationUserState(getContext().getPackageName());
                can = s != null;
                if (s != null && s.isLinkHandlingAllowed())
                    for (int how : s.getHostToStateMap().values()) on |= how != DomainVerificationUserState.DOMAIN_STATE_NONE;
            } catch (PackageManager.NameNotFoundException | RuntimeException e) {
                can = false;
            }
        }
        call.resolve(new JSObject().put("on", on).put("can", can));
    }

    @PluginMethod
    public void openLinkSettings(PluginCall call) {
        try {
            if (Build.VERSION.SDK_INT < Build.VERSION_CODES.S) throw new ActivityNotFoundException();
            open(new Intent(Settings.ACTION_APP_OPEN_BY_DEFAULT_SETTINGS, self()));
        } catch (ActivityNotFoundException e) {
            open(new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, self()));
        }
        call.resolve();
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
