package app.journal.personal;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;
import static org.robolectric.Shadows.shadowOf;

import android.app.Notification;
import android.app.NotificationManager;
import android.app.RemoteInput;
import android.content.Context;
import android.content.Intent;
import android.os.Bundle;
import androidx.test.core.app.ApplicationProvider;
import androidx.work.Configuration;
import androidx.work.WorkManager;
import java.text.SimpleDateFormat;
import java.util.ArrayList;
import java.util.Date;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.TimeZone;
import java.util.TreeMap;
import okhttp3.mockwebserver.Dispatcher;
import okhttp3.mockwebserver.MockResponse;
import okhttp3.mockwebserver.MockWebServer;
import okhttp3.mockwebserver.RecordedRequest;
import org.json.JSONArray;
import org.json.JSONObject;
import org.junit.After;
import org.junit.Before;
import org.junit.Test;
import org.junit.runner.RunWith;
import org.robolectric.RobolectricTestRunner;
import org.robolectric.annotation.Config;

@RunWith(RobolectricTestRunner.class)
@Config(sdk = 34)
public class HeardTest {
    private static final String CARD = "com.shcard.smartpay", SMS = "com.samsung.android.messaging", TALK = "com.kakao.talk";
    private Context c;
    private MockWebServer server;
    /** 드롭박스에 있는 파일. 이름은 소문자 */
    private final Map<String, String> files = new TreeMap<>();
    private final Map<String, String> modified = new TreeMap<>();
    private boolean down;
    private long now;

    @Before
    public void start() throws Exception {
        c = ApplicationProvider.getApplicationContext();
        shadowOf((android.app.Application) c).grantPermissions(android.Manifest.permission.POST_NOTIFICATIONS);
        if (!WorkManager.isInitialized()) WorkManager.initialize(c, new Configuration.Builder().build());
        TimeZone.setDefault(TimeZone.getTimeZone("Asia/Seoul"));
        server = new MockWebServer();
        server.setDispatcher(new Dispatcher() {
            @Override
            public MockResponse dispatch(RecordedRequest x) {
                try {
                    return reply(x);
                } catch (Throwable e) {
                    return new MockResponse().setResponseCode(500).setBody(e.toString());
                }
            }
        });
        server.start();
        Heard.pause = 1;
        SyncWorker.api = SyncWorker.content = "http://127.0.0.1:" + server.getPort();
        now = System.currentTimeMillis();
        device("phone");
    }

    @After
    public void stop() throws Exception {
        server.shutdown();
    }

    private synchronized MockResponse reply(RecordedRequest x) throws Exception {
        String path = x.getPath(), body = x.getBody().readUtf8();
        if (down) return new MockResponse().setResponseCode(503);
        if (path.endsWith("token")) return new MockResponse().setBody("{\"access_token\":\"A\",\"expires_in\":14400}");
        if (path.endsWith("list_folder")) {
            JSONArray e = new JSONArray();
            for (String k : files.keySet()) if (k.startsWith("/journal/heard/")) e.put(new JSONObject().put("name", k.substring(15)).put("server_modified", modified.get(k)));
            return e.length() == 0 ? new MockResponse().setResponseCode(409).setBody("{}") : new MockResponse().setBody(new JSONObject().put("entries", e).put("has_more", false).put("cursor", "c").toString());
        }
        if (path.endsWith("delete_batch")) {
            JSONArray e = new JSONObject(body).getJSONArray("entries");
            for (int i = 0; i < e.length(); i++) files.remove(e.getJSONObject(i).getString("path").toLowerCase(Locale.ROOT));
            return new MockResponse().setBody("{\".tag\":\"complete\"}");
        }
        JSONObject arg = new JSONObject(x.getHeader("Dropbox-API-Arg"));
        String at = arg.getString("path").toLowerCase(Locale.ROOT), had = files.get(at);
        if (path.endsWith("download")) return had == null ? new MockResponse().setResponseCode(409).setBody("{}") : new MockResponse().setHeader("Dropbox-API-Result", "{\"rev\":\"" + had.hashCode() + "\"}").setBody(had);
        Object mode = arg.get("mode");
        if (mode.equals("add") && had != null && !had.equals(body)) return new MockResponse().setResponseCode(409).setBody("{}");
        if (mode instanceof JSONObject && (had == null || !((JSONObject) mode).getString("update").equals("" + had.hashCode()))) return new MockResponse().setResponseCode(409).setBody("{}");
        files.put(at, body);
        modified.put(at, iso(System.currentTimeMillis()));
        return new MockResponse().setBody("{\"rev\":\"r\"}");
    }

