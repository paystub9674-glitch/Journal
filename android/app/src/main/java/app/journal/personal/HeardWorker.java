package app.journal.personal;

import android.content.Context;
import androidx.annotation.NonNull;
import androidx.work.Worker;
import androidx.work.WorkerParameters;

/** 인터넷이 될 때 모아 둔 알림을 노트로 적는다. */
public class HeardWorker extends Worker {
    public HeardWorker(@NonNull Context c, @NonNull WorkerParameters p) {
        super(c, p);
    }

    @NonNull
    @Override
    public Result doWork() {
        return Heard.run(getApplicationContext(), getInputData().getBoolean("talk", false)) ? Result.success() : Result.retry();
    }
}
