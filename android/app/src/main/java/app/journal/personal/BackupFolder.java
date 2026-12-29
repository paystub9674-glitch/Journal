package app.journal.personal;

import android.content.ContentResolver;
import android.content.Context;
import android.content.Intent;
import android.content.UriPermission;
import android.database.Cursor;
import android.net.Uri;
import android.provider.DocumentsContract;
import android.provider.DocumentsContract.Document;
import androidx.annotation.Nullable;
import java.io.FileNotFoundException;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.util.ArrayList;
import java.util.List;
import java.util.regex.Pattern;
import java.util.zip.CRC32;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/**
 * 상주 기기가 백업을 두는 폴더. SD카드든 기기 안이든 사용자가 파일 고르기 화면에서 고른 폴더 하나만 읽고 쓸 수 있다.
 * 다 쓰고 다시 읽어 확인할 때까지는 이름 끝에 .part를 붙여 두고, 확인한 다음에 제 이름을 붙이고 오래된 것을 지운다.
 */
final class BackupFolder {
    /** 기기 안과 SD카드의 폴더를 내주는 것. 클라우드의 폴더는 다시 읽어 확인할 수 없어 받지 않는다. */
    private static final String DISK = "com.android.externalstorage.documents";
    /** 이 이름의 파일만 지운다. 손으로 만든 백업이나 다른 파일은 건드리지 않는다. */
    private static final Pattern OURS = Pattern.compile("^Journal-auto-\\d{4}-\\d{2}-\\d{2}( \\(\\d+\\))?\\.zip$");
    private static final String PART = ".part";
    private static final String TREE = "residentTree";

    private static final class Doc {
        Uri uri;
        String name;
        long size;
        long at;
    }

    private final Context c;
    private Uri part;
    private OutputStream out;

    BackupFolder(Context c) {
        this.c = c;
    }

    /** 이 기기가 준 폴더인지 보고 계속 쓸 수 있게 해 둔다. @return 받을 수 없는 폴더면 false */
    static boolean pick(Context c, Uri tree) {
        if (!DISK.equals(tree.getAuthority())) return false;
        int may = Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_GRANT_WRITE_URI_PERMISSION;
        c.getContentResolver().takePersistableUriPermission(tree, may);
        Uri was = tree(c);
        if (was != null && !was.equals(tree)) release(c, was);
        Reminders.prefs(c).edit().putString(TREE, tree.toString()).commit();
        return true;
    }

    private static void release(Context c, Uri tree) {
        try {
            c.getContentResolver().releasePersistableUriPermission(tree, Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_GRANT_WRITE_URI_PERMISSION);
        } catch (SecurityException e) {
            // 이미 없다
        }
    }

    @Nullable
    private static Uri tree(Context c) {
        String s = Reminders.prefs(c).getString(TREE, null);
        return s == null ? null : Uri.parse(s);
    }

    /**
     * path: 폴더의 이름(고르지 않았으면 빈 글), card: SD카드인지, ok: 지금 쓸 수 있는지, files: 만들어 둔 백업. 새것부터
     */
    static JSONObject state(Context c) throws JSONException {
        Uri tree = tree(c);
        JSONObject o = new JSONObject().put("path", "").put("card", false).put("ok", false).put("files", new JSONArray());
        if (tree == null) return o;
        // primary:백업/Journal, 1A2B-3C4D:Journal
        String id = DocumentsContract.getTreeDocumentId(tree);
        int at = id.indexOf(':');
        String path = at < 0 ? id : id.substring(at + 1);
        boolean card = at > 0 && !"primary".equals(id.substring(0, at)) && !"home".equals(id.substring(0, at));
        o.put("path", path.isEmpty() ? "/" : path).put("card", card);
        try {
            JSONArray files = new JSONArray();
            for (Doc d : ours(list(c, tree))) files.put(new JSONObject().put("name", d.name).put("size", d.size).put("at", d.at));
            o.put("files", files).put("ok", allowed(c, tree));
        } catch (IOException e) {
            // SD카드를 뺐거나 폴더를 지웠다
        }
        return o;
    }

    private static boolean allowed(Context c, Uri tree) {
        for (UriPermission p : c.getContentResolver().getPersistedUriPermissions()) if (p.getUri().equals(tree) && p.isWritePermission()) return true;
        return false;
    }

    private static List<Doc> list(Context c, Uri tree) throws IOException {
        List<Doc> all = new ArrayList<>();
        Uri in = DocumentsContract.buildChildDocumentsUriUsingTree(tree, DocumentsContract.getTreeDocumentId(tree));
        String[] cols = {Document.COLUMN_DOCUMENT_ID, Document.COLUMN_DISPLAY_NAME, Document.COLUMN_SIZE, Document.COLUMN_LAST_MODIFIED};
        try (Cursor k = c.getContentResolver().query(in, cols, null, null, null)) {
            if (k == null) throw new FileNotFoundException("폴더가 없음");
            while (k.moveToNext()) {
                Doc d = new Doc();
                d.uri = DocumentsContract.buildDocumentUriUsingTree(tree, k.getString(0));
                d.name = k.getString(1) == null ? "" : k.getString(1);
                d.size = k.getLong(2);
                d.at = k.getLong(3);
                all.add(d);
            }
        } catch (RuntimeException e) {
            // 폴더가 없어졌거나 허락이 풀리면 여러 가지 오류가 난다
            throw new IOException("폴더를 읽지 못함", e);
        }
        return all;
    }