    private static String iso(long t) {
        SimpleDateFormat f = new SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss'Z'", Locale.US);
        f.setTimeZone(TimeZone.getTimeZone("UTC"));
        return f.format(new Date(t));
    }

    /** 다른 기기인 것처럼 이 기기에 적어 둔 것을 비운다 */
    private void device(String name) throws Exception {
        c.getSharedPreferences("heard", Context.MODE_PRIVATE).edit().clear().putBoolean("on", true).commit();
        Learn.replaceAll(c, new JSONArray());
        c.getSystemService(NotificationManager.class).cancelAll();
        Reminders.prefs(c).edit().putString("appKey", "k").putString("refreshToken", "r").putString("device", name).commit();
    }

    private void hear(String app, String key, String title, String text, long at) {
        Heard.add(c, app, key, title, text, at, at + 500);
    }

    private List<JSONObject> notes() throws Exception {
        List<JSONObject> out = new ArrayList<>();
        for (Map.Entry<String, String> e : files.entrySet()) if (e.getKey().startsWith("/journal/notes/")) out.add(new JSONObject(e.getValue()));
        return out;
    }

    private static final long AT = 1798081800000L; // 2026-12-24 12:10 (한국)

    private static String read(String app, String title, String text) throws Exception {
        boolean money = Heard.kindOf("x", app).equals("money");
        if (!Money.firm(money, title, text)) return "사람";
        JSONObject l = Money.parse(app, money, title, text, AT);
        return l == null ? "아님" : l.getString("kind") + " " + l.get("amount") + l.optString("cur") + " [" + l.getString("shop") + "] " + l.getString("method") + " " + l.getString("date").substring(5) + " " + l.getString("time");
    }

