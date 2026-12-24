package app.journal.personal;

import android.os.Bundle;
import android.view.MotionEvent;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    private final PenButton pen = new PenButton();

    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(RemindersPlugin.class);
        registerPlugin(ReaderPlugin.class);
        registerPlugin(WebPagesPlugin.class);
        super.onCreate(savedInstanceState);
    }

    @Override
    public boolean dispatchTouchEvent(MotionEvent e) {
        boolean[] used = { false };
        pen.dispatch(e, (x) -> used[0] |= super.dispatchTouchEvent(x));
        return used[0];
    }
}
