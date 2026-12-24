package app.journal.personal;

import java.util.Calendar;
import java.util.Locale;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import org.json.JSONException;
import org.json.JSONObject;

/** 카드 결제, 이체, 입출금 알림의 글을 규칙으로 읽는다. 이 글은 휴대폰 밖의 어떤 곳에도 물어보지 않는다. */
final class Money {
    private static final String WON = "(?<![\\d,.])(\\d{1,3}(?:,\\d{3})+|\\d+)";
    private static final Pattern AMOUNT = Pattern.compile(WON + "\\s*원|(?:₩|\\\\|KRW)\\s*(\\d{1,3}(?:,\\d{3})+|\\d+)");
    /** 은행 문자에는 '원'이 없는 것이 많다: 출금 5,000 잔액 12,345 */
    private static final Pattern BARE = Pattern.compile("(?:승인|출금|입금|이체|결제|송금|인출|취소)\\s*:?\\s*(\\d{1,3}(?:,\\d{3})+|\\d{3,9})(?![\\d,/:*.\\-])");
    private static final Pattern FOREIGN = Pattern.compile("(?:(USD|EUR|JPY|CNY|GBP|HKD|TWD|THB|VND|SGD|AUD|CAD|CHF|PHP|US\\$|\\$|€|¥|£)\\s?(\\d[\\d,]*(?:\\.\\d+)?))|(?:(\\d[\\d,]*(?:\\.\\d+)?)\\s?(USD|EUR|JPY|CNY|GBP|HKD|TWD|THB|VND|SGD|AUD|CAD|CHF|PHP|달러|유로|엔|위안))");
    private static final String REST = "잔액|잔고|누적|한도|가능\\s*(?:금액|액)?|잔여|포인트|적립(?:\\s*예정)?|할인|캐시백|수수료|합계|총액?|당월|이번\\s*달|월";
    /** 쓴 돈이 아니라 잔액이나 누적 금액 앞에 붙는 말 */
    private static final Pattern NOT_THIS = Pattern.compile("(?:" + REST + ")\\s*[:：]?\\s*[-(]?\\s*$");
    private static final Pattern NOT_THIS_AFTER = Pattern.compile("^\\s*(?:할인|적립|캐시백|쿠폰|누적|상당|이상|이하)");
    private static final Pattern VERB = Pattern.compile("승인|결제|사용|출금|입금|이체|송금|인출|취소|환불|보냈|보냄|받았|받음|납부\\s*완료|납부되|충전|환급");
    private static final Pattern WHEN = Pattern.compile("(?:(20\\d\\d)[./-])?(\\d{1,2})(?:[./-]|월\\s*)(\\d{1,2})일?\\s*(?:\\(?[월화수목금토일]\\)?)?[\\s,]*(?:(오전|오후)\\s*)?(\\d{1,2}):(\\d{2})(?::\\d{2})?");
    /** 거래가 끝났다는 알림이 아니다 */
    private static final Pattern NOT_DONE = Pattern.compile("예정|청구|명세서|거절|실패|한도\\s*초과|잔액\\s*부족|요청|승인\\s*불가|결제\\s*불가");
    private static final Pattern TALKING = Pattern.compile("이벤트|응모|당첨|쿠폰|혜택|최대|받으세요|받아\\s*가|하세요|보세요|드려요|드립니다|드릴게요|주세요|주시기|놓치|마감|안내\\s*드|납부\\s*(?:기한|안내|하실)");
    private static final Pattern CANCEL = Pattern.compile("(?:취소|환불)(?!\\s*(?:하|문의|가능|시[ \\n]|방법|수수료|불가))");
    static final Pattern AD = Pattern.compile("\\(\\s*광고\\s*\\)|\\[\\s*광고\\s*\\]|무료\\s*수신\\s*거부|수신\\s*거부");
    static final Pattern CODE = Pattern.compile("인증\\s*(?:번호|코드)|보안\\s*(?:코드|문자)|확인\\s*코드|일회용|비밀번호는|OTP|(?i:verification code|security code|passcode|one[- ]time)");
    /** 놓치면 곤란한 금융 안내 */
    private static final Pattern NOTICE = Pattern.compile("연체|미납|만기|납부\\s*기한|(?:결제|출금|이체|납부)\\s*예정|잔액\\s*부족|(?:결제|출금|이체|승인)\\s*(?:실패|거절)|승인거절|한도\\s*초과|이용\\s*정지|거래\\s*정지|해외\\s*(?:로그인|접속)|새로운\\s*기기");
    private static final Pattern FIRM = Pattern.compile("카드|은행|뱅크|뱅킹|증권|저축|캐피탈|보험|금고|신협|우체국|페이(?![스지])|토스(?!트)|(?i:pay\\b|bank|card)");
    private static final Pattern FORMAL = Pattern.compile("승인|출금|입금|잔액|누적|일시불|이체|\\[Web발신\\]");

