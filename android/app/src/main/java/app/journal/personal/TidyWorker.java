package app.journal.personal;

import android.content.Context;
import androidx.annotation.NonNull;
import androidx.work.Worker;
import androidx.work.WorkerParameters;

/** 인터넷이 이어졌을 때 업무위키 정리를 시작한다. */
public class TidyWorker extends Worker {
    public TidyWorker(@NonNull Context c, @NonNull WorkerParameters p) {
        super(c, p);
    }

    @NonNull
    @Override
    public Result doWork() {
        try {
            switch (Tidy.run(getApplicationContext(), getRunAttemptCount())) {
                case RETRY: return Result.retry();
                case FAILED: return Result.failure();
                default: return Result.success();
            }
        } catch (RuntimeException e) {
            Faults.keep(getApplicationContext(), "정리 시작하기", e);
            return Result.failure();
        }
    }
}
