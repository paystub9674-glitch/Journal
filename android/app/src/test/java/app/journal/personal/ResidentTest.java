package app.journal.personal;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertThrows;
import static org.junit.Assert.assertTrue;
import static org.robolectric.Shadows.shadowOf;

import android.Manifest;
import android.app.AlarmManager;
import android.app.Application;
import android.app.Notification;
import android.app.NotificationManager;
import android.content.ContentProvider;
import android.content.ContentValues;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ProviderInfo;
import android.database.Cursor;
import android.database.MatrixCursor;
import android.net.ConnectivityManager;
import android.net.Network;
import android.net.NetworkCapabilities;
import android.net.Uri;
import android.os.BatteryManager;
import android.os.Bundle;
import android.os.CancellationSignal;
import android.os.Handler;
import android.os.Looper;
import android.os.ParcelFileDescriptor;
import android.os.PowerManager;
import android.os.SystemClock;
import android.provider.DocumentsContract;
import android.provider.DocumentsContract.Document;
import android.provider.DocumentsProvider;
import androidx.test.core.app.ApplicationProvider;
import androidx.work.Configuration;
import androidx.work.WorkManager;
import java.io.File;
import java.io.FileNotFoundException;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.time.Duration;
import java.util.Arrays;
import java.util.zip.CRC32;
import org.json.JSONArray;
import org.json.JSONObject;
import org.junit.After;
import org.junit.Before;
import org.junit.Test;
import org.junit.runner.RunWith;
import org.robolectric.Robolectric;
import org.robolectric.RobolectricTestRunner;
import org.robolectric.android.controller.ServiceController;
import org.robolectric.annotation.Config;
import org.robolectric.shadows.ShadowNetworkCapabilities;
import org.robolectric.util.ReflectionHelpers;

@RunWith(RobolectricTestRunner.class)
@Config(sdk = 34)
public class ResidentTest {
    private static final String DISK = "com.android.externalstorage.documents";
    private Context c;
    private static File card;

    /** SD카드의 폴더를 내주는 것 흉내 */
    public static class Disk extends DocumentsProvider {
        static boolean out;
        static boolean full;

        private static File file(String id) throws FileNotFoundException {
            if (out) throw new FileNotFoundException("SD카드가 없음");
            String p = id.substring("1A2B-3C4D:Journal".length());
            return p.isEmpty() ? card : new File(card, p.substring(1));
        }

        private static String id(File f) {
            return f.equals(card) ? "1A2B-3C4D:Journal" : "1A2B-3C4D:Journal/" + f.getName();
        }

        @Override
        public boolean onCreate() {
            return true;
        }

        @Override
        public boolean isChildDocument(String parent, String id) {
            return id.startsWith(parent);
        }

        @Override
        public Cursor queryRoots(String[] p) {
            return new MatrixCursor(new String[0]);
        }

        @Override
        public Cursor queryDocument(String id, String[] p) throws FileNotFoundException {
            MatrixCursor m = new MatrixCursor(new String[] {Document.COLUMN_DOCUMENT_ID});
            m.addRow(new Object[] {id(file(id))});
            return m;
        }

        @Override
        public Cursor queryChildDocuments(String parent, String[] p, String sort) throws FileNotFoundException {
            MatrixCursor m = new MatrixCursor(p);
            File[] all = file(parent).listFiles();
            if (all == null) throw new FileNotFoundException("폴더가 없음");
            Arrays.sort(all);
            for (File f : all) m.addRow(new Object[] {id(f), f.getName(), f.length(), f.lastModified()});
            return m;
        }

        @Override
        public ParcelFileDescriptor openDocument(String id, String mode, CancellationSignal s) throws FileNotFoundException {
            return ParcelFileDescriptor.open(file(id), ParcelFileDescriptor.parseMode(mode));
        }

        @Override
        public String createDocument(String parent, String mime, String name) throws FileNotFoundException {
            if (full) throw new FileNotFoundException("공간이 없음");
            File f = new File(file(parent), name);
            try {
                assertTrue(f.createNewFile());
            } catch (IOException e) {
                throw new FileNotFoundException(e.getMessage());
            }
            return id(f);
        }

        @Override
        public String renameDocument(String id, String name) throws FileNotFoundException {
            File to = new File(card, name);
            assertFalse("있는 파일을 덮으면 안 된다", to.exists());
            assertTrue(file(id).renameTo(to));
            return id(to);
        }

        @Override
        public void deleteDocument(String id) throws FileNotFoundException {
            assertTrue(file(id).delete());
        }
    }