    /** 카드사와 은행. 같은 결제가 앱과 문자로 함께 왔는지 볼 때 쓴다. */
    private static final String[][] ISSUERS = {
        {"kb", "KB\\s*국민|국민|KB"}, {"shinhan", "신한|SHINHAN"}, {"samsung", "삼성\\s*카드"}, {"hyundai", "현대\\s*카드"}, {"lotte", "롯데\\s*카드"},
        {"kakaobank", "카카오\\s*뱅크"}, {"tossbank", "토스\\s*뱅크"}, {"kbank", "케이\\s*뱅크"}, {"hana", "하나|KEB"}, {"woori", "우리(?=\\s*(?:카드|은행|WON|체크|\\())"},
        {"nh", "NH\\s*농협|농협|NH"}, {"bc", "BC(?=\\s*카드)|비씨"}, {"ibk", "IBK\\s*기업|기업(?=은행)|IBK"}, {"citi", "씨티"}, {"sc", "SC\\s*제일|제일은행"},
        {"mg", "새마을금고|MG(?=새마을)"}, {"shinhyup", "신협"}, {"post", "우체국"}, {"suhyup", "수협"}, {"busan", "부산은행|BNK\\s*부산"}, {"im", "대구은행|iM\\s*뱅크"},
        {"gwangju", "광주은행"}, {"jeonbuk", "전북은행"}, {"kyongnam", "경남은행"}, {"jeju", "제주은행"}
    };

    private Money() {}

    /** 돈을 다루는 회사가 보낸 알림인지. 사람이 보낸 "12,000원 송금했어"를 내 거래로 적지 않기 위해 가린다. */
    static boolean firm(boolean moneyApp, String title, String text) {
        if (moneyApp) return true;
        boolean formal = FORMAL.matcher(text).find() && (AMOUNT.matcher(text).find() || BARE.matcher(text).find());
        if (FIRM.matcher(title).find()) return formal || NOTICE.matcher(text).find();
        String head = text.length() > 60 ? text.substring(0, 60) : text;
        return formal && (text.startsWith("[Web발신]") || head.startsWith("[")) && (issuer(head) != null || FIRM.matcher(head).find());
    }

    private static final Pattern SENDER = Pattern.compile("^\\S{0,12}(?:카드|은행|뱅크|뱅킹|증권|캐피탈|보험|생명|화재|페이|금고|신협|우체국|토스)(?:\\s*(?:고객센터|알림톡|공식))?$");

    /** 내용이 무엇이든 휴대폰 밖으로 내보내지 않을 글. 금융사가 보냈거나 거래처럼 생긴 것이다. */
    static boolean secret(String title, String text) {
        String head = text.length() > 60 ? text.substring(0, 60) : text;
        return SENDER.matcher(title.trim()).find()
            || (text.contains("[Web발신]") && (FIRM.matcher(head).find() || issuer(head) != null || (FORMAL.matcher(text.replace("[Web발신]", "")).find() && (AMOUNT.matcher(text).find() || BARE.matcher(text).find()))));
    }

    static boolean notice(String all) {
        return NOTICE.matcher(all).find() && !AD.matcher(all).find();
    }

    private static String[] issuer(String s) {
        String[] best = null;
        int at = Integer.MAX_VALUE;
        for (String[] i : ISSUERS) {
            Matcher m = Pattern.compile("(?:" + i[1] + ")\\s*(?:체크|신용)?\\s*(?:카드|은행|뱅크)?").matcher(s);
            if (m.find() && m.start() < at) {
                at = m.start();
                best = new String[] {i[0], m.group().replaceAll("\\s+", "")};
            }
        }
        return best;
    }

