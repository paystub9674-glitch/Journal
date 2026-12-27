package app.journal.personal;

import android.util.Base64;
import androidx.annotation.NonNull;
import androidx.biometric.BiometricManager.Authenticators;
import androidx.biometric.BiometricPrompt;
import androidx.core.content.ContextCompat;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.IOException;
import java.security.GeneralSecurityException;
import javax.crypto.Cipher;

/** 설정 화면과 잠겨진 메모에서 지문을 묻는다 */
@CapacitorPlugin(name = "Lock")
public class LockPlugin extends Plugin {
    interface Done {
        void run(Cipher x) throws GeneralSecurityException;
    }

    private JSObject now() {
        return new JSObject().put("finger", Lock.finger(getContext())).put("screen", Lock.able(getContext(), Lock.screen()))
            .put("app", Lock.app(getContext())).put("vault", Lock.vault(getContext()));
    }

    @PluginMethod
    public void state(PluginCall call) {
        call.resolve(now());
    }

    /** 다른 기기의 로그인을 허용하기 전에 본인인지 확인한다 */
    @PluginMethod
    public void confirm(PluginCall call) {
        ask(call, new BiometricPrompt.PromptInfo.Builder().setTitle(call.getString("title", getContext().getString(R.string.lock_title))).setSubtitle(call.getString("text"))
            .setAllowedAuthenticators(Lock.screen()).build(), null, (x) -> call.resolve());
    }

    /** 켤 때도 끌 때도 본인인지 확인한다 */
    @PluginMethod
    public void setApp(PluginCall call) {
        boolean on = Boolean.TRUE.equals(call.getBoolean("on"));
        ask(call, new BiometricPrompt.PromptInfo.Builder().setTitle(getContext().getString(R.string.lock_title)).setAllowedAuthenticators(Lock.screen()).build(), null, (x) -> {
            Lock.setApp(getContext(), on);
            ((MainActivity) getActivity()).lockChanged();
            call.resolve(now());
        });
    }

    /** 잠겨진 메모의 열쇠를 지문으로 잠가 이 기기에 둔다 */
    @PluginMethod
    public void keepVault(PluginCall call) {
        byte[] key = Base64.decode(call.getString("key", ""), Base64.DEFAULT);
        try {
            ask(call, finger(R.string.lock_keep, R.string.lock_stop), Lock.sealer(), (x) -> {
                Lock.keep(getContext(), x, key);
                call.resolve(now());
            });
        } catch (GeneralSecurityException | IOException | RuntimeException e) {
            call.reject("이 휴대폰에서는 지문으로 잠글 수 없습니다", e);
        }
    }

    /** 지문을 대면 열쇠를 돌려준다. 지문을 새로 등록해 못 쓰게 되었으면 key가 없다. */
    @PluginMethod
    public void openVault(PluginCall call) {
        try {
            Cipher c = Lock.opener(getContext());
            if (c == null) {
                call.resolve(new JSObject());
                return;
            }
            ask(call, finger(R.string.lock_note, R.string.lock_cancel), c, (x) ->
                call.resolve(new JSObject().put("key", Base64.encodeToString(Lock.open(getContext(), x), Base64.NO_WRAP))));
        } catch (GeneralSecurityException | IOException | RuntimeException e) {
            call.reject("지문으로 열지 못했습니다", e);
        }
    }

    @PluginMethod
    public void forgetVault(PluginCall call) {
        Lock.forget(getContext());
        call.resolve(now());
    }

    private BiometricPrompt.PromptInfo finger(int title, int cancel) {
        return new BiometricPrompt.PromptInfo.Builder().setTitle(getContext().getString(title)).setNegativeButtonText(getContext().getString(cancel))
            .setAllowedAuthenticators(Authenticators.BIOMETRIC_STRONG).setConfirmationRequired(false).build();
    }

    private void ask(PluginCall call, BiometricPrompt.PromptInfo info, Cipher x, Done done) {
        getActivity().runOnUiThread(() -> {
            // 앱을 여는 지문을 묻는 중에 또 물으면, 앞의 것의 답이 이쪽으로 온다
            if (((MainActivity) getActivity()).covered()) {
                call.reject("앱이 잠겨 있습니다", "cancel");
                return;
            }
            BiometricPrompt p = new BiometricPrompt(getActivity(), ContextCompat.getMainExecutor(getContext()), new BiometricPrompt.AuthenticationCallback() {
                @Override
                public void onAuthenticationSucceeded(@NonNull BiometricPrompt.AuthenticationResult r) {
                    try {
                        done.run(r.getCryptoObject() == null ? null : r.getCryptoObject().getCipher());
                    } catch (GeneralSecurityException | RuntimeException e) {
                        call.reject("지문으로 열지 못했습니다", e);
                    }
                }

                @Override
                public void onAuthenticationError(int code, @NonNull CharSequence said) {
                    boolean quit = code == BiometricPrompt.ERROR_USER_CANCELED || code == BiometricPrompt.ERROR_NEGATIVE_BUTTON || code == BiometricPrompt.ERROR_CANCELED;
                    call.reject(said.toString(), quit ? "cancel" : "error");
                }
            });
            if (x == null) p.authenticate(info);
            else p.authenticate(info, new BiometricPrompt.CryptoObject(x));
        });
    }
}
