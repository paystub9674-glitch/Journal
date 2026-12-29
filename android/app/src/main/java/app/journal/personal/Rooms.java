package app.journal.personal;

import android.content.Context;
import android.util.Base64;
import java.io.IOException;
import org.json.JSONException;
import org.json.JSONObject;

/**
 * 1차 로그인한 화면이 몇 시간마다 끊기지 않게, 앱이 닫혀 있어도 새 연결을 넣어 준다.
 * src/core/room/pass.ts의 keepPass와 똑같이 한다. 한쪽을 고치면 다른 쪽도 고친다.
 */
final class Rooms {
    private static final String ROOM = "/journal/room2.json", LINK = "/journal/link.json", PASS = "/journal/pass.json";
    /** 이만큼 지나면 새것으로 바꿔 둔다. 드롭박스의 짧은 연결은 네 시간쯤 간다 */
    private static final long EACH = 60 * 60_000L;

    private Rooms() {}

    /** 여기서 잘못되어도 알림을 받는 일은 이어서 한다. 15분 뒤에 다시 한다 */
    static void keep(Context c, SyncWorker.Box box) {
        try {
            keep(box, System.currentTimeMillis());
        } catch (IOException e) {
            // 인터넷이 끊겼거나, 덜 올라간 파일이다
        } catch (JSONException | RuntimeException e) {
            Faults.keep(c, "화면 뒤에서 다른 화면의 연결 이어 주기", e);
        }
    }

    private static void keep(SyncWorker.Box box, long now) throws IOException, JSONException {
        if (box.safe == null) return;
        JSONObject rooms = read(box, ROOM);
        JSONObject room = rooms == null ? null : rooms.optJSONObject("now");
        // 끝나는 때를 넘겨 이어 주지 않는다
        if (room == null || now >= room.getLong("until")) return;
        SyncWorker.Box far = new SyncWorker.Box(box.token, new Safe(box.safe.root + "/rooms/" + room.getString("id"), Base64.decode(room.getString("raw"), Base64.DEFAULT)));
        JSONObject had = read(far, PASS);
        // 없으면 그 방은 만드는 중이거나 치우는 중이다
        if (had == null || now - had.optLong("at") < EACH || had.getLong("until") >= room.getLong("until")) return;
        JSONObject app = read(box, LINK);
        JSONObject t = app == null ? null : SyncWorker.token(app.getString("appKey"), app.getString("refreshToken"));
        if (t == null) return;
        JSONObject pass = new JSONObject()
            .put("token", t.getString("access_token"))
            .put("until", now + (t.optLong("expires_in", 3600) - 300) * 1000)
            .put("at", now);
        SyncWorker.upload(far, PASS, "overwrite", pass.toString()).check();
    }

    private static JSONObject read(SyncWorker.Box box, String path) throws IOException, JSONException {
        SyncWorker.Reply r = SyncWorker.download(box, path);
        if (r.code == 409) return null;
        r.check();
        return new JSONObject(r.body);
    }
}