    /**
     * 거래 알림이면 src/core/model.ts의 Ledger와 같은 모양에 issuer를 더해 돌려주고, 아니면 null
     *
     * @param name 알림을 띄운 앱의 이름
     */
    static JSONObject parse(String name, boolean moneyApp, String title, String body, long at) throws JSONException {
        String text = body.replace("[Web발신]", " ").replace('，', ',').replace('：', ':').trim();
        String all = title.isEmpty() || text.startsWith(title) ? text : title + "\n" + text;
        if (AD.matcher(all).find() || CODE.matcher(all).find() || NOT_DONE.matcher(all).find() || !VERB.matcher(all).find()) return null;
        Matcher when = WHEN.matcher(text);
        boolean dated = when.find();
        if (!dated && TALKING.matcher(all).find()) return null;

        double amount = -1;
        String cur = null;
        int spot = 0;
        for (Matcher m = AMOUNT.matcher(all); amount < 0 && m.find(); ) {
            if (NOT_THIS.matcher(all.substring(0, m.start())).find() || NOT_THIS_AFTER.matcher(all.substring(m.end())).find()) continue;
            amount = number(m.group(1) != null ? m.group(1) : m.group(2));
            spot = m.start();
        }
        if (amount < 0) {
            Matcher m = FOREIGN.matcher(all);
            if (m.find()) {
                amount = number(m.group(2) != null ? m.group(2) : m.group(3));
                cur = code(m.group(1) != null ? m.group(1) : m.group(4));
                spot = m.start();
            }
        }
        if (amount < 0) {
            Matcher m = BARE.matcher(all);
            if (m.find()) {
                amount = number(m.group(1));
                spot = m.start(1);
            }
        }
        if (amount <= 0) return null;

        boolean came = Pattern.compile("입금|받았|받음|급여|환급|님(?:이|께서)[^\\n]*(?:보냈|송금|이체)").matcher(all).find();
        boolean went = Pattern.compile("출금|승인|결제|인출|납부").matcher(all).find();
        if (came && went) came = all.lastIndexOf("입금", spot) > Math.max(all.lastIndexOf("출금", spot), Math.max(all.lastIndexOf("승인", spot), all.lastIndexOf("결제", spot)));
        String kind = CANCEL.matcher(all).find() ? "cancel" : came ? "in" : "out";
        boolean card = Pattern.compile("승인|결제|카드|일시불").matcher(all).find();
        boolean transfer = !card && Pattern.compile("이체|송금|입금|출금|보냈|받았|보냄|받음").matcher(all).find();

        Calendar d = Calendar.getInstance();
        d.setTimeInMillis(at);
        if (dated) {
            Calendar w = (Calendar) d.clone();
            int hour = Integer.parseInt(when.group(5));
            if ("오후".equals(when.group(4)) && hour < 12) hour += 12;
            if ("오전".equals(when.group(4)) && hour == 12) hour = 0;
            w.set(when.group(1) == null ? d.get(Calendar.YEAR) : Integer.parseInt(when.group(1)), Integer.parseInt(when.group(2)) - 1, Integer.parseInt(when.group(3)), hour, Integer.parseInt(when.group(6)), 0);
            // 1월 1일에 온 12월 31일 결제
            if (when.group(1) == null && w.getTimeInMillis() - at > 2 * 86_400_000L) w.add(Calendar.YEAR, -1);
            if (Math.abs(w.getTimeInMillis() - at) < 40 * 86_400_000L) d = w;
        }
        String[] by = moneyApp ? issuer(name) : null, said = issuer(all);
        // 앱 이름보다 글에 적힌 카드 이름이 또렷하면 그것을 쓴다: 신한 SOL페이 → 신한카드
        if (by == null || (said != null && said[0].equals(by[0]) && said[1].length() > by[1].length())) by = said;
        String method = by == null || (moneyApp && !by[1].matches(".*(?:카드|은행|뱅크|금고)")) ? name : by[1];
        String shop = shop(all, text, dated ? when.end() : -1, name);
        JSONObject l = new JSONObject()
            .put("date", String.format(Locale.US, "%04d-%02d-%02d", d.get(Calendar.YEAR), d.get(Calendar.MONTH) + 1, d.get(Calendar.DATE)))
            .put("time", String.format(Locale.US, "%02d:%02d", d.get(Calendar.HOUR_OF_DAY), d.get(Calendar.MINUTE)))
            .put("kind", kind).put("amount", amount == Math.rint(amount) ? (Object) (long) amount : (Object) amount).put("shop", shop)
            .put("method", method).put("issuer", by != null ? by[0] : "x").put("at", d.getTimeInMillis());
        if (cur != null) l.put("cur", cur);
        if (transfer) l.put("transfer", true);
        return l;
    }

    private static double number(String s) {
        return Double.parseDouble(s.replace(",", ""));
    }

    private static String code(String s) {
        switch (s) {
            case "$": case "US$": case "달러": return "USD";
            case "€": case "유로": return "EUR";
            case "¥": case "엔": return "JPY";
            case "위안": return "CNY";
            case "£": return "GBP";
            default: return s;
        }
    }

