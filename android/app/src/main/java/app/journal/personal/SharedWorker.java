package app.journal.personal;

import android.content.Context;
import androidx.annotation.NonNull;
import androidx.work.Worker;
import androidx.work.WorkerParameters;

/** 공유로 받은 것을 드롭박스에 올린다 */
public class SharedWorker extends Worker {
    public SharedWorker(@NonNull Context c, @NonNull WorkerParameters p) {
        super(c, p);
    }

    @NonNull
    @Override
    public Result doWork() {
        return Shared.send(getApplicationContext()) ? Result.success() : Result.retry();
    }
}
