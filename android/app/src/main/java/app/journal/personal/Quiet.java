package app.journal.personal;

import android.content.Context;
import org.json.JSONObject;

/** 화면 없는 페이지에 하는 일. 상주 서비스는 이것만 알고, 진짜는 ResidentPage다. */
interface Quiet {
    boolean ready();

    void tick(JSONObject what);

    /** 살아 있는지 묻는다. 얼어 있으면 답이 오지 않는다 */
    void probe(Runnable answer);

    /** 페이지를 그리는 쪽을 끝낸다. @return 끝냈으면 true */
    boolean terminate();

    void close();

    interface Opener {
        Quiet open(Context c, ResidentPage.Host host);
    }
}
