"""앱의 글꼴을 만든다. 나눔스퀘어 네오에 두 가지를 더한다.

  1. 네오에는 없고 나눔스퀘어라운드에는 있는 글자(그리스 문자, 키릴 문자, 가나, § 같은 것)
  2. 폭이 모두 같은 숫자(tnum). 네오의 숫자는 폭이 제각각이라 가계부와 달력의 줄이 어긋난다

    pip install fonttools brotli
    python tools/font/make.py 네오R.ttf 네오B.ttf 라운드R 라운드B

네오는 npm의 nanumsquareneo 0.0.5(ttf/NanumSquareNeo-bRg.ttf와 cBd.ttf)에서, 라운드는 9.3.0까지의 src/fonts에서 꺼냈다.
둘 다 네이버가 SIL Open Font License 1.1로 배포하므로 고친 것도 같은 라이선스를 따른다(src/fonts/OFL.txt).
"""

import gzip
import io
import sys
from pathlib import Path

from fontTools.feaLib.builder import addOpenTypeFeaturesFromString
from fontTools.pens.boundsPen import BoundsPen
from fontTools.pens.recordingPen import DecomposingRecordingPen
from fontTools.pens.transformPen import TransformPen
from fontTools.pens.ttGlyphPen import TTGlyphPen
from fontTools.ttLib import TTFont

ROOT = Path(__file__).resolve().parents[2]
#: 폭이 같은 숫자의 폭. 가장 넓은 숫자(716)보다 조금 좁아도 좌우의 빈칸이 넉넉하다
DIGIT = 690


def drawn(font: TTFont) -> set[int]:
    """모양이 있는 글자. 라운드는 드문 한글 8,693자가 있다고 적혀 있지만 빈칸이다"""
    glyphs = font.getGlyphSet()
    out = set()
    for code, name in font.getBestCmap().items():
        pen = BoundsPen(glyphs)
        glyphs[name].draw(pen)
        if pen.bounds is not None:
            out.add(code)
    return out


def add(font: TTFont, name: str, source: TTFont, of: str, width: int, shift: int = 0) -> None:
    glyphs = source.getGlyphSet()
    flat = DecomposingRecordingPen(glyphs)
    glyphs[of].draw(flat)
    pen = TTGlyphPen(None)
    flat.replay(TransformPen(pen, (1, 0, 0, 1, shift, 0)))
    glyph = pen.glyph()
    font["glyf"][name] = glyph
    glyph.recalcBounds(font["glyf"])
    font["hmtx"][name] = (width, getattr(glyph, "xMin", 0))
    if "vmtx" in font:
        font["vmtx"][name] = font["vmtx"][font.getBestCmap()[ord("가")]]


def make(neo: str, round_: str) -> TTFont:
    font, old = TTFont(neo), TTFont(round_)
    names, widths = old.getBestCmap(), old["hmtx"]
    more = sorted(drawn(old) - drawn(font))
    for code in more:
        name = f"old{code:04X}"
        add(font, name, old, names[code], widths[names[code]][0])
        for table in font["cmap"].tables:
            if table.isUnicode():
                table.cmap[code] = name
    mine = font.getBestCmap()
    pairs = []
    for digit in "0123456789":
        name = mine[ord(digit)]
        add(font, f"{name}.tnum", font, name, DIGIT, round((DIGIT - font["hmtx"][name][0]) / 2))
        pairs.append(f"sub {name} by {name}.tnum;")
    keep = font["GSUB"]
    addOpenTypeFeaturesFromString(font, f"languagesystem DFLT dflt; feature tnum {{ {' '.join(pairs)} }} tnum;", tables=["GSUB"])
    merge(keep, font["GSUB"])
    font["GSUB"] = keep
    # 이름을 적지 않은 글자가 없게 한다
    font["post"].formatType = 3.0
    return font


def merge(into, more) -> None:
    """tnum 하나만 든 표를 원래 표에 옮긴다. 모든 말과 글자에서 쓰이게 한다"""
    a, b = into.table, more.table
    at = len(a.LookupList.Lookup)
    a.LookupList.Lookup.extend(b.LookupList.Lookup)
    a.LookupList.LookupCount = len(a.LookupList.Lookup)
    [record] = b.FeatureList.FeatureRecord
    record.Feature.LookupListIndex = [i + at for i in record.Feature.LookupListIndex]
    records = [*a.FeatureList.FeatureRecord, record]
    here = len(records) - 1
    for script in a.ScriptList.ScriptRecord:
        langs = [script.Script.DefaultLangSys, *(x.LangSys for x in script.Script.LangSysRecord)]
        for lang in filter(None, langs):
            lang.FeatureIndex.append(here)
    # 이름 차례로 놓고, 적혀 있던 번호도 함께 바꾼다
    order = sorted(range(len(records)), key=lambda i: records[i].FeatureTag)
    a.FeatureList.FeatureRecord = [records[i] for i in order]
    a.FeatureList.FeatureCount = len(records)
    for script in a.ScriptList.ScriptRecord:
        for lang in filter(None, [script.Script.DefaultLangSys, *(x.LangSys for x in script.Script.LangSysRecord)]):
            lang.FeatureIndex = sorted(order.index(i) for i in lang.FeatureIndex)
            lang.FeatureCount = len(lang.FeatureIndex)


def save(font: TTFont, name: str) -> None:
    font.flavor = "woff2"
    font.save(ROOT / f"src/fonts/{name}.woff2")
    # PDF에 넣을 것. 글자마다 4바이트에 맞추지 않으면 fontkit이 쓴 글자만 추릴 때 글자가 사라진다
    font.flavor = None
    font["glyf"].padding = 4
    raw = io.BytesIO()
    font.save(raw)
    (ROOT / f"src/pdf/{name}.ttfz").write_bytes(gzip.compress(raw.getvalue(), 9, mtime=0))
    if name.endswith("R"):
        (ROOT / "android/app/src/main/res/font/nanum_square_neo.ttf").write_bytes(raw.getvalue())


if __name__ == "__main__":
    regular, bold, old_regular, old_bold = sys.argv[1:]
    save(make(regular, old_regular), "NanumSquareNeoR")
    save(make(bold, old_bold), "NanumSquareNeoB")