    @Test
    public void 여러_모양의_결제_알림을_읽는다() throws Exception {
        String[][] cases = {
            {"메시지", "15447000", "[Web발신]\n신한카드(1234)승인 홍*동 5,000원(일시불)12/24 12:08 스타벅스강남 누적1,234,500원", "out 5000 [스타벅스강남] 신한카드 12-24 12:08"},
            {"메시지", "KB국민카드", "[Web발신]\nKB국민카드1234승인\n홍*동님\n23,400원 일시불\n12/24 11:58\n김밥천국 역삼점\n누적 456,000원", "out 23400 [김밥천국 역삼점] KB국민카드 12-24 11:58"},
            {"메시지", "15888900", "[Web발신]\n삼성카드1234승인 홍*동\n12,300원 일시불\n12/24 12:01 (주)이마트\n누적987,000원", "out 12300 [이마트] 삼성카드 12-24 12:01"},
            {"메시지", "현대카드", "[Web발신]\n현대카드 ZERO 승인\n홍*동\n8,900원 일시불\n12/24 12:05\nGS25역삼\n누적100,000원", "out 8900 [GS25역삼] 현대카드 12-24 12:05"},
            {"메시지", "신한카드", "[Web발신]\n신한카드(1234)승인취소 홍*동 5,000원 12/24 12:09 스타벅스강남", "cancel 5000 [스타벅스강남] 신한카드 12-24 12:09"},
            {"메시지", "15999999", "[Web발신]\n[KB]12/24 12:07\n123456**789\n홍길동\n체크카드출금\n5,000\n잔액1,234,567", "out 5000 [홍길동] KB 12-24 12:07"},
            {"메시지", "우리은행", "[Web발신]\n우리은행 12/24 12:03 *123456 입금 500,000원 김철수 잔액 1,500,000원", "아님"},
            {"KB스타뱅킹", "출금 30,000원", "홍길동님 12/24 12:02 123-45-***789 전자금융 이순신 출금 30,000원 잔액 70,000원", "아님"},
            {"토스", "10,000원 송금 완료", "홍길동님에게 10,000원을 보냈어요", "아님"},
            {"토스", "입금", "김영희님이 45,000원을 보냈어요", "아님"},
            {"신한 SOL페이", "신한카드 승인", "투썸플레이스 6,500원 승인 | 일시불", "out 6500 [투썸플레이스] 신한카드 12-24 12:10"},
            {"카카오페이", "결제 완료", "배달의민족에서 18,000원 결제했어요", "out 18000 [배달의민족] 카카오페이 12-24 12:10"},
            {"현대카드", "해외승인", "현대카드 해외승인 USD 12.99 12/24 12:04 NETFLIX.COM", "out 12.99USD [NETFLIX.COM] 현대카드 12-24 12:04"},
            {"현대카드", "", "결제 12,000원 할인 1,000원 가맹점: 올리브영 12/24 12:04", "out 12000 [올리브영] 현대카드 12-24 12:04"},
            {"메시지", "농협", "[Web발신]\n농협 출금50,000원\n12/24 11:20 302-****-1234-** 한국전력 잔액200,000원", "아님"},
            {"메시지", "롯데카드", "[Web발신]\n롯데카드 1234 홍*동님 45,600원 일시불 (주)쿠팡 12/24 12:06 누적 300,000원 승인", "out 45600 [쿠팡] 롯데카드 12-24 12:06"},
            {"카카오뱅크", "입금 1,000,000원", "홍길동님의 통장으로 (주)제이건설 급여 1,000,000원이 입금되었어요. 잔액 1,200,000원", "아님"},
            {"토스", "8,000원 결제 취소", "GS25에서 결제한 8,000원이 취소됐어요", "cancel 8000 [GS25] 토스 12-24 12:10"},
            {"네이버페이", "결제가 완료되었습니다", "무신사 39,000원 결제완료", "out 39000 [무신사] 네이버페이 12-24 12:10"},
            {"메시지", "하나카드", "[Web발신]\n하나카드(1234) 홍*동님 7,700원 사용 12/24 12:02 다이소", "out 7700 [다이소] 하나카드 12-24 12:02"},
            // 산 것이 아닌 것
            {"메시지", "신한은행", "[Web발신]\n신한은행 12/24 12:00 *123456 출금 543,210원 삼성카드대금 잔액 1,000원", "아님"},
            {"KB스타뱅킹", "출금", "12/24 12:02 ATM 현금 출금 100,000원 잔액 70,000원", "아님"},
            {"신한 SOL페이", "결제 예정 안내", "1월 14일 결제 예정 금액은 543,210원입니다", "아님"},
            {"현대카드", "승인 거절", "현대카드 승인거절 5,000원 12/24 12:04 한도초과", "아님"},
            {"네이버페이", "지금 결제하면", "최대 10,000원 받아 가세요", "아님"},
            {"토스", "송금 요청", "김영희님이 30,000원을 요청했어요", "아님"},
            {"삼성카드", "(광고) 이벤트", "50,000원 결제하고 5,000원 받으세요", "아님"},
            {"카카오톡", "김영희", "어제 밥값 12,000원 송금했어", "사람"},
            {"카카오톡", "박과장", "내일까지 견적서 1,200,000원으로 고쳐서 보내 주세요", "사람"}
        };
        StringBuilder wrong = new StringBuilder();
        for (String[] x : cases) {
            String got = read(x[0], x[1], x[2]);
            if (!got.equals(x[3])) wrong.append(x[2].replace('\n', '/')).append("\n   바람: ").append(x[3]).append("\n   결과: ").append(got).append('\n');
        }
        assertEquals("", wrong.toString());
    }

    @Test
    public void 결제는_보관한_메모로_가계부에_적는다() throws Exception {
        hear(CARD, "k1", "신한카드 승인", "신한카드(1234)승인 5,000원(일시불) 스타벅스 누적1,000원", now);
        assertTrue(Heard.run(c));
        JSONObject n = notes().get(0);
        assertEquals("스타벅스 5,000원", n.getString("title"));
        assertTrue(n.getBoolean("archived"));
        assertFalse(n.getBoolean("pinned"));
        assertEquals("스타벅스", n.getJSONObject("ledger").getString("shop"));
        assertFalse(n.getJSONObject("ledger").has("issuer"));
        assertEquals(CARD, n.getJSONObject("heard").getString("app"));
        // 화면 쪽 src/core/model.ts의 newNote와 같은 모양이어야 한다
        for (String k : "id title content text color pinned archived archivedAt trashed trashedAt folderId tags reminder snoozeAt firedAt locked enc attachments createdAt editedAt updatedAt".split(" ")) assertTrue(k, n.has(k));
        assertEquals("스타벅스 취소 5,000원", Heard.titleOf(new JSONObject().put("kind", "cancel").put("shop", "스타벅스").put("amount", 5000)));
    }

