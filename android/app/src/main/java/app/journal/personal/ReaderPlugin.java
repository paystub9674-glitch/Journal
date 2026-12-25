package app.journal.personal;

import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.net.ConnectivityManager;
import android.util.Base64;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.google.mlkit.common.model.DownloadConditions;
import com.google.mlkit.common.model.RemoteModelManager;
import com.google.mlkit.vision.common.InputImage;
import com.google.mlkit.vision.digitalink.recognition.DigitalInkRecognition;
import com.google.mlkit.vision.digitalink.recognition.DigitalInkRecognitionModel;
import com.google.mlkit.vision.digitalink.recognition.DigitalInkRecognitionModelIdentifier;
import com.google.mlkit.vision.digitalink.recognition.DigitalInkRecognizer;
import com.google.mlkit.vision.digitalink.recognition.DigitalInkRecognizerOptions;
import com.google.mlkit.vision.digitalink.recognition.Ink;
import com.google.mlkit.vision.digitalink.recognition.RecognitionContext;
import com.google.mlkit.vision.digitalink.recognition.WritingArea;
import com.google.mlkit.vision.text.TextRecognition;
import com.google.mlkit.vision.text.TextRecognizer;
import com.google.mlkit.vision.text.korean.KoreanTextRecognizerOptions;
import java.util.List;
import java.util.stream.Collectors;
import org.json.JSONArray;
import org.json.JSONException;

/** 손으로 쓴 글과 사진 속 글자를 읽는다. 인식은 모두 기기 안에서 한다. */
@CapacitorPlugin(name = "Reader")
public class ReaderPlugin extends Plugin {
    private final DigitalInkRecognitionModel model = DigitalInkRecognitionModel.builder(DigitalInkRecognitionModelIdentifier.KO).build();
    /** 돌려줄 후보의 수. 고쳐 준 낱말이 두 번째 후보에 있을 때가 많다. */
    private static final int MOST = 5;
    private DigitalInkRecognizer hand;
    private TextRecognizer print;

    /** ink: 손글씨 자료를 받아 두었는지, metered: 데이터 요금이 드는 연결인지 */
    @PluginMethod
    public void status(PluginCall call) {
        RemoteModelManager.getInstance().isModelDownloaded(model)
            .addOnSuccessListener(on -> call.resolve(new JSObject()
                .put("ink", (boolean) on)
                .put("metered", getContext().getSystemService(ConnectivityManager.class).isActiveNetworkMetered())))
            .addOnFailureListener(e -> call.reject("글자 인식을 쓸 수 없습니다", e));
    }

    /** 손글씨 인식 자료를 받는다. 처음 한 번만 필요하다. */
    @PluginMethod
    public void prepare(PluginCall call) {
        RemoteModelManager.getInstance().download(model, new DownloadConditions.Builder().build())
            .addOnSuccessListener(x -> call.resolve())
            .addOnFailureListener(e -> call.reject("손글씨 인식 자료를 받지 못했습니다", e));
    }

    /** strokes: 획마다 [x, y, 밀리초, x, y, 밀리초, …]. 한 줄씩 넘긴다. */
    static Ink inkOf(JSONArray strokes) throws JSONException {
        Ink.Builder ink = Ink.builder();
        for (int i = 0; i < strokes.length(); i++) {
            JSONArray p = strokes.getJSONArray(i);
            Ink.Stroke.Builder s = Ink.Stroke.builder();
            for (int k = 0; k + 2 < p.length(); k += 3)
                s.addPoint(Ink.Point.create((float) p.getDouble(k), (float) p.getDouble(k + 1), p.getLong(k + 2)));
            ink.addStroke(s.build());
        }
        return ink.build();
    }

    /** text: 가장 그럴듯한 글, more: 나머지 후보들 */
    static JSObject answer(List<String> all) {
        return new JSObject()
            .put("text", all.isEmpty() ? "" : all.get(0))
            .put("more", new JSArray(all.subList(Math.min(1, all.size()), all.size())));
    }

    @PluginMethod
    public void ink(PluginCall call) {
        try {
            JSArray strokes = call.getArray("strokes");
            if (hand == null) hand = DigitalInkRecognition.getClient(DigitalInkRecognizerOptions.builder(model).setMaxResultCount(MOST).build());
            RecognitionContext about = RecognitionContext.builder()
                .setPreContext(call.getString("before", ""))
                .setWritingArea(new WritingArea(call.getFloat("w"), call.getFloat("h")))
                .build();
            hand.recognize(inkOf(strokes), about)
                .addOnSuccessListener(r -> call.resolve(answer(r.getCandidates().stream().map(c -> c.getText()).collect(Collectors.toList()))))
                .addOnFailureListener(e -> call.reject("손글씨를 읽지 못했습니다", e));
        } catch (JSONException e) {
            call.reject("필기를 읽지 못했습니다", e);
        }
    }

    /** data: JPEG를 base64로 바꾼 것 */
    @PluginMethod
    public void image(PluginCall call) {
        byte[] b = Base64.decode(call.getString("data", ""), Base64.DEFAULT);
        Bitmap bmp = BitmapFactory.decodeByteArray(b, 0, b.length);
        if (bmp == null) {
            call.reject("사진을 열지 못했습니다");
            return;
        }
        if (print == null) print = TextRecognition.getClient(new KoreanTextRecognizerOptions.Builder().build());
        print.process(InputImage.fromBitmap(bmp, 0))
            .addOnSuccessListener(t -> call.resolve(new JSObject().put("text", t.getText())))
            .addOnFailureListener(e -> call.reject("사진 속 글자를 읽지 못했습니다", e));
    }

    @Override
    protected void handleOnDestroy() {
        if (hand != null) hand.close();
        if (print != null) print.close();
        hand = null;
        print = null;
    }
}
