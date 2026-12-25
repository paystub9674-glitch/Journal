package app.journal.personal;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;
import static org.robolectric.Shadows.shadowOf;

import android.content.Context;
import android.os.Vibrator;
import android.view.HapticFeedbackConstants;
import android.view.View;
import androidx.test.core.app.ApplicationProvider;
import java.util.ArrayList;
import java.util.List;
import org.junit.Test;
import org.junit.runner.RunWith;
import org.robolectric.RobolectricTestRunner;
import org.robolectric.annotation.Config;

/** 메모를 들고 놓을 때의 진동 */
@RunWith(RobolectricTestRunner.class)
public class HapticTest {
    private final Context c = ApplicationProvider.getApplicationContext();
    private final List<Integer> felt = new ArrayList<>();

    private View page(boolean works) {
        return new View(c) {
            @Override
            public boolean performHapticFeedback(int feel) {
                felt.add(feel);
                return works;
            }
        };
    }

    private boolean vibrating() {
        return shadowOf(c.getSystemService(Vibrator.class)).isVibrating();
    }

    private void all(View v) {
        for (String k : new String[] {"lift", "drop", "back"}) RemindersPlugin.buzz(v, k);
    }

    @Test
    @Config(sdk = 34)
    public void 시스템이_정한_느낌으로_떤다() {
        all(page(true));
        assertEquals(List.of(HapticFeedbackConstants.DRAG_START, HapticFeedbackConstants.CONFIRM, HapticFeedbackConstants.VIRTUAL_KEY), felt);
        assertFalse(vibrating());
    }

    @Test
    @Config(sdk = 34)
    public void 시스템이_떨지_않으면_진동기를_울린다() {
        shadowOf(c.getSystemService(Vibrator.class)).setHasVibrator(false);
        RemindersPlugin.buzz(page(false), "drop");
        assertFalse(vibrating());
        shadowOf(c.getSystemService(Vibrator.class)).setHasVibrator(true);
        for (String k : new String[] {"lift", "drop", "back"}) {
            RemindersPlugin.buzz(page(false), k);
            assertTrue(shadowOf(c.getSystemService(Vibrator.class)).getEffectId() >= 0 || vibrating());
        }
    }
}
