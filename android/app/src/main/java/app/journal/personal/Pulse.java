package app.journal.personal;

/**
 * 상주 기기의 페이지가 살아 있는지 셈한다. 시각은 모두 SystemClock.elapsedRealtime이다.
 * 화면이 꺼진 동안 안드로이드가 페이지를 그리는 쪽(앱 화면과 함께 쓰는 프로세스 하나)을 얼릴 수 있다.
 * 얼면 물어도 대답이 없고, 페이지만 새로 열어도 얼어 있는 쪽에 다시 붙는다.
 */
final class Pulse {
    /** 살아 있는지 물은 뒤 이만큼 답이 없으면 언 것으로 본다 */
    static final long LATE = 75_000;
    /** 페이지를 열고 이만큼 지나도 준비되지 않으면 시작하지 못한 것으로 본다. 막힌 저장소는 2분이면 풀린다 */
    static final long LOAD = 3 * 60_000;
    /** 일하는 동안 이만큼 소식이 없으면 무엇인가에 막힌 것으로 본다. 백업과 동기화는 한 걸음마다 소식을 보낸다. */
    static final long SILENT = 10 * 60_000;

    private boolean loading;
    private long opened;
    private boolean asked;
    private long at;
    private long heard;
    /** 되살린 뒤로 한 차례도 마치지 못한 채 또 멈춘 수 */
    private int row;

    /** 페이지를 열었거나, 페이지가 스스로 새로 열리고 있다. 그 전에 물은 것의 답은 오지 않을 수 있다 */
    void load(long now) {
        loading = true;
        asked = false;
        opened = heard = now;
    }

    void ready(long now) {
        loading = false;
        news(now);
    }

    /** 일하고 있다는 소식을 들었다. 소식을 보냈으면 얼지 않은 것이므로 물은 것의 답으로도 친다 */
    void news(long now) {
        heard = now;
        asked = false;
    }

    /** 새 일을 맡겼다 */
    void work(long now) {
        heard = now;
    }

    /** @return 지금 살아 있는지 물어도 되면 true. 앞서 물은 것의 답을 기다리는 중이면 묻지 않는다 */
    boolean ask(long now) {
        if (asked) return false;
        asked = true;
        at = now;
        return true;
    }

    void answer() {
        asked = false;
    }

    boolean stuck(long now, boolean busy) {
        return (asked && now - at > LATE) || (loading ? now - opened > LOAD : busy && now - heard > SILENT);
    }

    /** 묻는 말에는 답하는데 준비되지 않는다. 언 것이 아니라 시작하다 실패했다 */
    boolean refused() {
        return loading && !asked;
    }

    /** 되살린다. @return 이어서 몇 번째인지. 처음이면 1 */
    int again() {
        return ++row;
    }

    /** 한 차례를 마쳤다 */
    void done() {
        row = 0;
    }
}