    /** Robolectric은 목록을 옛 방식으로 묻는데 DocumentsProvider는 그것을 받지 않는다. 새 방식으로 바꿔 넘긴다 */
    public static class Door extends ContentProvider {
        static Disk disk;

        @Override
        public boolean onCreate() {
            return true;
        }

        @Override
        public Cursor query(Uri u, String[] p, String s, String[] args, String sort) {
            return disk.query(u, p, null, null);
        }

        @Override
        public Bundle call(String method, String arg, Bundle extras) {
            return disk.call(method, arg, extras);
        }

        @Override
        public ParcelFileDescriptor openFile(Uri u, String mode) throws FileNotFoundException {
            return disk.openFile(u, mode);
        }

        @Override
        public String getType(Uri u) {
            return null;
        }

        @Override
        public Uri insert(Uri u, ContentValues v) {
            return null;
        }

        @Override
        public int delete(Uri u, String s, String[] args) {
            return 0;
        }

        @Override
        public int update(Uri u, ContentValues v, String s, String[] args) {
            return 0;
        }
    }

    @Before
    public void setUp() throws Exception {
        c = ApplicationProvider.getApplicationContext();
        shadowOf((Application) c).grantPermissions(Manifest.permission.POST_NOTIFICATIONS);
        if (!WorkManager.isInitialized()) WorkManager.initialize(c, new Configuration.Builder().build());
        card = Files.createTempDirectory("card").toFile();
        Disk.out = Disk.full = false;
    }

    @After
    public void tearDown() {
        ResidentService.opener = ResidentPage::new;
        ResidentService.exit = () -> Runtime.getRuntime().exit(0);
    }

    private Uri plug() {
        ProviderInfo i = new ProviderInfo();
        i.authority = DISK;
        i.exported = true;
        i.grantUriPermissions = true;
        i.readPermission = i.writePermission = Manifest.permission.MANAGE_DOCUMENTS;
        Door.disk = Robolectric.buildContentProvider(Disk.class).create(i).get();
        Robolectric.buildContentProvider(Door.class).create(i);
        return DocumentsContract.buildTreeDocumentUri(DISK, "1A2B-3C4D:Journal");
    }

    private void put(String name, String text, long at) throws IOException {
        File f = new File(card, name);
        Files.write(f.toPath(), text.getBytes(StandardCharsets.UTF_8));
        assertTrue(f.setLastModified(at));
    }

    private static String names() {
        String[] l = card.list();
        assertNotNull(l);
        Arrays.sort(l);
        return String.join("|", l);
    }

    private void make(String name) throws Exception {
        BackupFolder f = new BackupFolder(c);
        f.open(name);
        f.write("새 ".getBytes(StandardCharsets.UTF_8));
        f.write("백업".getBytes(StandardCharsets.UTF_8));
        assertTrue("확인하기 전에는 다른 이름이다", names().contains(name + ".part"));
        CRC32 crc = new CRC32();
        crc.update("새 백업".getBytes(StandardCharsets.UTF_8));
        JSONObject r = f.check();
        assertEquals(10, r.getLong("size"));
        assertEquals(crc.getValue(), r.getLong("crc"));
        f.keep(name, 4);
    }

    @Test
    public void 고른_폴더에_새_백업을_확인한_뒤_네_개만_남긴다() throws Exception {
        JSONObject none = BackupFolder.state(c);
        assertEquals("", none.getString("path"));
        assertFalse(none.getBoolean("ok"));
        // 클라우드의 폴더는 받지 않는다
        assertFalse(BackupFolder.pick(c, DocumentsContract.buildTreeDocumentUri("com.google.android.apps.docs.storage", "x")));
        assertTrue(BackupFolder.pick(c, plug()));
        for (int i = 1; i <= 5; i++) put("Journal-auto-2026-11-0" + i + ".zip", "옛것" + i, 1_000_000L * i);
        put("Journal-backup-2026-01-01.zip", "손으로 만든 것", 1);
        put("photo.jpg", "x", 1);
        put("Journal-auto-2026-11-06.zip.part", "쓰다 만 것", 9_000_000);
        make("Journal-auto-2026-12-01.zip");
        assertEquals("Journal-auto-2026-11-03.zip|Journal-auto-2026-11-04.zip|Journal-auto-2026-11-05.zip|Journal-auto-2026-12-01.zip|Journal-backup-2026-01-01.zip|photo.jpg", names());
        JSONObject s = BackupFolder.state(c);
        assertEquals("Journal", s.getString("path"));
        assertTrue(s.getBoolean("card"));
        assertTrue(s.getBoolean("ok"));
        JSONArray files = s.getJSONArray("files");
        assertEquals(4, files.length());
        assertEquals("Journal-auto-2026-12-01.zip", files.getJSONObject(0).getString("name"));
        // 같은 날 또 만들면 먼저 것을 덮지 않는다
        make("Journal-auto-2026-12-01.zip");
        assertEquals("Journal-auto-2026-11-04.zip|Journal-auto-2026-11-05.zip|Journal-auto-2026-12-01 (2).zip|Journal-auto-2026-12-01.zip|Journal-backup-2026-01-01.zip|photo.jpg", names());
    }

