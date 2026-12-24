package app.journal.personal;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

public class ActionReceiver extends BroadcastReceiver {
    @Override
    public void onReceive(Context context, Intent intent) {
        String id = intent.getStringExtra(Reminders.EXTRA_ID);
        String action = intent.getAction();
        if (id == null || action == null) return;
        if (action.startsWith(Bought.ACTION)) {
            Bought.answered(context, id, intent);
            return;
        }
        Reminders.act(context, id, action.startsWith("snooze:"));
        RemindersPlugin.wake();
    }
}