    private static List<Doc> ours(List<Doc> all) {
        List<Doc> out = new ArrayList<>();
        for (Doc d : all) if (OURS.matcher(d.name).matches()) out.add(d);
        out.sort((a, b) -> a.at != b.at ? Long.compare(b.at, a.at) : b.name.compareTo(a.name));
        return out;
    }

    /** 새 백업을 쓰기 시작한다. 전에 쓰다 만 것은 치운다. */
    void open(String name) throws IOException {
        Uri tree = tree(c);
        if (tree == null || !allowed(c, tree)) throw new FileNotFoundException("폴더가 없음");
        if (!OURS.matcher(name).matches()) throw new IOException("다른 이름");
        cancel();
        ContentResolver r = c.getContentResolver();
        for (Doc d : list(c, tree)) if (d.name.endsWith(PART) && OURS.matcher(d.name.substring(0, d.name.length() - PART.length())).matches()) DocumentsContract.deleteDocument(r, d.uri);
        try {
            part = DocumentsContract.createDocument(r, DocumentsContract.buildDocumentUriUsingTree(tree, DocumentsContract.getTreeDocumentId(tree)), "application/octet-stream", name + PART);
            out = part == null ? null : r.openOutputStream(part, "wt");
        } catch (RuntimeException e) {
            throw new IOException("파일을 만들지 못함", e);
        }
        if (out == null) throw new FileNotFoundException("파일을 만들지 못함");
    }

    void write(byte[] b) throws IOException {
        if (out == null) throw new IOException("열지 않음");
        out.write(b);
    }

    /** 다 썼다. 처음부터 다시 읽어 크기와 CRC-32를 돌려준다. */
    JSONObject check() throws IOException, JSONException {
        if (out == null) throw new IOException("열지 않음");
        out.close();
        out = null;
        CRC32 crc = new CRC32();
        long size = 0;
        try (InputStream in = c.getContentResolver().openInputStream(part)) {
            if (in == null) throw new FileNotFoundException("쓴 파일이 없음");
            byte[] buf = new byte[1 << 16];
            for (int k; (k = in.read(buf)) > 0; size += k) crc.update(buf, 0, k);
        }
        return new JSONObject().put("size", size).put("crc", crc.getValue());
    }

    /** 확인이 끝났다. 제 이름을 붙이고, 새것부터 keep개만 남긴다. */
    void keep(String name, int keep) throws IOException {
        Uri tree = tree(c);
        if (part == null || out != null || tree == null || keep < 1) throw new IOException("확인하지 않음");
        ContentResolver r = c.getContentResolver();
        String free = free(list(c, tree), name);
        Uri now = DocumentsContract.renameDocument(r, part, free);
        part = null;
        if (now == null) throw new IOException("이름을 바꾸지 못함");
        List<Doc> all = ours(list(c, tree));
        // 방금 만든 것이 목록에 보일 때만 오래된 것을 지운다
        boolean there = false;
        for (Doc d : all) there |= d.name.equals(free) && d.size > 0;
        if (!there) throw new IOException("새 백업이 보이지 않음");
        for (Doc d : extra(all, free, keep)) DocumentsContract.deleteDocument(r, d.uri);
    }

    /** 같은 날 또 만들면 번호를 붙인다 */
    private static String free(List<Doc> all, String name) {
        List<String> had = new ArrayList<>();
        for (Doc d : all) had.add(d.name);
        String at = name;
        for (int i = 2; had.contains(at); i++) at = name.replaceFirst("\\.zip$", " (" + i + ").zip");
        return at;
    }

    /** 지울 것. 기기의 시계가 틀려 방금 만든 것이 오래된 것처럼 보여도 그것은 남긴다. */
    private static List<Doc> extra(List<Doc> all, String fresh, int keep) {
        List<Doc> out = new ArrayList<>();
        int n = 1;
        for (Doc d : all) if (!d.name.equals(fresh) && ++n > keep) out.add(d);
        return out;
    }

    void cancel() {
        try {
            if (out != null) out.close();
        } catch (IOException e) {
            // 지울 것이라 상관없다
        }
        out = null;
        try {
            if (part != null) DocumentsContract.deleteDocument(c.getContentResolver(), part);
        } catch (FileNotFoundException | RuntimeException e) {
            // 이미 없거나 SD카드를 뺐다. 남았으면 다음에 만들 때 치운다
        }
        part = null;
    }
}
