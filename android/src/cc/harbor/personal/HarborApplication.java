package cc.harbor.personal;

import android.app.Application;

public final class HarborApplication extends Application {
    @Override public void onCreate() {
        super.onCreate();
        Thread.UncaughtExceptionHandler previous = Thread.getDefaultUncaughtExceptionHandler();
        Thread.setDefaultUncaughtExceptionHandler((thread, error) -> {
            PhoneDiagnostics.failure(this, "uncaught Java exception", error);
            if (previous != null) previous.uncaughtException(thread, error);
        });
    }
}