    @Test
    public void 같은_결제는_한_번만_적는다() throws Exception {
        String app = "신한카드(1234)승인 5,000원(일시불) 스타벅스", sms = "[Web발신]\n신한카드(1234)승인 홍*동 5,000원(일시불) 스타벅스강남 누적9,000원";
        hear(CARD, "k1", "신한카드", app, now);
        hear(CARD, "k1", "신한카드", app, now); // 다시 띄운 것
        hear(SMS, "s1", "15447000", sms, now + 20_000);
        Heard.run(c);
        assertEquals(1, notes().size());
        // 태블릿에도 두 알림이 다 왔다. 앱은 세 시간 뒤에야 켜졌다.
        device("tablet");
        hear(SMS, "s1", "15447000", sms, now + 25_000);
        hear(CARD, "k1", "신한카드", app, now + 3 * 3_600_000L);
        Heard.run(c);
        assertEquals(1, notes().size());
    }

    @Test
    public void 정말로_두_번_쓴_것은_두_번_적는다() throws Exception {
        String bus = "신한카드(1234)승인 1,500원 버스";
        hear(CARD, "k1", "신한카드", bus, now);
        hear(CARD, "k2", "신한카드", bus, now + 120_000);
        Heard.run(c);
        assertEquals(2, notes().size());
        device("tablet");
        hear(CARD, "k1", "신한카드", bus, now);
        hear(CARD, "k2", "신한카드", bus, now + 120_000);
        Heard.run(c);
        assertEquals(2, notes().size());
        // 다른 카드로 같은 금액을 쓴 것도 따로 적는다
        hear("com.hyundaicard.appcard", "h1", "현대카드", "현대카드 승인 1,500원 버스", now + 60_000);
        Heard.run(c);
        assertEquals(3, notes().size());
    }

    @Test
    public void 가게_이름은_나중_알림에서_채운다() throws Exception {
        hear("com.kakaobank.channel", "b1", "카카오뱅크", "체크카드 결제 7,000원 잔액 90,000원", now);
        Heard.run(c);
        assertEquals("지출 7,000원", notes().get(0).getString("title"));
        hear("com.samsung.android.spay", "p1", "삼성페이", "결제 7,000원 이디야커피", now + 30_000);
        Heard.run(c);
        assertEquals(1, notes().size());
        assertEquals("이디야커피 7,000원", notes().get(0).getString("title"));
    }

    @Test
    public void 결제가_아닌_알림은_아무것도_남기지_않는다() throws Exception {
        hear(TALK, "t1", "박과장", "내일 오전까지 2층 도면 보내 주세요", now);
        hear(TALK, "t2", "김철수", "점심값 12,000원 카드로 결제했어", now);
        hear(SMS, "s1", "신한은행", "[Web발신]\n[신한은행] 대출이자 123,000원 연체 중입니다", now);
        hear(CARD, "k1", "이번 주 소식", "새로운 카드가 나왔습니다", now);
        assertTrue(Heard.run(c));
        assertEquals(0, notes().size());
        // 보지 않은 알림의 글이 기기에 남지 않는다
        assertFalse(c.getSharedPreferences("heard", Context.MODE_PRIVATE).getAll().toString().contains("도면"));
    }

    @Test
    public void 예전_판에서_받아_둔_API_키와_메시지를_지운다() throws Exception {
        JSONArray q = new JSONArray().put(new JSONObject().put("id", "1").put("do", "ask").put("text", "도면 보내 주세요"));
        c.getSharedPreferences("heard", Context.MODE_PRIVATE).edit().putString("key", "sk-test").putString("error", "x").putString("queue", q.toString()).commit();
        Heard.kick(c);
        String left = c.getSharedPreferences("heard", Context.MODE_PRIVATE).getAll().toString();
        assertFalse(left, left.contains("sk-test") || left.contains("도면") || left.contains("error"));
    }

