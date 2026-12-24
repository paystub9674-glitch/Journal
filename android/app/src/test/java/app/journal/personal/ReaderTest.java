package app.journal.personal;

import static org.junit.Assert.assertEquals;

import com.google.mlkit.vision.digitalink.recognition.Ink;
import java.util.List;
import org.json.JSONArray;
import org.junit.Test;
import org.junit.runner.RunWith;
import org.robolectric.RobolectricTestRunner;
import org.robolectric.annotation.Config;

@RunWith(RobolectricTestRunner.class)
@Config(sdk = 34)
public class ReaderTest {
    private static List<Ink.Point> points(Ink ink, int i) {
        return ((Ink.Stroke) ink.getStrokes().get(i)).getPoints();
    }

    @Test
    public void 화면에서_넘긴_획을_그대로_옮긴다() throws Exception {
        Ink ink = ReaderPlugin.inkOf(new JSONArray("[[0,1.5,0,3,4,20],[7,8,120]]"));
        assertEquals(2, ink.getStrokes().size());
        Ink.Point p = points(ink, 0).get(1);
        assertEquals(3f, p.getX(), 0);
        assertEquals(4f, p.getY(), 0);
        assertEquals(Long.valueOf(20), p.getTimestamp());
        assertEquals(1, points(ink, 1).size());
    }
}
