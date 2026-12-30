package app.journal.personal;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;
import static org.robolectric.Shadows.shadowOf;

import android.content.Context;
import android.content.Intent;
import android.net.ConnectivityManager;
import android.net.NetworkCapabilities;
import android.os.BatteryManager;
import android.os.PowerManager;
import androidx.test.core.app.ApplicationProvider;
import org.json.JSONObject;
import org.junit.Before;
import org.junit.Test;
import org.junit.runner.RunWith;
import org.robolectric.RobolectricTestRunner;
import org.robolectric.annotation.Config;
import org.robolectric.shadows.ShadowNetworkCapabilities;

@RunWith(RobolectricTestRunner.class)
@Config(sdk = 34)
public class LineTest {
    private static final long MIN = 60_000;
    private Context c;

    /** @param caps NOT_METERED, NOT_ROAMING 가운데 있는 것 */
    static void net(Context c, int transport, int... caps) {
        ConnectivityManager m = c.getSystemService(ConnectivityManager.class);
        NetworkCapabilities k = ShadowNetworkCapabilities.newInstance();
        shadowOf(k).addTransportType(transport);
        shadowOf(k).addCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET);
        for (int x : caps) shadowOf(k).addCapability(x);
        shadowOf(m).setNetworkCapabilities(m.getActiveNetwork(), k);
    }

    static void wifi(Context c) {
        net(c, NetworkCapabilities.TRANSPORT_WIFI, NetworkCapabilities.NET_CAPABILITY_NOT_METERED);
    }

    static void cell(Context c) {
        net(c, NetworkCapabilities.TRANSPORT_CELLULAR, NetworkCapabilities.NET_CAPABILITY_NOT_ROAMING);
    }

    private void saver(boolean on) {
        shadowOf(c.getSystemService(PowerManager.class)).setIsPowerSaveMode(on);
    }

    private void plug(boolean on) {
        c.sendStickyBroadcast(new Intent(Intent.ACTION_BATTERY_CHANGED).putExtra(BatteryManager.EXTRA_PLUGGED, on ? BatteryManager.BATTERY_PLUGGED_AC : 0));
    }

    @Before
    public void start() {
        c = ApplicationProvider.getApplicationContext();
        saver(false);
        plug(false);
    }

    @Test
    public void 셀룰러와_요금이_드는_와이파이와_로밍을_가린다() {
        wifi(c);
        assertEquals("wifi", Line.net(c));
        net(c, NetworkCapabilities.TRANSPORT_WIFI);
        assertEquals("cell", Line.net(c));
        cell(c);
        assertEquals("cell", Line.net(c));
        // 요금제가 무제한이라고 알려 주는 셀룰러도 셀룰러로 본다
        net(c, NetworkCapabilities.TRANSPORT_CELLULAR, NetworkCapabilities.NET_CAPABILITY_NOT_ROAMING, NetworkCapabilities.NET_CAPABILITY_NOT_METERED);
        assertEquals("cell", Line.net(c));
        net(c, NetworkCapabilities.TRANSPORT_CELLULAR);
        assertEquals("roam", Line.net(c));
        shadowOf(c.getSystemService(ConnectivityManager.class)).setNetworkCapabilities(c.getSystemService(ConnectivityManager.class).getActiveNetwork(), ShadowNetworkCapabilities.newInstance());
        assertEquals("none", Line.net(c));
    }

    @Test
    public void 와이파이에서는_늘_셀룰러와_절전_모드에서는_한_시간에_한_번_동기화한다() {
        long now = 1_800_000_000_000L;
        wifi(c);
        Line.pulled(c, now);
        assertTrue(Line.due(c, now + 15 * MIN));
        cell(c);
        assertFalse(Line.due(c, now + 15 * MIN));
        assertFalse(Line.due(c, now + 45 * MIN));
        assertTrue(Line.due(c, now + 59 * MIN));
        assertTrue("시계를 뒤로 돌렸다", Line.due(c, now - MIN));
        wifi(c);
        saver(true);
        assertFalse(Line.due(c, now + 30 * MIN));
        assertTrue(Line.due(c, now + 60 * MIN));
    }

    @Test
    public void 충전기에서_뺀_뒤의_동기화만_센다() throws Exception {
        long now = 1_800_000_000_000L;
        Line.worked(c, now, 2000);
        Line.worked(c, now + 15 * MIN, 3000);
        JSONObject w = Line.worked(c, now + 20 * MIN);
        assertEquals(2, w.getInt("count"));
        assertEquals(5000, w.getLong("ms"));
        assertEquals(now, w.getLong("since"));
        assertTrue(w.getDouble("mah") >= 0);
        plug(true);
        Line.worked(c, now + 30 * MIN, 1000);
        assertEquals(0, Line.worked(c, now + 31 * MIN).getInt("count"));
        plug(false);
        Line.worked(c, now + 60 * MIN, 1500);
        w = Line.worked(c, now + 61 * MIN);
        assertEquals(1, w.getInt("count"));
        assertEquals(1500, w.getLong("ms"));
        assertEquals(now + 30 * MIN, w.getLong("since"));
    }

    @Test
    public void 화면에_알릴_것을_모은다() throws Exception {
        cell(c);
        saver(true);
        JSONObject s = Line.state(c);
        assertEquals("cell", s.getString("net"));
        assertTrue(s.getBoolean("saver"));
        assertFalse(s.getBoolean("plugged"));
        assertTrue(s.getLong("free") >= 0);
    }
}
