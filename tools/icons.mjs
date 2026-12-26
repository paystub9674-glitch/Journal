// public/icon.svg 하나에서 웹과 안드로이드 아이콘을 모두 만든다: node tools/icons.mjs
// 안드로이드 아이콘의 바탕(ic_launcher_back)과 단색 테마용 그림(ic_launcher_mono)은 res/drawable에 따로 있다. 모양이나 색을 바꾸면 함께 고친다.
import { readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
const { chromium } = createRequire(import.meta.url)('playwright');
const svg = readFileSync('public/icon.svg', 'utf8');
const mark = svg.replace(/<rect[^>]*\/>/, '');
const square = svg.replace(' rx="112"', '');
const b = await chromium.launch();
const p = await b.newPage();
async function shot(src, size, scale, out) {
  await p.setViewportSize({ width: size, height: size });
  await p.setContent(`<style>body{margin:0;display:grid;place-items:center;height:100vh}svg{width:${scale * 100}%;height:${scale * 100}%}</style>${src}`);
  writeFileSync(out, await p.screenshot({ omitBackground: true }));
}
await shot(svg, 192, 1, 'public/icon-192.png');
await shot(svg, 512, 1, 'public/icon-512.png');
await shot(square, 512, 1, 'public/icon-maskable.png');
const res = 'android/app/src/main/res';
for (const [d, k] of [['mdpi', 1], ['hdpi', 1.5], ['xhdpi', 2], ['xxhdpi', 3], ['xxxhdpi', 4]]) {
  // 108dp 가운데 홈 화면에 보이는 72dp에 맞춘다
  await shot(mark, 108 * k, 72 / 108, `${res}/mipmap-${d}/ic_launcher_foreground.png`);
  await shot(svg, 48 * k, 1, `${res}/mipmap-${d}/ic_launcher.png`);
  await shot(svg.replace('rx="112"', 'rx="256"'), 48 * k, 1, `${res}/mipmap-${d}/ic_launcher_round.png`);
}
await b.close();