    private static final Pattern LABELED = Pattern.compile("(?:가맹점(?:명)?|사용처|이용처|거래처|받는\\s*분|보낸\\s*분|보낸\\s*사람|입금자|적요|상호|내용)\\s*:?\\s+?([^\\n|]{1,40})|(?:가맹점(?:명)?|사용처|이용처|거래처|입금자|적요|상호|내용):([^\\n|]{1,40})");
    private static final Pattern AT_SHOP = Pattern.compile("([^\\n|]{1,30}?)에서\\s*[^\\n]{0,12}?[\\d,.]+\\s*(?:원|달러|USD)");
    private static final Pattern PERSON = Pattern.compile("([가-힣A-Za-z][가-힣A-Za-z ]{0,19}?)\\s*님?\\s*(?:에게서?|께|한테|으로부터|로부터|님이|님께서)\\s");
    private static final String[] NOISE = {
        "\\[[^\\]]*\\]", WHEN.pattern(), "(?<!\\d)\\d{1,2}:\\d{2}(?::\\d{2})?", "(?<![\\d/])\\d{1,2}/\\d{1,2}(?![\\d/])",
        "(?:" + REST + ")\\s*:?\\s*[-(]?\\s*[\\d,]+\\s*(?:원|P|점)?\\)?", "[\\d,]+\\s*원", FOREIGN.pattern(),
        "(?:승인|출금|입금|이체|결제|송금|인출|취소)\\s*:?\\s*[\\d,]{3,}",
        "[가-힣]{2,4}\\s*(?:고객)?님의?\\s*(?:통장|계좌)(?:으로|에서|로|에)?", "[가-힣]{1,2}[*○＊]{1,3}[가-힣]?\\s*님?", "[가-힣]{2,4}\\s*(?:님|고객님)", "\\(?\\d[\\d*\\-]{5,}\\)?", "\\*+\\d+",
        "(?:KB|NH|SC|BC|IBK|KEB|BNK|MG|iM)?\\s*(?:국민|신한|삼성|현대|롯데|하나|우리|농협|비씨|기업|씨티|제일|카카오|토스|케이|새마을|수협|부산|대구|광주|전북|경남|제주)?\\s*(?:체크|신용|법인|가족)?(?:카드|은행|뱅크|금고)\\s*(?:체크|신용|가족|법인)?\\s*(?:\\(?\\d(?:[*\\d]){2,3}\\)?)?",
        "\\([\\d*]{3,4}\\)", "일시불|할부|\\d{1,2}\\s*개월",
        "(?<![가-힣])(?:승인|결제|사용|이용|출금|입금|이체|송금|인출|취소|환불|납부|충전|인터넷|모바일|스마트폰?|오픈뱅킹|전자금융|자동|타행|당행|체크|신용|해외|국내|정상|즉시)+(?:완료|안내|내역|알림|금액|처리)*(?:이|가|을|를|은|는)?(?:\\s*(?:완료)?(?:되었습니다|되었어요|됐습니다|됐어요|했습니다|했어요|하셨습니다|하셨어요|하였습니다|받았습니다|받았어요|입니다))?(?![가-힣])",
        "(?:보냈|받았)(?:습니다|어요|음)?|보냄|받음", "https?://\\S+|\\d{3,4}-\\d{4}"
    };
    private static final Pattern DULL = Pattern.compile("^(?:알림|안내|입출금|내역|거래|고객님?|님|본인|카드|잔액|누적|체크|금액|일시|장소|기타|web발신|kb|nh|을|를|이|가|에서|으로|에게|및)$", Pattern.CASE_INSENSITIVE);

    /** 쓴 곳이나 보낸 사람. 알아내지 못하면 빈 글 */
    private static String shop(String all, String text, int afterTime, String app) {
        Matcher m = LABELED.matcher(text);
        if (m.find()) {
            String s = first(m.group(1) != null ? m.group(1) : m.group(2), app);
            if (!s.isEmpty()) return s;
        }
        m = AT_SHOP.matcher(text);
        if (m.find()) {
            String s = first(m.group(1), app);
            if (!s.isEmpty()) return s;
        }
        m = PERSON.matcher(text);
        if (m.find()) {
            String s = m.group(1).trim();
            if (s.length() > 1 && !DULL.matcher(s).matches()) return s;
        }
        if (afterTime >= 0) {
            String s = first(text.substring(afterTime), app);
            if (!s.isEmpty()) return s;
        }
        String s = first(text, app);
        return s.isEmpty() && !all.equals(text) ? first(all.substring(0, all.length() - text.length()), app) : s;
    }

    private static String first(String s, String app) {
        for (String n : NOISE) s = s.replaceAll(n, "\n");
        for (String p : s.split("[\\n|·>]|\\s{2,}|\\s/\\s")) {
            String t = tidy(p, app);
            if (!t.isEmpty()) return t;
        }
        return "";
    }

    private static String tidy(String s, String app) {
        String t = s.replaceAll("\\(주\\)|㈜|주식회사", " ").replaceAll("^[\\s\\-:;,.()\\[\\]/]+|[\\s\\-:;,.(\\[/]+$", "").replaceAll("\\s+", " ").replaceAll("(?:에서|으로)$", "").trim();
        if (t.endsWith(")") && !t.contains("(")) t = t.substring(0, t.length() - 1).trim();
        if (t.length() < 2 || !Pattern.compile("[가-힣A-Za-z]").matcher(t).find() || DULL.matcher(t).matches() || t.equals(app)) return "";
        return t.length() > 40 ? t.substring(0, 40) : t;
    }
}
