package app.journal.personal;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

/** 알람 시각, 재부팅, 앱 업데이트, 시간대 변경 때 불린다. */
public class TickReceiver extends BroadcastReceiver {
    @Override
    public void onReceive(Context context, Intent intent) {
        Reminders.tick(context);
        Tidy.tick(context);
        Resident.ensure(context);
    }
}
