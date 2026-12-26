package app.journal.personal;

import static org.junit.Assert.assertEquals;

import android.view.InputDevice;
import android.view.MotionEvent;
import java.util.ArrayList;
import java.util.List;
import org.junit.Test;
import org.junit.runner.RunWith;
import org.robolectric.RobolectricTestRunner;
import org.robolectric.annotation.Config;

@RunWith(RobolectricTestRunner.class)
@Config(sdk = 34)
public class PenButtonTest {
    private static final int BUTTON = MotionEvent.BUTTON_STYLUS_PRIMARY;
    private final PenButton pen = new PenButton();
    private final List<String> got = new ArrayList<>();

    private static MotionEvent event(int tool, int action, long time, float x, int buttons) {
        MotionEvent.PointerProperties who = new MotionEvent.PointerProperties();
        who.id = 0;
        who.toolType = tool;
        MotionEvent.PointerCoords at = new MotionEvent.PointerCoords();
        at.x = x;
        at.y = 5;
        at.pressure = 0.4f;
        return MotionEvent.obtain(100, time, action, 1, new MotionEvent.PointerProperties[] { who }, new MotionEvent.PointerCoords[] { at },
            0, buttons, 1, 1, 7, 0, InputDevice.SOURCE_STYLUS, 0);
    }

    /** 넘어온 입력을 '동작 도구 x(중간 점 수)'로 적는다 */
    private void put(MotionEvent e) {
        pen.dispatch(e, (x) -> {
            assertEquals(0, x.getButtonState());
            assertEquals(0.4f, x.getPressure(), 0.001);
            got.add(MotionEvent.actionToString(x.getActionMasked()).substring(7) + (x.getToolType(0) == MotionEvent.TOOL_TYPE_ERASER ? " 지우개 " : " 펜 ")
                + (int) x.getX() + (x.getHistorySize() > 0 ? "(" + x.getHistorySize() + ")" : ""));
        });
    }
    private void put(int action, long time, float x, int buttons) {
        put(event(MotionEvent.TOOL_TYPE_STYLUS, action, time, x, buttons));
    }

    @Test
    public void 버튼을_누르고_그으면_지우개로_넘긴다() {
        put(MotionEvent.ACTION_DOWN, 100, 1, BUTTON);
        MotionEvent m = event(MotionEvent.TOOL_TYPE_STYLUS, MotionEvent.ACTION_MOVE, 108, 2, BUTTON);
        MotionEvent.PointerCoords at = new MotionEvent.PointerCoords();
        at.x = 3;
        at.pressure = 0.4f;
        m.addBatch(116, new MotionEvent.PointerCoords[] { at }, 0);
        put(m);
        put(MotionEvent.ACTION_UP, 120, 3, BUTTON);
        assertEquals(List.of("DOWN 지우개 1", "MOVE 지우개 2", "MOVE 지우개 3", "UP 지우개 3"), got);
    }

    /** 웹 화면은 묶인 점 가운데 마지막 것만 받으므로, 버튼 없이 쓸 때도 하나씩 때에 맞춰 보낸다 */
    @Test
    public void 묶여_온_점을_빠짐없이_하나씩_보낸다() {
        put(MotionEvent.ACTION_DOWN, 100, 1, 0);
        MotionEvent m = event(MotionEvent.TOOL_TYPE_STYLUS, MotionEvent.ACTION_MOVE, 104, 2, 0);
        for (int i = 1; i <= 2; i++) {
            MotionEvent.PointerCoords at = new MotionEvent.PointerCoords();
            at.x = 2 + i;
            at.pressure = 0.4f;
            m.addBatch(104 + i * 4, new MotionEvent.PointerCoords[] { at }, 0);
        }
        List<Long> times = new ArrayList<>();
        pen.dispatch(MotionEvent.obtain(m), (x) -> times.add(x.getEventTime()));
        put(m);
        put(MotionEvent.ACTION_UP, 120, 4, 0);
        assertEquals(List.of(104L, 108L, 112L), times);
        assertEquals(List.of("DOWN 펜 1", "MOVE 펜 2", "MOVE 펜 3", "MOVE 펜 4", "UP 펜 4"), got);
    }

    @Test
    public void 버튼을_누르지_않으면_그대로_넘긴다() {
        MotionEvent d = event(MotionEvent.TOOL_TYPE_STYLUS, MotionEvent.ACTION_DOWN, 100, 1, 0);
        pen.dispatch(d, (x) -> assertEquals(System.identityHashCode(d), System.identityHashCode(x)));
        put(MotionEvent.ACTION_MOVE, 110, 2, 0);
        put(MotionEvent.ACTION_UP, 120, 3, 0);
        assertEquals(List.of("MOVE 펜 2", "UP 펜 3"), got);
    }

    @Test
    public void 긋는_도중에_누르거나_떼면_획을_끊고_잇는다() {
        put(MotionEvent.ACTION_DOWN, 100, 1, 0);
        put(MotionEvent.ACTION_MOVE, 110, 2, BUTTON);
        put(MotionEvent.ACTION_MOVE, 120, 3, BUTTON);
        put(MotionEvent.ACTION_MOVE, 130, 4, 0);
        put(MotionEvent.ACTION_MOVE, 140, 5, 0);
        put(MotionEvent.ACTION_UP, 150, 6, 0);
        assertEquals(List.of("DOWN 펜 1", "UP 펜 2", "DOWN 지우개 2", "MOVE 지우개 3", "UP 지우개 4", "DOWN 펜 4", "MOVE 펜 5", "UP 펜 6"), got);
    }

    @Test
    public void 옛_삼성_기기의_버튼_번호도_알아듣는다() {
        put(211, 100, 1, 0);
        put(213, 110, 2, 0);
        put(212, 120, 3, 0);
        put(MotionEvent.ACTION_DOWN, 200, 4, 0);
        assertEquals(List.of("DOWN 지우개 1", "MOVE 지우개 2", "UP 지우개 3"), got.subList(0, 3));
        assertEquals("DOWN 펜 4", got.get(3));
    }

    @Test
    public void 손가락과_마우스는_건드리지_않는다() {
        for (int tool : new int[] { MotionEvent.TOOL_TYPE_FINGER, MotionEvent.TOOL_TYPE_MOUSE }) {
            MotionEvent e = event(tool, MotionEvent.ACTION_DOWN, 100, 1, tool == MotionEvent.TOOL_TYPE_MOUSE ? MotionEvent.BUTTON_SECONDARY : 0);
            int[] n = { 0 };
            pen.dispatch(e, (x) -> { n[0]++; assertEquals(System.identityHashCode(e), System.identityHashCode(x)); });
            assertEquals(1, n[0]);
        }
    }
}
