package app.journal.personal;

import android.view.InputDevice;
import android.view.MotionEvent;
import java.util.function.Consumer;

/**
 * S펜의 옆 버튼을 누르고 그으면 지우개로 쓴 것처럼 바꿔 웹 화면에 넘긴다.
 *
 * 웹 화면(크로미움)은 옆 버튼을 누른 펜을 글자 고르기로 보고 그 입력을 화면에 알려 주지 않는다. 그래서 웹 화면이
 * 받기 전에 버튼을 뗀 '지우개 쪽 펜'으로 바꾼다. 긋는 도중에 버튼을 누르거나 떼면 그 자리에서 획을 끊고 새로 잇는다.
 */
final class PenButton {
    private static final int BUTTONS = MotionEvent.BUTTON_STYLUS_PRIMARY | MotionEvent.BUTTON_STYLUS_SECONDARY | MotionEvent.BUTTON_SECONDARY;
    /** 옛 삼성 기기는 버튼을 누른 채 닿으면 이 번호로 알려 준다 */
    private static final int SAMSUNG_DOWN = 211;

    /** 펜이 화면에 닿아 있는지, 그 획을 지우개로 넘기고 있는지 */
    private boolean down;
    private boolean erasing;
    private long downTime;

    void dispatch(MotionEvent e, Consumer<MotionEvent> to) {
        int tool = e.getToolType(0);
        if (tool != MotionEvent.TOOL_TYPE_STYLUS && tool != MotionEvent.TOOL_TYPE_ERASER || e.getPointerCount() != 1) {
            down = erasing = false;
            to.accept(e);
            return;
        }
        int action = e.getActionMasked();
        boolean samsung = action >= SAMSUNG_DOWN && action <= SAMSUNG_DOWN + 3;
        // 211 닿음, 212 뗌, 213 움직임, 214 취소
        if (samsung) action = action == 211 ? MotionEvent.ACTION_DOWN : action == 212 ? MotionEvent.ACTION_UP : action == 213 ? MotionEvent.ACTION_MOVE : MotionEvent.ACTION_CANCEL;
        boolean held = samsung || (e.getButtonState() & BUTTONS) != 0;

        if (action == MotionEvent.ACTION_DOWN) {
            down = true;
            erasing = held;
            downTime = e.getDownTime();
        } else if (action == MotionEvent.ACTION_MOVE && down && held != erasing) {
            // 뗀 자리와 새로 닿은 자리가 같아야 지워지지 않은 틈이 남지 않는다
            send(e, MotionEvent.ACTION_UP, to);
            erasing = held;
            downTime = e.getEventTime();
            send(e, MotionEvent.ACTION_DOWN, to);
            return;
        }
        if (!erasing && !samsung && downTime == e.getDownTime()) to.accept(e);
        else copy(e, action, to);
        if (action == MotionEvent.ACTION_UP || action == MotionEvent.ACTION_CANCEL) down = erasing = false;
    }

    /** 그 순간의 한 점만 보낸다 */
    private void send(MotionEvent e, int action, Consumer<MotionEvent> to) {
        MotionEvent.PointerCoords[] at = { new MotionEvent.PointerCoords() };
        e.getPointerCoords(0, at[0]);
        MotionEvent n = make(e, action, e.getEventTime(), at);
        to.accept(n);
        n.recycle();
    }

    /** 빠르게 그을 때 한 이벤트에 모여 오는 중간 점들까지 옮긴다 */
    private void copy(MotionEvent e, int action, Consumer<MotionEvent> to) {
        MotionEvent.PointerCoords[] at = { new MotionEvent.PointerCoords() };
        MotionEvent n = null;
        for (int h = 0; h < e.getHistorySize(); h++) {
            e.getHistoricalPointerCoords(0, h, at[0]);
            if (n == null) n = make(e, action, e.getHistoricalEventTime(h), at);
            else n.addBatch(e.getHistoricalEventTime(h), at, 0);
        }
        e.getPointerCoords(0, at[0]);
        if (n == null) n = make(e, action, e.getEventTime(), at);
        else n.addBatch(e.getEventTime(), at, 0);
        to.accept(n);
        n.recycle();
    }

    private MotionEvent make(MotionEvent e, int action, long time, MotionEvent.PointerCoords[] at) {
        MotionEvent.PointerProperties[] who = { new MotionEvent.PointerProperties() };
        e.getPointerProperties(0, who[0]);
        who[0].toolType = erasing ? MotionEvent.TOOL_TYPE_ERASER : MotionEvent.TOOL_TYPE_STYLUS;
        return MotionEvent.obtain(downTime, time, action, 1, who, at, 0, 0, e.getXPrecision(), e.getYPrecision(),
            e.getDeviceId(), e.getEdgeFlags(), e.getSource() == 0 ? InputDevice.SOURCE_STYLUS : e.getSource(), e.getFlags());
    }
}