    @Test
    public void 확인하지_못하면_예전_백업을_지우지_않는다() throws Exception {
        assertTrue(BackupFolder.pick(c, plug()));
        for (int i = 1; i <= 4; i++) put("Journal-auto-2026-11-0" + i + ".zip", "옛것" + i, 1_000_000L * i);
        String was = names();
        BackupFolder f = new BackupFolder(c);
        f.open("Journal-auto-2026-12-01.zip");
        f.write(new byte[10]);
        assertThrows("다 쓰지 않았다", IOException.class, () -> f.keep("Journal-auto-2026-12-01.zip", 4));
        f.cancel();
        assertEquals(was, names());
        assertThrows(IOException.class, () -> f.write(new byte[1]));
        assertThrows("다른 이름으로는 만들지 않는다", IOException.class, () -> f.open("../남의 것.zip"));
        Disk.full = true;
        assertThrows(IOException.class, () -> f.open("Journal-auto-2026-12-01.zip"));
        Disk.full = false;
        assertEquals(was, names());
        // SD카드를 뺐다. 고른 폴더는 기억하되 쓸 수 없다고 한다
        Disk.out = true;
        JSONObject s = BackupFolder.state(c);
        assertEquals("Journal", s.getString("path"));
        assertFalse(s.getBoolean("ok"));
        assertThrows(IOException.class, () -> f.open("Journal-auto-2026-12-01.zip"));
        Disk.out = false;
        assertTrue(BackupFolder.state(c).getBoolean("ok"));
        // 기기의 시계가 뒤로 가 방금 만든 것이 가장 오래된 것처럼 보여도 그것은 지우지 않는다
        for (int i = 1; i <= 4; i++) assertTrue(new File(card, "Journal-auto-2026-11-0" + i + ".zip").setLastModified(System.currentTimeMillis() + 86_400_000L * i));
        make("Journal-auto-2020-01-01.zip");
        assertEquals("Journal-auto-2020-01-01.zip|Journal-auto-2026-11-02.zip|Journal-auto-2026-11-03.zip|Journal-auto-2026-11-04.zip", names());
    }

    @Test
    public void 켜_두면_스스로_다시_켜고_끄면_멈춘다() {
        Application app = (Application) c;
        AlarmManager am = c.getSystemService(AlarmManager.class);
        Resident.ensure(c);
        assertNull("켜지 않은 기기에서는 아무 일도 하지 않는다", shadowOf(app).getNextStartedService());
        assertNull(shadowOf(am).peekNextScheduledAlarm());
        Resident.set(c, true);
        assertTrue(Resident.on(c));
        Intent i = shadowOf(app).getNextStartedService();
        assertEquals(ResidentService.class.getName(), i.getComponent().getClassName());
        assertNotNull(shadowOf(am).peekNextScheduledAlarm());
        // 재부팅하거나 앱을 새로 깔아도, 알람이 울려도 다시 켠다
        new TickReceiver().onReceive(c, new Intent(Intent.ACTION_BOOT_COMPLETED));
        assertTrue(started(app));
        new TickReceiver().onReceive(c, new Intent(Intent.ACTION_MY_PACKAGE_REPLACED));
        assertTrue(started(app));
        new Resident.Wake().onReceive(c, new Intent());
        assertTrue(started(app));
        Resident.set(c, false);
        assertFalse(Resident.on(c));
        assertNull(shadowOf(am).peekNextScheduledAlarm());
        assertEquals(ResidentService.class.getName(), shadowOf(app).getNextStoppedService().getComponent().getClassName());
        new Resident.Wake().onReceive(c, new Intent());
        assertFalse(started(app));
    }

    private static boolean started(Application app) {
        boolean any = false;
        for (Intent i; (i = shadowOf(app).getNextStartedService()) != null; ) any |= i.getComponent() != null && ResidentService.class.getName().equals(i.getComponent().getClassName());
        return any;
    }

