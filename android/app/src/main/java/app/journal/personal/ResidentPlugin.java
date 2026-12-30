package app.journal.personal;

import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import androidx.activity.result.ActivityResult;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;
import org.json.JSONException;

/** 설정 화면에서 상주 기기를 켜고 끄고, 백업을 둘 폴더를 고른다 */
@CapacitorPlugin(name = "Resident")
public class ResidentPlugin extends Plugin {
    @Override
    public void load() {
        // 멈춰 있었으면 앱을 연 김에 다시 켠다
        Resident.ensure(getContext());
    }

    @PluginMethod
    public void state(PluginCall call) {
        new Thread(() -> {
            try {
                call.resolve(new JSObject()
                    .put("on", Resident.on(getContext())).put("live", ResidentService.running())
                    .put("wifi", Resident.wifi(getContext())).put("plugged", Resident.plugged(getContext())).put("saver", Line.saver(getContext()))
                    .put("thaws", Resident.thaws(getContext(), System.currentTimeMillis()))
                    .put("folder", BackupFolder.state(getContext())));
            } catch (JSONException | RuntimeException e) {
                call.reject("상주 기기의 상태를 읽지 못했습니다", e);
            }
        }).start();
    }

    @PluginMethod
    public void set(PluginCall call) {
        getActivity().runOnUiThread(() -> {
            Resident.set(getContext(), Boolean.TRUE.equals(call.getBoolean("on")));
            call.resolve();
        });
    }

    /** 때를 기다리지 않고 지금 하게 한다. ok가 false면 상주 기기가 켜져 있지 않다. */
    @PluginMethod
    public void now(PluginCall call) {
        getActivity().runOnUiThread(() -> call.resolve(new JSObject().put("ok", ResidentService.ask(call.getString("what", "")))));
    }

    @PluginMethod
    public void pick(PluginCall call) {
        try {
            startActivityForResult(call, new Intent(Intent.ACTION_OPEN_DOCUMENT_TREE), "picked");
        } catch (ActivityNotFoundException e) {
            call.reject("이 기기에는 폴더를 고르는 화면이 없습니다");
        }
    }

    @ActivityCallback
    private void picked(PluginCall call, ActivityResult r) {
        if (call == null) return;
        Intent i = r.getResultCode() == Activity.RESULT_OK ? r.getData() : null;
        if (i == null || i.getData() == null) call.resolve(new JSObject().put("ok", false));
        else if (BackupFolder.pick(getContext(), i.getData())) call.resolve(new JSObject().put("ok", true));
        else call.reject("기기 안이나 SD카드의 폴더를 골라 주세요");
    }
}
