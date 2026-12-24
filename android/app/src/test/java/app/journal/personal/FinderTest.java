package app.journal.personal;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertTrue;
import static org.robolectric.Shadows.shadowOf;

import android.app.SearchManager;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ApplicationInfo;
import android.content.pm.PackageInfo;
import android.content.pm.ProviderInfo;
import android.content.pm.ResolveInfo;
import android.database.Cursor;
import android.net.Uri;
import androidx.test.core.app.ApplicationProvider;
import java.util.ArrayList;
import java.util.List;
import org.json.JSONArray;
import org.json.JSONObject;
import org.junit.After;
import org.junit.Before;
import org.junit.Test;
import org.junit.runner.RunWith;
import org.robolectric.Robolectric;
import org.robolectric.RobolectricTestRunner;
import org.robolectric.annotation.Config;
import org.robolectric.shadows.ShadowContentProvider;
import org.robolectric.shadow.api.Shadow;

@RunWith(RobolectricTestRunner.class)
@Config(sdk = 34)
public class FinderTest {
    private static final String FINDER = "com.samsung.android.app.galaxyfinder";
    private Context c;
    private FinderProvider provider;

    @Before
    public void setUp() throws Exception {
        c = ApplicationProvider.getApplicationContext();
        provider = Robolectric.setupContentProvider(FinderProvider.class);
        install(FINDER, true);
        install("com.google.android.googlequicksearchbox", true);
        NoteIndex.of(c).change(true, new JSONArray()
            .put(note("a", "가벽 공사", "석고보드 두 겹\n단가 100% 확인", 1))
            .put(note("b", "", "석고보드 주문 전화", 3))
            .put(note("c", "석고보드", "다른 이야기", 2)), new JSONArray());
        call(FINDER);
    }

    @After
    public void tearDown() {
        NoteIndex.reset();
    }

    private static JSONObject note(String id, String title, String body, long edited) throws Exception {
        return new JSONObject().put("id", id).put("title", title).put("body", body).put("mark", "m" + id).put("edited", edited);
    }

    private void install(String name, boolean system) {
        PackageInfo p = new PackageInfo();
        p.packageName = name;
        p.applicationInfo = new ApplicationInfo();
        p.applicationInfo.packageName = name;
        p.applicationInfo.flags = system ? ApplicationInfo.FLAG_SYSTEM : 0;
        shadowOf(c.getPackageManager()).installPackage(p);
    }

    private void call(String who) {
        ((ShadowContentProvider) Shadow.extract(provider)).setCallingPackage(who);
    }

    private List<String> find(String text) {
        List<String> ids = new ArrayList<>();
        Uri u = new Uri.Builder().scheme("content").authority("app.journal.personal.finder").appendPath(SearchManager.SUGGEST_URI_PATH_QUERY)
            .appendPath(text).appendQueryParameter("limit", "10").build();
        try (Cursor q = provider.query(u, null, null, null, null)) {
            while (q.moveToNext()) ids.add(Uri.parse(q.getString(q.getColumnIndexOrThrow(SearchManager.SUGGEST_COLUMN_INTENT_DATA))).getLastPathSegment());
        }
        return ids;
    }

    @Test
    public void 제목에_있는_것부터_최근에_고친_차례로_찾는다() {
        assertEquals(List.of("c", "b", "a"), find("석고보드"));
        assertEquals(List.of("a"), find("석고보드 단가"));
        assertEquals(List.of("a"), find("100%"));
        assertEquals(List.of(), find("%없음"));
        assertEquals(List.of(), find(" "));
        try (Cursor q = provider.query(Uri.parse("content://app.journal.personal.finder/search_suggest_query"), null, null, new String[] { "두 겹" }, null)) {
            assertTrue(q.moveToFirst());
            assertEquals("가벽 공사", q.getString(q.getColumnIndexOrThrow(SearchManager.SUGGEST_COLUMN_TEXT_1)));
            assertEquals("석고보드 두 겹 단가 100% 확인", q.getString(q.getColumnIndexOrThrow(SearchManager.SUGGEST_COLUMN_TEXT_2)));
        }
        assertTrue(Reminders.prefs(c).getLong("finderAsked", 0) > 0);
    }

