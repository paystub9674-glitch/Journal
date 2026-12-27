package app.journal.personal;

import android.content.Context;
import androidx.annotation.NonNull;
import androidx.work.Worker;
import androidx.work.WorkerParameters;

/** 인터넷이 될 때 모아 둔 결제와 물품을 가계부에 적는다. */
public class HeardWorker extends Worker {
    public HeardWorker(@NonNull Context c, @NonNull WorkerParameters p) {
        super(c, p);
    }

    @NonNull
    @Override
    public Result doWork() {
        try {
            return Heard.run(getApplicationContext()) ? Result.success() : Result.retry();
        } catch (RuntimeException e) {
            Faults.keep(getApplicationContext(), "결제 알림을 가계부에 적기", e);
            return Result.failure();
        }
    }
}
