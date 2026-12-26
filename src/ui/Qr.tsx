import { useMemo } from 'react';
import { encode } from 'uqr';

/** 휴대폰의 카메라로 찍어 여는 주소. 어두운 화면에서도 읽히게 언제나 흰 바탕에 검정으로 그린다. */
export function Qr({ text, label }: { text: string; label: string }) {
  const { size, path } = useMemo(() => {
    const { data, size } = encode(text, { ecc: 'M', border: 3 });
    let path = '';
    data.forEach((row, y) => {
      for (let x = 0; x < size; x++) {
        if (!row[x]) continue;
        let n = 1;
        while (row[x + n]) n++;
        path += `M${x} ${y}h${n}v1h-${n}z`;
        x += n;
      }
    });
    return { size, path };
  }, [text]);
  return <svg className="qr" viewBox={`0 0 ${size} ${size}`} role="img" aria-label={label} shapeRendering="crispEdges"><path fill="#fff" d={`M0 0h${size}v${size}h-${size}z`} /><path fill="#000" d={path} /></svg>;
}