    @Test
    public void 와이파이일_때만_일하고_꽂혀_있는지는_배터리_보호와_상관없이_본다() {
        ConnectivityManager m = c.getSystemService(ConnectivityManager.class);
        Network n = m.getActiveNetwork();
        // 요금이 드는 Wi-Fi(휴대폰 핫스팟)도 셀룰러로 본다
        for (int[] t : new int[][] {{NetworkCapabilities.TRANSPORT_WIFI, 1, 1}, {NetworkCapabilities.TRANSPORT_WIFI, 0, 0}, {NetworkCapabilities.TRANSPORT_CELLULAR, 0, 1}}) {
            NetworkCapabilities k = ShadowNetworkCapabilities.newInstance();
            shadowOf(k).addTransportType(t[0]);
            shadowOf(k).addCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET);
            if (t[2] == 1) shadowOf(k).addCapability(NetworkCapabilities.NET_CAPABILITY_NOT_METERED);
            shadowOf(m).setNetworkCapabilities(n, k);
            assertEquals(t[1] == 1, Resident.wifi(c));
        }
        shadowOf(m).setDefaultNetworkActive(false);
        c.sendStickyBroadcast(new Intent(Intent.ACTION_BATTERY_CHANGED).putExtra(BatteryManager.EXTRA_PLUGGED, BatteryManager.BATTERY_PLUGGED_AC).putExtra(BatteryManager.EXTRA_STATUS, BatteryManager.BATTERY_STATUS_NOT_CHARGING));
        assertTrue(Resident.plugged(c));
        c.sendStickyBroadcast(new Intent(Intent.ACTION_BATTERY_CHANGED).putExtra(BatteryManager.EXTRA_PLUGGED, 0));
        assertFalse(Resident.plugged(c));
    }

    @Test
    public void 알림에는_상태만_적고_소리를_내지_않는다() {
        Resident.say(c, "상주 기기", "동기화와 이상 감시를 하고 있습니다", true);
        NotificationManager m = c.getSystemService(NotificationManager.class);
        Notification n = shadowOf(m).getNotification(Resident.NOTICE);
        assertNotNull(n);
        assertEquals("동기화와 이상 감시를 하고 있습니다", n.extras.getString(Notification.EXTRA_TEXT));
        assertTrue((n.flags & Notification.FLAG_ONGOING_EVENT) != 0);
        assertEquals(NotificationManager.IMPORTANCE_LOW, m.getNotificationChannel(n.getChannelId()).getImportance());
    }

    @Test
    public void 페이지에는_정해_둔_일만_열어_준다() throws Exception {
        String s = ResidentPage.script();
        String heads = s.substring(s.indexOf("PluginHeaders:") + 14, s.indexOf(",convertFileSrc"));
        JSONArray all = new JSONArray(heads);
        StringBuilder names = new StringBuilder();
        for (int i = 0; i < all.length(); i++) names.append(all.getJSONObject(i).getString("name")).append(' ');
        assertEquals("Resident WebPages Reminders ", names.toString());
        assertEquals("text/html", ResidentPage.typeOf("/resident.html"));
        assertEquals("text/javascript", ResidentPage.typeOf("/assets/a.b.js"));
        assertEquals("application/octet-stream", ResidentPage.typeOf("/x"));
    }

    /* ---------- 화면 뒤에서 얼었을 때 ---------- */
    /** 앱 화면과 상주 페이지가 함께 쓰는 그리는 쪽. 얼어 있으면 무엇을 해도 답이 없다 */
    private static final class Fake implements Quiet {
        static boolean frozen, killable;
        static int opened, killed, ticks;
        /** 일을 받고 마치지 않는다, 살아 있지만 준비되지 않는다 */
        static boolean hangs, refuses;
        static Fake last;
        final ResidentPage.Host host;
        boolean ready, closed;

        Fake(Context c, ResidentPage.Host host) {
            this.host = host;
            last = this;
            opened++;
            if (!frozen && !refuses) new Handler(Looper.getMainLooper()).postDelayed(() -> {
                if (closed || frozen) return;
                ready = true;
                host.ready();
            }, 2000);
        }

        static void reset() {
            frozen = hangs = refuses = false;
            killable = true;
            opened = killed = ticks = 0;
        }

        @Override
        public boolean ready() {
            return ready;
        }

        @Override
        public void tick(JSONObject what) {
            if (frozen) return;
            ticks++;
            if (!hangs) host.done("동기화와 이상 감시를 하고 있습니다");
        }

        @Override
        public void probe(Runnable answer) {
            if (!frozen) new Handler(Looper.getMainLooper()).post(answer);
        }

        @Override
        public boolean terminate() {
            if (!killable) return false;
            killed++;
            frozen = hangs = false;
            host.gone("일부러 끝냈다");
            return true;
        }

        @Override
        public void close() {
            closed = true;
        }
    }

    private int exits;

    private ServiceController<ResidentService> night() {
        Fake.reset();
        exits = 0;
        ResidentService.opener = Fake::new;
        ResidentService.exit = () -> exits++;
        ConnectivityManager m = c.getSystemService(ConnectivityManager.class);
        NetworkCapabilities k = ShadowNetworkCapabilities.newInstance();
        shadowOf(k).addTransportType(NetworkCapabilities.TRANSPORT_WIFI);
        shadowOf(k).addCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET);
        shadowOf(k).addCapability(NetworkCapabilities.NET_CAPABILITY_NOT_METERED);
        shadowOf(m).setNetworkCapabilities(m.getActiveNetwork(), k);
        c.sendStickyBroadcast(new Intent(Intent.ACTION_BATTERY_CHANGED).putExtra(BatteryManager.EXTRA_PLUGGED, BatteryManager.BATTERY_PLUGGED_AC));
        Reminders.prefs(c).edit().putBoolean("resident", true).commit();
        return Robolectric.buildService(ResidentService.class).create().startCommand(0, 1);
    }

    private static void pass(long seconds) {
        for (long i = 0; i < seconds; i += 5) shadowOf(Looper.getMainLooper()).idleFor(Duration.ofSeconds(5));
    }

    private int faults() {
        return Faults.take(c).length();
    }

    private long thaws() throws Exception {
        return Resident.thaws(c, System.currentTimeMillis()).getInt("count");
    }

    @Test
    public void 절전_모드에서는_충전하고_있어도_쉬고_끄면_이어서_일한다() throws Exception {
        PowerManager pm = c.getSystemService(PowerManager.class);
        ServiceController<ResidentService> s = night();
        pass(60);
        int done = Fake.ticks;
        assertTrue(done > 0);
        shadowOf(pm).setIsPowerSaveMode(true);
        c.sendBroadcast(new Intent(PowerManager.ACTION_POWER_SAVE_MODE_CHANGED));
        pass(25 * 60);
        assertTrue("쉬라고 알릴 뿐이다", Fake.ticks - done <= 5);
        assertTrue("오래 쉬면 페이지를 닫는다", Fake.last.closed);
        assertEquals(1, Fake.opened);
        shadowOf(pm).setIsPowerSaveMode(false);
        c.sendBroadcast(new Intent(PowerManager.ACTION_POWER_SAVE_MODE_CHANGED));
        done = Fake.ticks;
        pass(120);
        assertEquals(2, Fake.opened);
        assertTrue(Fake.ticks > done);
        s.destroy();
    }

    @Test
    public void 화면_뒤에서_얼면_그리는_쪽을_새로_시작해_이어서_일한다() throws Exception {
        int was = faults();
        ServiceController<ResidentService> s = night();
        pass(600);
        assertEquals("잘 돌면 페이지는 하나다", 1, Fake.opened);
        assertTrue(Fake.ticks > 15);
        assertEquals(0, Fake.killed);
        Fake.frozen = true;
        int ticks = Fake.ticks;
        pass(180);
        assertEquals("3분 안에 되살린다", 1, Fake.killed);
        pass(120);
        assertTrue("이어서 일한다", Fake.ticks > ticks);
        assertEquals(1, thaws());
        assertEquals("한 번 언 것은 오류로 남기지 않는다", was, faults());
        // 다시 얼어도 또 되살린다
        for (int i = 2; i <= 4; i++) {
            Fake.frozen = true;
            pass(300);
            assertEquals(i, Fake.killed);
        }
        assertEquals(4, thaws());
        assertEquals(was, faults());
        assertEquals(0, exits);
        s.destroy();
    }

    @Test
    public void 일이_막혀_있기만_해도_오래되면_풀어_준다() throws Exception {
        ServiceController<ResidentService> s = night();
        pass(60);
        // 얼지는 않았지만 앱 화면이 자물쇠를 쥔 채 멈춰 기다리기만 한다
        Fake.hangs = true;
        pass(8 * 60);
        assertEquals("동기화가 오래 걸리는 것일 수 있어 기다린다", 0, Fake.killed);
        pass(4 * 60);
        assertEquals(1, Fake.killed);
        s.destroy();
    }

    @Test
    public void 시작하지_못한_것은_언_것과_가려_간격을_두고_다시_해_본다() throws Exception {
        int was = faults();
        for (boolean plugged : new boolean[] {true, false}) {
            ServiceController<ResidentService> s = night();
            if (!plugged) c.sendStickyBroadcast(new Intent(Intent.ACTION_BATTERY_CHANGED).putExtra(BatteryManager.EXTRA_PLUGGED, 0));
            pass(20);
            Fake.refuses = true;
            // 페이지가 스스로 새로 열리다 멈췄다
            Fake.last.ready = false;
            Fake.last.host.loading();
            pass(3600);
            assertEquals("살아 있는 화면은 끝내지 않는다", 0, Fake.killed);
            assertEquals(0, exits);
            assertTrue("다시 해 보되 잇달아 하지 않는다", Fake.opened >= 3 && Fake.opened <= 6);
            Fake.refuses = false;
            int ticks = Fake.ticks;
            pass(40 * 60);
            assertTrue(Fake.ticks > ticks);
            s.destroy();
        }
        assertTrue("오류로 남긴다", faults() > was);
    }

    @Test
    public void 배터리로_드문드문_깨어도_언_것을_알아챈다() throws Exception {
        ServiceController<ResidentService> s = night();
        c.sendStickyBroadcast(new Intent(Intent.ACTION_BATTERY_CHANGED).putExtra(BatteryManager.EXTRA_PLUGGED, 0));
        pass(3 * 3600);
        assertEquals("멀쩡한 것을 끝내지 않는다", 0, Fake.killed);
        Fake.frozen = true;
        pass(16 * 60);
        assertEquals(1, Fake.killed);
        s.destroy();
    }

    @Test
    public void 보고_있는_화면은_건드리지_않는다() throws Exception {
        ServiceController<ResidentService> s = night();
        ReflectionHelpers.setStaticField(MainActivity.class, "shown", true);
        try {
            pass(60);
            Fake.frozen = true;
            pass(25 * 60);
            assertEquals(0, Fake.killed);
            assertTrue("페이지만 새로 연다", Fake.opened > 1);
            ReflectionHelpers.setStaticField(MainActivity.class, "shown", false);
            ReflectionHelpers.setStaticField(MainActivity.class, "left", SystemClock.elapsedRealtime());
            pass(120);
            assertEquals("방금 떠났으면 기다린다", 0, Fake.killed);
            pass(8 * 60);
            assertEquals(1, Fake.killed);
        } finally {
            ReflectionHelpers.setStaticField(MainActivity.class, "shown", false);
            ReflectionHelpers.setStaticField(MainActivity.class, "left", -1L);
        }
        s.destroy();
    }

    @Test
    public void 되살리지_못하면_알리고_앱을_한_번만_다시_시작한다() throws Exception {
        int was = faults();
        ServiceController<ResidentService> s = night();
        pass(60);
        Fake.killable = false;
        Fake.frozen = true;
        pass(4 * 60);
        assertEquals(1, exits);
        assertTrue(faults() > was);
        assertEquals("되살리지 못한 것은 되살린 수에 넣지 않는다", 0, thaws());
        pass(3 * 3600);
        assertEquals("여섯 시간에 한 번만 한다", 1, exits);
        // 풀리면 스스로 이어서 일한다
        Fake.frozen = false;
        int ticks = Fake.ticks;
        pass(40 * 60);
        assertTrue(Fake.ticks > ticks);
        s.destroy();
    }

    @Test
    public void 되살린_기록은_하루치만_센다() throws Exception {
        long now = 1_800_000_000_000L, hour = 3_600_000L;
        Reminders.prefs(c).edit().remove("residentThaws").commit();
        assertEquals(0, Resident.thaws(c, now).getInt("count"));
        for (int i = 30; i >= 0; i--) Resident.thawed(c, now - i * hour);
        assertEquals(24, Resident.thaws(c, now).getInt("count"));
        assertEquals(now, Resident.thaws(c, now).getLong("last"));
        assertEquals(0, Resident.thaws(c, now + 25 * hour).getInt("count"));
        // 시계를 뒤로 돌렸거나 값이 깨져 있어도 멈추지 않는다
        Reminders.prefs(c).edit().putString("residentThaws", "x,,99999999999999999999," + now).commit();
        assertEquals(1, Resident.thaws(c, now).getInt("count"));
    }
}