    @Test
    public void 삼성_검색이_아니면_답하지_않는다() {
        for (String who : new String[] { null, "com.google.android.googlequicksearchbox", "com.example.app" }) {
            call(who);
            assertEquals(List.of(), find("석고보드"));
        }
        // 이름만 흉내 낸 앱
        install(FINDER, false);
        call(FINDER);
        assertEquals(List.of(), find("석고보드"));
        assertEquals(0, Reminders.prefs(c).getLong("finderAsked", 0));
    }

    @Test
    public void 앱이_닫힌_동안_받은_노트도_찾고_잠그거나_지운_노트는_뺀다() throws Exception {
        NoteIndex x = NoteIndex.of(c);
        JSONObject n = new JSONObject().put("id", "d").put("title", "도면").put("text", "본문").put("editedAt", 9)
            .put("keywords", new JSONArray().put("방음")).put("autoKeywords", new JSONArray().put("차음"))
            .put("attachments", new JSONArray().put(new JSONObject().put("id", "f1")))
            .put("derived", new JSONObject().put("f1", new JSONObject().put("text", "축척 1/50").put("inkText", "여기 확인")).put("old", new JSONObject().put("text", "뺀 첨부")));
        x.upsert("d", n);
        for (String s : new String[] { "방음", "차음", "축척", "여기 확인" }) assertEquals(List.of("d"), find(s));
        assertEquals(List.of(), find("뺀 첨부"));
        // 화면 쪽이 다시 넣도록 표시를 비워 둔다
        assertEquals("", x.marks().getString("d"));
        x.upsert("d", n.put("locked", true));
        x.upsert("c", new JSONObject().put("id", "c").put("trashed", true));
        x.upsert("b", null);
        assertEquals(List.of("a"), find("석고보드"));
        assertEquals(List.of(), find("방음"));
    }

    @Test
    public void 끄면_넣어_둔_것을_지우고_더_받지_않는다() throws Exception {
        NoteIndex x = NoteIndex.of(c);
        x.change(false, new JSONArray(), new JSONArray());
        x.upsert("d", new JSONObject().put("id", "d").put("title", "석고보드"));
        assertEquals(0, x.marks().length());
        assertEquals(List.of(), find("석고보드"));
    }

    @Test
    public void 시스템_검색이_이_앱을_찾을_수_있게_적혀_있다() throws Exception {
        ProviderInfo p = c.getPackageManager().resolveContentProvider("app.journal.personal.finder", 0);
        assertEquals("android.permission.GLOBAL_SEARCH", p.readPermission);
        assertTrue(p.exported);
        // 검색 결과를 누르면 이 주소로 앱이 열린다. 받는 쪽에 적혀 있지 않으면 안드로이드 13부터 막힌다.
        Intent open = new Intent(Intent.ACTION_VIEW, FinderProvider.link("a")).setPackage(c.getPackageName());
        ResolveInfo r = c.getPackageManager().resolveActivity(open, 0);
        assertEquals("app.journal.personal.SearchActivity", r.activityInfo.name);
        assertEquals("app.journal.personal.MainActivity", r.activityInfo.targetActivity);
        List<ResolveInfo> l = c.getPackageManager().queryIntentActivities(new Intent(Intent.ACTION_SEARCH).setPackage(c.getPackageName()), android.content.pm.PackageManager.GET_META_DATA);
        assertEquals(1, l.size());
        android.content.res.XmlResourceParser x = l.get(0).activityInfo.loadXmlMetaData(c.getPackageManager(), "android.app.searchable");
        while (x.next() != org.xmlpull.v1.XmlPullParser.START_TAG) { }
        String ns = "http://schemas.android.com/apk/res/android";
        assertTrue(x.getAttributeBooleanValue(ns, "includeInGlobalSearch", false));
        assertEquals("app.journal.personal.finder", x.getAttributeValue(ns, "searchSuggestAuthority"));
        assertEquals(R.string.app_name, x.getAttributeResourceValue(ns, "label", 0));
    }
}
