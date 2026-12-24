package app.journal.personal;

import android.app.SearchManager;
import android.content.ContentProvider;
import android.content.ContentValues;
import android.content.Context;
import android.content.pm.ApplicationInfo;
import android.content.pm.PackageManager;
import android.database.Cursor;
import android.database.MatrixCursor;
import android.net.Uri;
import android.provider.BaseColumns;
import java.util.Arrays;
import java.util.HashSet;
import java.util.Set;

/**
 * 삼성 Finder가 물어보면 맞는 노트를 알려 준다.
 * 시스템 검색 권한(GLOBAL_SEARCH)이 있는 앱 가운데 삼성 검색에만 답한다. 구글 앱 등에는 노트가 있다는 것도 알리지 않는다.
 */
public class FinderProvider extends ContentProvider {
    private static final Set<String> ALLOWED = new HashSet<>(Arrays.asList("com.samsung.android.app.galaxyfinder", "com.sec.android.app.launcher"));
    private static final int MAX = 30;
    private static final String[] COLUMNS = {
        BaseColumns._ID, SearchManager.SUGGEST_COLUMN_TEXT_1, SearchManager.SUGGEST_COLUMN_TEXT_2, SearchManager.SUGGEST_COLUMN_ICON_1,
        SearchManager.SUGGEST_COLUMN_INTENT_DATA, SearchManager.SUGGEST_COLUMN_SHORTCUT_ID, SearchManager.SUGGEST_COLUMN_LAST_ACCESS_HINT
    };

    @Override
    public boolean onCreate() {
        return true;
    }

    @Override
    public Cursor query(Uri uri, String[] projection, String selection, String[] args, String order) {
        MatrixCursor out = new MatrixCursor(COLUMNS);
        Context c = getContext();
        if (c == null || !allowed(c, getCallingPackage())) return out;
        String text = args != null && args.length > 0 && args[0] != null ? args[0] : uri.getPathSegments().size() > 1 ? uri.getLastPathSegment() : "";
        Reminders.prefs(c).edit().putLong("finderAsked", System.currentTimeMillis()).apply();
        int limit = MAX;
        try {
            limit = Math.max(1, Math.min(MAX, Integer.parseInt(uri.getQueryParameter(SearchManager.SUGGEST_PARAMETER_LIMIT))));
        } catch (NumberFormatException e) {
            // 몇 개가 필요한지 적지 않았다
        }
        int i = 0;
        for (NoteIndex.Hit h : NoteIndex.of(c).find(text, limit))
            out.addRow(new Object[] { i++, h.title, h.line, R.mipmap.ic_launcher, link(h.id).toString(), SearchManager.SUGGEST_NEVER_MAKE_SHORTCUT, h.edited });
        return out;
    }

    static Uri link(String id) {
        return new Uri.Builder().scheme("journal").authority("note").appendPath(id).build();
    }

    /** 이름만 같은 앱을 속아 넘기지 않게, 휴대폰에 처음부터 들어 있던 앱인지도 본다 */
    private static boolean allowed(Context c, String caller) {
        if (!ALLOWED.contains(caller)) return false;
        try {
            return (c.getPackageManager().getApplicationInfo(caller, 0).flags & ApplicationInfo.FLAG_SYSTEM) != 0;
        } catch (PackageManager.NameNotFoundException e) {
            return false;
        }
    }

    @Override
    public String getType(Uri uri) {
        return SearchManager.SUGGEST_MIME_TYPE;
    }

    @Override
    public Uri insert(Uri uri, ContentValues v) {
        throw new UnsupportedOperationException();
    }

    @Override
    public int delete(Uri uri, String s, String[] a) {
        throw new UnsupportedOperationException();
    }

    @Override
    public int update(Uri uri, ContentValues v, String s, String[] a) {
        throw new UnsupportedOperationException();
    }
}