    private Notification prompt(String note) {
        for (android.service.notification.StatusBarNotification n : c.getSystemService(NotificationManager.class).getActiveNotifications()) if (("bought:" + note).equals(n.getTag())) return n.getNotification();
        return null;
    }

    private static String title(Notification n) {
        return n.extras.getString(Notification.EXTRA_TITLE);
    }

    /** 알림에서 물품을 적거나 단추를 누른다 */
    private void answer(Notification n, int button, String typed) throws Exception {
        Intent i = new Intent(shadowOf(n.actions[button].actionIntent).getSavedIntent());
        if (typed != null) {
            Bundle b = new Bundle();
            b.putCharSequence("item", typed);
            RemoteInput.addResultsToIntent(n.actions[button].getRemoteInputs(), i, b);
        }
        new ActionReceiver().onReceive(c, i);
    }

    @Test
    public void 결제하면_산_물품을_묻고_적은_것을_다음에_채운다() throws Exception {
        hear(CARD, "k1", "신한카드", "신한카드(1234)승인 4,500원 스타벅스", now);
        Heard.run(c);
        String id = notes().get(0).getString("id");
        Notification n = prompt(id);
        assertEquals("스타벅스 4,500원", title(n));
        assertEquals(1, n.actions.length);
        answer(n, 0, " 아메리카노 ");
        assertEquals("아메리카노, 적었습니다", prompt(id).extras.getString(Notification.EXTRA_TEXT));
        Heard.run(c);
        assertEquals("아메리카노", notes().get(0).getJSONObject("ledger").getString("item"));

        // 같은 곳에서 같은 금액이면 묻지 않는다
        hear(CARD, "k2", "신한카드", "신한카드(1234)승인 4,500원 스타벅스", now + 1_500_000);
        Heard.run(c);
        assertEquals(2, notes().size());
        assertEquals(1, c.getSystemService(NotificationManager.class).getActiveNotifications().length);
        // 금액이 다르면 전에 산 것을 단추로 내놓는다
        hear(CARD, "k3", "신한카드", "신한카드(1234)승인 6,500원 스타벅스", now + 1_600_000);
        Heard.run(c);
        String other = null;
        for (JSONObject x : notes()) if (x.getJSONObject("ledger").getInt("amount") == 6500) other = x.getString("id");
        assertEquals("아메리카노", prompt(other).actions[1].title.toString());
        answer(prompt(other), 1, null);
        Heard.run(c);
        for (JSONObject x : notes()) if (x.getString("id").equals(other)) assertEquals("아메리카노", x.getJSONObject("ledger").getString("item"));
    }

    @Test
    public void 고쳐_적은_거래처_이름으로_적는다() throws Exception {
        Learn.replaceAll(c, new JSONArray().put(new JSONObject().put("id", "a").put("at", "2026-12-01 09:00").put("edited", 1).put("kind", "out").put("amount", 1).put("shop", "배달의민족").put("read", "우아한형제들")));
        hear(CARD, "k1", "신한카드", "신한카드(1234)승인 18,000원 (주)우아한형제들", now);
        Heard.run(c);
        JSONObject n = notes().get(0);
        assertEquals("배달의민족 18,000원", n.getString("title"));
        assertEquals("배달의민족", n.getJSONObject("ledger").getString("shop"));
        assertEquals("우아한형제들", n.getJSONObject("ledger").getString("read"));
    }

    @Test
    public void 다른_곳에서_적었거나_끄면_묻지_않는다() throws Exception {
        hear(CARD, "k1", "신한카드", "신한카드(1234)승인 4,500원 스타벅스", now);
        Heard.run(c);
        JSONObject n = notes().get(0);
        String id = n.getString("id");
        // 같은 결제의 문자가 늦게 와도 두 번 묻지 않는다
        hear(SMS, "s1", "신한카드", "[Web발신]\n신한카드(1234)승인 4,500원", now + 5000);
        Heard.run(c);
        assertEquals("스타벅스 4,500원", title(prompt(id)));
        assertEquals(1, notes().size());
        n.getJSONObject("ledger").put("item", "라떼");
        Bought.note(c, id, n);
        assertNull(prompt(id));
        Heard.set(c, null, false, null, null);
        hear(CARD, "k2", "신한카드", "신한카드(1234)승인 9,900원 다이소", now);
        Heard.run(c);
        assertEquals(2, notes().size());
        assertEquals(0, c.getSystemService(NotificationManager.class).getActiveNotifications().length);
    }

