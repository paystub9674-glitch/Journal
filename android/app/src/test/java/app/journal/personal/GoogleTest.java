package app.journal.personal;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

import com.getcapacitor.JSObject;
import com.getcapacitor.PluginCall;
import com.google.android.gms.auth.api.identity.AuthorizationRequest;
import com.google.android.gms.auth.api.identity.AuthorizationResult;
import com.google.android.gms.common.api.ApiException;
import com.google.android.gms.common.api.CommonStatusCodes;
import com.google.android.gms.common.api.Status;
import java.util.Arrays;
import java.util.Collections;
import java.util.List;
import org.junit.Test;
import org.junit.runner.RunWith;
import org.robolectric.RobolectricTestRunner;
import org.robolectric.annotation.Config;

@RunWith(RobolectricTestRunner.class)
@Config(sdk = 34)
public class GoogleTest {
    private static class Call extends PluginCall {
        JSObject got;
        String code;
        String said;

        Call() {
            super(null, "Google", "1", "token", new JSObject());
        }

        @Override
        public void resolve(JSObject o) {
            got = o;
        }

        @Override
        public void reject(String msg, String code) {
            this.code = code;
            said = msg;
        }

        @Override
        public void reject(String msg, String code, Exception e) {
            reject(msg, code);
        }
    }

    private static Call failed(int status) {
        Call c = new Call();
        GooglePlugin.fail(c, new ApiException(new Status(status)));
        return c;
    }

    private static Call given(String token, List<String> scopes) {
        Call c = new Call();
        GooglePlugin.give(c, new AuthorizationResult(null, token, null, scopes, null, null));
        return c;
    }

    @Test
    public void Journal이_만든_파일만_보는_권한을_묻는다() {
        AuthorizationRequest r = GooglePlugin.request(false);
        assertEquals(1, r.getRequestedScopes().size());
        assertEquals("https://www.googleapis.com/auth/drive.file", r.getRequestedScopes().get(0).getScopeUri());
        assertTrue("서버에 남는 열쇠는 받지 않는다", !r.isOfflineAccessRequested());
    }

    @Test
    public void 허용한_권한이_맞을_때만_열쇠를_준다() {
        assertEquals("t", given("t", Arrays.asList("openid", GooglePlugin.SCOPE)).got.getString("token"));
        assertEquals("login", given("t", Collections.singletonList("openid")).code);
        Call none = given(null, Collections.singletonList(GooglePlugin.SCOPE));
        assertNull(none.got);
        assertEquals("login", none.code);
    }

    @Test
    public void 까닭을_나누어_알린다() {
        assertEquals("cancel", failed(CommonStatusCodes.CANCELED).code);
        assertEquals("setup", failed(CommonStatusCodes.DEVELOPER_ERROR).code);
        assertTrue(failed(CommonStatusCodes.DEVELOPER_ERROR).said.contains("SHA-1"));
        assertEquals("login", failed(CommonStatusCodes.NETWORK_ERROR).code);
        assertEquals("login", failed(CommonStatusCodes.INTERNAL_ERROR).code);
    }
}
