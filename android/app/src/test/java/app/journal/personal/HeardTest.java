package app.journal.personal;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

import android.content.Context;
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
    private final List<JSONObject> asked = new ArrayList<>();
    private String answer = "{\"notes\":[]}";
    private int answerCode = 200;
    private boolean down;
    private long now;

    @Before
    public void start() throws Exception {
        c = ApplicationProvider.getApplicationContext();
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
        Heard.api = SyncWorker.api = SyncWorker.content = "http://127.0.0.1:" + server.getPort();
        now = System.currentTimeMillis();
        device("phone");
    }

    @After
    public void stop() throws Exception {
        server.shutdown();
    }

    private synchronized MockResponse reply(RecordedRequest x) throws Exception {
        String path = x.getPath(), body = x.getBody().readUtf8();
        if (path.equals("/v1/messages")) {
            assertEquals("sk-test", x.getHeader("x-api-key"));
            asked.add(new JSONObject(body));
            return new MockResponse().setResponseCode(answerCode).setBody(answerCode != 200 ? "{\"error\":{\"message\":\"no\"}}"
                : new JSONObject().put("stop_reason", "end_turn").put("content", new JSONArray().put(new JSONObject().put("type", "thinking").put("thinking", "")).put(new JSONObject().put("type", "text").put("text", answer))).toString());
        }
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
        c.getSharedPreferences("heard", Context.MODE_PRIVATE).edit().clear().putBoolean("on", true).putString("key", "sk-test").commit();
        Reminders.prefs(c).edit().putString("appKey", "k").putString("refreshToken", "r").putString("device", name).commit();
    }

    private void hear(String app, String key, String title, String text, long at) {
        Heard.add(c, app, key, title, "", text, at, at + 500);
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
        return l == null ? "아님" : l.getString("kind") + " " + l.get("amount") + l.optString("cur") + " [" + l.getString("shop") + "] " + l.getString("method") + " " + l.getString("date").substring(5) + " " + l.getString("time") + (l.has("transfer") ? " 이체" : "");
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
            {"메시지", "우리은행", "[Web발신]\n우리은행 12/24 12:03 *123456 입금 500,000원 김철수 잔액 1,500,000원", "in 500000 [김철수] 우리은행 12-24 12:03 이체"},
            {"KB스타뱅킹", "출금 30,000원", "홍길동님 12/24 12:02 123-45-***789 전자금융 이순신 출금 30,000원 잔액 70,000원", "out 30000 [이순신] KB스타뱅킹 12-24 12:02 이체"},
            {"토스", "10,000원 송금 완료", "홍길동님에게 10,000원을 보냈어요", "out 10000 [홍길동] 토스 12-24 12:10 이체"},
            {"토스", "입금", "김영희님이 45,000원을 보냈어요", "in 45000 [김영희] 토스 12-24 12:10 이체"},
            {"신한 SOL페이", "신한카드 승인", "투썸플레이스 6,500원 승인 | 일시불", "out 6500 [투썸플레이스] 신한카드 12-24 12:10"},
            {"카카오페이", "결제 완료", "배달의민족에서 18,000원 결제했어요", "out 18000 [배달의민족] 카카오페이 12-24 12:10"},
            {"현대카드", "해외승인", "현대카드 해외승인 USD 12.99 12/24 12:04 NETFLIX.COM", "out 12.99USD [NETFLIX.COM] 현대카드 12-24 12:04"},
            {"현대카드", "", "결제 12,000원 할인 1,000원 가맹점: 올리브영 12/24 12:04", "out 12000 [올리브영] 현대카드 12-24 12:04"},
            {"메시지", "농협", "[Web발신]\n농협 출금50,000원\n12/24 11:20 302-****-1234-** 한국전력 잔액200,000원", "out 50000 [한국전력] 농협 12-24 11:20 이체"},
            {"메시지", "롯데카드", "[Web발신]\n롯데카드 1234 홍*동님 45,600원 일시불 (주)쿠팡 12/24 12:06 누적 300,000원 승인", "out 45600 [쿠팡] 롯데카드 12-24 12:06"},
            {"카카오뱅크", "입금 1,000,000원", "홍길동님의 통장으로 (주)제이건설 급여 1,000,000원이 입금되었어요. 잔액 1,200,000원", "in 1000000 [제이건설 급여] 카카오뱅크 12-24 12:10 이체"},
            // 거래가 아닌 것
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
    public void 결제는_가계부에_적고_Claude에_보내지_않는다() throws Exception {
        hear(CARD, "k1", "신한카드 승인", "신한카드(1234)승인 5,000원(일시불) 스타벅스 누적1,000원", now);
        assertTrue(Heard.run(c, true));
        JSONObject n = notes().get(0);
        assertEquals("스타벅스 5,000원", n.getString("title"));
        assertTrue(n.getBoolean("archived"));
        assertFalse(n.getBoolean("pinned"));
        assertEquals("스타벅스", n.getJSONObject("ledger").getString("shop"));
        assertFalse(n.getJSONObject("ledger").has("issuer"));
        assertEquals(CARD, n.getJSONObject("heard").getString("app"));
        // 화면 쪽 src/core/model.ts의 newNote와 같은 모양이어야 한다
        for (String k : "id title content text color pinned archived archivedAt trashed trashedAt folderId tags reminder snoozeAt firedAt locked enc attachments createdAt editedAt updatedAt".split(" ")) assertTrue(k, n.has(k));
        assertEquals(0, asked.size());
        assertEquals("스타벅스 취소 5,000원", Heard.titleOf(new JSONObject().put("kind", "cancel").put("shop", "스타벅스").put("amount", 5000)));
    }

    @Test
    public void 같은_결제는_한_번만_적는다() throws Exception {
        String app = "신한카드(1234)승인 5,000원(일시불) 스타벅스", sms = "[Web발신]\n신한카드(1234)승인 홍*동 5,000원(일시불) 스타벅스강남 누적9,000원";
        hear(CARD, "k1", "신한카드", app, now);
        hear(CARD, "k1", "신한카드", app, now); // 다시 띄운 것
        hear(SMS, "s1", "15447000", sms, now + 20_000);
        Heard.run(c, false);
        assertEquals(1, notes().size());
        // 태블릿에도 두 알림이 다 왔다. 앱은 세 시간 뒤에야 켜졌다.
        device("tablet");
        hear(SMS, "s1", "15447000", sms, now + 25_000);
        hear(CARD, "k1", "신한카드", app, now + 3 * 3_600_000L);
        Heard.run(c, false);
        assertEquals(1, notes().size());
    }

    @Test
    public void 정말로_두_번_쓴_것은_두_번_적는다() throws Exception {
        String bus = "신한카드(1234)승인 1,500원 버스";
        hear(CARD, "k1", "신한카드", bus, now);
        hear(CARD, "k2", "신한카드", bus, now + 120_000);
        Heard.run(c, false);
        assertEquals(2, notes().size());
        device("tablet");
        hear(CARD, "k1", "신한카드", bus, now);
        hear(CARD, "k2", "신한카드", bus, now + 120_000);
        Heard.run(c, false);
        assertEquals(2, notes().size());
        // 다른 카드로 같은 금액을 쓴 것도 따로 적는다
        hear("com.hyundaicard.appcard", "h1", "현대카드", "현대카드 승인 1,500원 버스", now + 60_000);
        Heard.run(c, false);
        assertEquals(3, notes().size());
    }

    @Test
    public void 가게_이름은_나중_알림에서_채운다() throws Exception {
        hear("com.kakaobank.channel", "b1", "카카오뱅크", "출금 7,000원 잔액 90,000원", now);
        Heard.run(c, false);
        assertEquals("지출 7,000원", notes().get(0).getString("title"));
        hear("com.samsung.android.spay", "p1", "삼성페이", "결제 7,000원 이디야커피", now + 30_000);
        Heard.run(c, false);
        assertEquals(1, notes().size());
        assertEquals("이디야커피 7,000원", notes().get(0).getString("title"));
    }

    @Test
    public void 부탁은_Claude가_골라_고정하지_않고_Inbox에_남긴다() throws Exception {
        hear(TALK, "t1", "박과장", "수고 많으십니다", now);
        hear(TALK, "t1", "박과장", "내일 오전까지 2층 도면 보내 주세요", now + 5_000);
        hear(TALK, "t2", "친구", "ㅋㅋㅋㅋ", now + 6_000);
        hear(TALK, "t3", "김철수", "인증번호는 123456입니다", now + 7_000);
        answer = "{\"notes\":[{\"from\":[2,1],\"kind\":\"부탁\",\"title\":\"내일 오전까지 2층 도면 보내기\"}]}";
        assertTrue(Heard.run(c, true));
        assertEquals(1, asked.size());
        JSONObject q = asked.get(0);
        assertEquals("claude-haiku-5-5", q.getString("model"));
        assertFalse(q.has("temperature"));
        String said = q.getJSONArray("messages").getJSONObject(0).getString("content");
        assertTrue(said.contains("2층 도면") && !said.contains("123456") && !said.contains("ㅋㅋ"));
        JSONObject n = notes().get(0);
        assertEquals("내일 오전까지 2층 도면 보내기", n.getString("title"));
        assertEquals("수고 많으십니다\n내일 오전까지 2층 도면 보내 주세요\n박과장", n.getString("text"));
        assertFalse(n.getBoolean("pinned") || n.getBoolean("archived"));
        assertTrue(n.isNull("folderId"));
        // 태블릿은 다르게 묶었지만 겹치는 글을 이미 맡은 기기가 있다
        device("tablet");
        hear(TALK, "t1", "박과장", "내일 오전까지 2층 도면 보내 주세요", now + 9_000);
        answer = "{\"notes\":[{\"from\":[1],\"kind\":\"부탁\",\"title\":\"2층 도면 보내기\"}]}";
        Heard.run(c, true);
        assertEquals(1, notes().size());
    }

    @Test
    public void 금융사의_안내는_Claude에_보내지_않고_Inbox에_남긴다() throws Exception {
        hear(SMS, "s1", "신한은행", "[Web발신]\n[신한은행] 대출이자 123,000원 연체 중입니다. 잔액을 확인해 주세요", now);
        hear(SMS, "s2", "15778000", "[Web발신]\n[신한은행] 고객님의 대출 심사 서류를 확인해 주세요", now);
        hear(TALK, "t5", "카카오뱅크", "신용점수가 바뀌었습니다. 확인해 보세요", now);
        hear(CARD, "k1", "이번 주 소식", "새로운 카드가 나왔습니다", now);
        Heard.run(c, true);
        assertEquals(0, asked.size());
        assertEquals(1, notes().size());
        assertFalse(notes().get(0).getBoolean("archived"));
        assertFalse(notes().get(0).has("ledger"));
    }

    @Test
    public void 끊기면_이어서_하고_잃지_않는다() throws Exception {
        hear(CARD, "k1", "신한카드", "신한카드(1234)승인 5,000원 스타벅스", now);
        down = true;
        assertFalse(Heard.run(c, false));
        down = false;
        assertTrue(Heard.run(c, false));
        assertEquals(1, notes().size());
        // 이름만 올리고 노트를 올리기 전에 꺼졌다
        hear(CARD, "k9", "신한카드", "신한카드(1234)승인 9,000원 다이소", now);
        String queue = c.getSharedPreferences("heard", Context.MODE_PRIVATE).getString("queue", "");
        Heard.run(c, false);
        for (String k : new ArrayList<>(files.keySet())) if (files.get(k).contains("다이소")) files.remove(k);
        c.getSharedPreferences("heard", Context.MODE_PRIVATE).edit().putString("queue", queue).commit();
        Heard.run(c, false);
        assertEquals(2, notes().size());
    }

    @Test
    public void 키가_틀리면_알리고_새_키를_기다린다() throws Exception {
        hear(TALK, "t1", "박과장", "도면 확인 부탁드립니다", now);
        answerCode = 401;
        assertTrue(Heard.run(c, true));
        assertTrue(Heard.state(c).getString("error").contains("키가 맞지 않습니다"));
        assertTrue(Heard.run(c, true));
        assertEquals(1, asked.size());
        answerCode = 200;
        answer = "{\"notes\":[{\"from\":[1],\"kind\":\"부탁\",\"title\":\"도면 확인하기\"}]}";
        Heard.set(c, null, "sk-test", null, null);
        Heard.run(c, true);
        assertEquals(1, notes().size());
        assertEquals("", Heard.state(c).getString("error"));
        assertFalse(Heard.state(c).toString().contains("sk-test"));
    }

    @Test
    public void 끄거나_고르지_않은_앱은_듣지_않는다() throws Exception {
        assertEquals("other", Heard.kindOf("com.facebook.katana", "페이스북"));
        assertEquals("money", Heard.kindOf("viva.republica.toss", "토스"));
        hear("com.facebook.katana", "f1", "페이스북", "확인 부탁드립니다", now);
        Heard.set(c, null, null, TALK, false);
        hear(TALK, "t1", "박과장", "도면 확인 부탁드립니다", now);
        assertTrue(Heard.run(c, true));
        assertEquals(0, asked.size());
        Heard.set(c, false, null, null, null);
        assertFalse(Heard.on(c));
        assertNull(c.getSharedPreferences("heard", Context.MODE_PRIVATE).getString("queue", null));
    }

    @Test
    public void 다_쓴_이름은_며칠_뒤_지운다() throws Exception {
        files.put("/journal/heard/t-old.json", "{}");
        modified.put("/journal/heard/t-old.json", iso(now - 10 * 86_400_000L));
        files.put("/journal/heard/t-new.json", "{}");
        modified.put("/journal/heard/t-new.json", iso(now));
        Heard.run(c, false);
        assertFalse(files.containsKey("/journal/heard/t-old.json"));
        assertTrue(files.containsKey("/journal/heard/t-new.json"));
    }
}