    @Test
    public void 태블릿에서도_같은_내역에_물품을_적는다() throws Exception {
        String app = "신한카드(1234)승인 4,500원 스타벅스";
        hear(CARD, "k1", "신한카드", app, now);
        Heard.run(c);
        String id = notes().get(0).getString("id");
        device("tablet");
        hear(CARD, "k1", "신한카드", app, now + 2000);
        Heard.run(c);
        answer(prompt(id), 0, "라떼");
        // 그 사이 끊겨도 잃지 않는다
        down = true;
        assertFalse(Heard.run(c));
        down = false;
        Heard.run(c);
        assertEquals(1, notes().size());
        assertEquals("라떼", notes().get(0).getJSONObject("ledger").getString("item"));
    }

    @Test
    public void 화면_쪽과_같은_규칙으로_배운다() throws Exception {
        JSONArray cases = new JSONArray(new String(java.nio.file.Files.readAllBytes(java.nio.file.Paths.get("../../test/fixtures/learn.json")), java.nio.charset.StandardCharsets.UTF_8));
        assertTrue(cases.length() > 15);
        for (int i = 0; i < cases.length(); i++) {
            JSONObject x = cases.getJSONObject(i), want = x.getJSONObject("want");
            Learn.Filled f = Learn.fill(x.getJSONArray("known"), x.getJSONObject("ask"));
            assertEquals(x.getString("name"), want.getString("shop") + "|" + want.getString("item") + "|" + want.getJSONArray("picks"), f.shop + "|" + f.item + "|" + new JSONArray(f.picks));
        }
    }

    @Test
    public void 끊기면_이어서_하고_잃지_않는다() throws Exception {
        hear(CARD, "k1", "신한카드", "신한카드(1234)승인 5,000원 스타벅스", now);
        down = true;
        assertFalse(Heard.run(c));
        down = false;
        assertTrue(Heard.run(c));
        assertEquals(1, notes().size());
        // 이름만 올리고 메모를 올리기 전에 꺼졌다
        hear(CARD, "k9", "신한카드", "신한카드(1234)승인 9,000원 다이소", now);
        String queue = c.getSharedPreferences("heard", Context.MODE_PRIVATE).getString("queue", "");
        Heard.run(c);
        for (String k : new ArrayList<>(files.keySet())) if (files.get(k).contains("다이소")) files.remove(k);
        c.getSharedPreferences("heard", Context.MODE_PRIVATE).edit().putString("queue", queue).commit();
        Heard.run(c);
        assertEquals(2, notes().size());
    }

    @Test
    public void 끄거나_고르지_않은_앱은_듣지_않는다() throws Exception {
        assertEquals("other", Heard.kindOf("com.facebook.katana", "페이스북"));
        assertEquals("money", Heard.kindOf("viva.republica.toss", "토스"));
        String text = "신한카드(1234)승인 5,000원 스타벅스";
        hear("com.facebook.katana", "f1", "신한카드", text, now);
        Heard.set(c, null, null, CARD, false);
        hear(CARD, "k1", "신한카드", text, now);
        assertTrue(Heard.run(c));
        assertEquals(0, notes().size());
        Heard.set(c, null, null, CARD, true);
        hear(CARD, "k1", "신한카드", text, now);
        Heard.run(c);
        assertEquals(1, notes().size());
        Heard.set(c, false, null, null, null);
        assertFalse(Heard.on(c));
    }

    @Test
    public void 다_쓴_이름은_며칠_뒤_지운다() throws Exception {
        files.put("/journal/heard/t-old.json", "{}");
        modified.put("/journal/heard/t-old.json", iso(now - 10 * 86_400_000L));
        files.put("/journal/heard/t-new.json", "{}");
        modified.put("/journal/heard/t-new.json", iso(now));
        Heard.run(c);
        assertFalse(files.containsKey("/journal/heard/t-old.json"));
        assertTrue(files.containsKey("/journal/heard/t-new.json"));
    }
}
