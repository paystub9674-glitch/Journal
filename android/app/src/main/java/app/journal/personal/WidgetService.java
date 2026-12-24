package app.journal.personal;

import android.content.Context;
import android.content.Intent;
import android.widget.RemoteViews;
import android.widget.RemoteViewsService;
import java.util.Collections;
import java.util.List;

/** 위젯의 목록에 줄을 하나씩 내준다 */
public class WidgetService extends RemoteViewsService {
    @Override
    public RemoteViewsFactory onGetViewFactory(Intent intent) {
        return new Rows(getApplicationContext(), intent.getStringExtra(Widgets.EXTRA_KIND));
    }

    static final class Rows implements RemoteViewsFactory {
        private final Context c;
        private final String kind;
        private List<Widgets.Row> rows = Collections.emptyList();

        Rows(Context c, String kind) {
            this.c = c;
            this.kind = kind;
        }

        @Override public void onCreate() {}
        @Override public void onDestroy() {}

        @Override
        public void onDataSetChanged() {
            rows = Widgets.rows(c, kind, System.currentTimeMillis());
        }

        @Override
        public int getCount() {
            return rows.size();
        }

        @Override
        public RemoteViews getViewAt(int i) {
            // 목록이 줄어드는 사이에 옛 번호로 물을 수 있다
            return i < rows.size() ? Widgets.view(c, rows.get(i)) : null;
        }

        @Override public RemoteViews getLoadingView() { return null; }
        @Override public int getViewTypeCount() { return 4; }
        @Override public long getItemId(int i) { return i; }
        @Override public boolean hasStableIds() { return false; }
    }
}
