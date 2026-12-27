package app.journal.personal;

import android.app.Application;

public class App extends Application {
    @Override
    public void onCreate() {
        super.onCreate();
        Faults.watch(this);
    }
}
