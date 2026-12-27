package app.journal.personal;

import android.app.Activity;
import android.content.Intent;
import androidx.activity.result.ActivityResult;
import androidx.activity.result.ActivityResultLauncher;
import androidx.activity.result.IntentSenderRequest;
import androidx.activity.result.contract.ActivityResultContracts;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.google.android.gms.auth.api.identity.AuthorizationClient;
import com.google.android.gms.auth.api.identity.AuthorizationRequest;
import com.google.android.gms.auth.api.identity.AuthorizationResult;
import com.google.android.gms.auth.api.identity.ClearTokenRequest;
import com.google.android.gms.auth.api.identity.Identity;
import com.google.android.gms.common.api.ApiException;
import com.google.android.gms.common.api.CommonStatusCodes;
import com.google.android.gms.common.api.Scope;
import java.util.Collections;

/** 구글 드라이브로 백업할 때 쓰는 열쇠를 휴대폰에 등록된 구글 계정에서 받는다. 열쇠는 한 시간쯤 쓸 수 있고 어디에도 적지 않는다. */
@CapacitorPlugin(name = "Google")
public class GooglePlugin extends Plugin {
    /** Journal이 만든 파일만 보고 고칠 수 있는 권한 */
    static final String SCOPE = "https://www.googleapis.com/auth/drive.file";
    private ActivityResultLauncher<IntentSenderRequest> asking;
    private PluginCall waiting;

    @Override
    public void load() {
        asking = bridge.registerForActivityResult(new ActivityResultContracts.StartIntentSenderForResult(), this::answered);
    }

    AuthorizationClient client() {
        return Identity.getAuthorizationClient(getActivity());
    }

    static AuthorizationRequest request(boolean pick) {
        AuthorizationRequest.Builder b = AuthorizationRequest.builder().setRequestedScopes(Collections.singletonList(new Scope(SCOPE)));
        if (pick) b.setPrompt(AuthorizationRequest.Prompt.SELECT_ACCOUNT);
        return b.build();
    }

    /** pick이면 계정부터 고른다. drop은 구글이 더 받아 주지 않는 열쇠로, 휴대폰이 기억하고 있는 것을 지우고 새로 받는다. */
    @PluginMethod
    public void token(PluginCall call) {
        String drop = call.getString("drop");
        if (drop == null) authorize(call);
        else client().clearToken(ClearTokenRequest.builder().setToken(drop).build()).addOnCompleteListener(x -> authorize(call));
    }

    private void authorize(PluginCall call) {
        client().authorize(request(call.getBoolean("pick", false)))
            .addOnSuccessListener(r -> {
                if (!r.hasResolution()) { give(call, r); return; }
                // 처음이거나 계정을 고를 때는 구글이 허용할지 묻는 화면을 띄운다
                if (waiting != null) waiting.reject("로그인을 그만두었습니다", "cancel");
                waiting = call;
                asking.launch(new IntentSenderRequest.Builder(r.getPendingIntent().getIntentSender()).build());
            })
            .addOnFailureListener(e -> fail(call, e));
    }

    private void answered(ActivityResult r) {
        PluginCall call = waiting;
        waiting = null;
        if (call != null) finish(call, r.getResultCode(), r.getData());
    }

    void finish(PluginCall call, int code, Intent data) {
        try {
            if (data != null) give(call, client().getAuthorizationResultFromIntent(data));
            else if (code == Activity.RESULT_CANCELED) call.reject("로그인을 그만두었습니다", "cancel");
            else call.reject("구글에 로그인하지 못했습니다", "login");
        } catch (ApiException e) {
            fail(call, e);
        }
    }

    static void give(PluginCall call, AuthorizationResult r) {
        if (r.getAccessToken() == null || !r.getGrantedScopes().contains(SCOPE)) call.reject("드라이브에 파일을 만들 권한을 허용해야 백업할 수 있습니다. 다시 로그인해 주세요", "login");
        else call.resolve(new JSObject().put("token", r.getAccessToken()));
    }

    static void fail(PluginCall call, Exception e) {
        int code = e instanceof ApiException ? ((ApiException) e).getStatusCode() : 0;
        if (code == CommonStatusCodes.CANCELED) call.reject("로그인을 그만두었습니다", "cancel");
        // 구글 클라우드에 이 앱의 이름과 서명 지문이 등록되어 있지 않다
        else if (code == CommonStatusCodes.DEVELOPER_ERROR) call.reject("구글 클라우드에 이 앱이 등록되어 있지 않습니다. 안드로이드용 클라이언트의 패키지 이름과 SHA-1 지문을 확인해 주세요", "setup", e);
        else if (code == CommonStatusCodes.NETWORK_ERROR) call.reject("인터넷 연결을 확인하고 다시 로그인해 주세요", "login", e);
        else call.reject("구글에 로그인하지 못했습니다" + (code == 0 ? "" : " (" + code + ")"), "login", e);
    }
}
