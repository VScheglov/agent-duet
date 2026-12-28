#!/usr/bin/env node
// Draws the chart in the guide: assets/fixes.svg, assets/fixes.ru.svg and assets/fixes.zh.svg.
//
//   node assets/capture/fixes.mjs
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

// The author's 22 reviews that scripts/count.mjs counts up to December 24, 2026. One digit is one fix
// in the order Claude made it: 1 went back, 0 was accepted. The empty review was approved at once.
const REVIEWS = [
  '0101101110110101101001001000100100000000',
  '010111101100001101010100000000100000',
  '10110010000011111011100011111100100',
  '100010101011110001000011000100',
  '100011000000000000100',
  '11010101101010010000',
  '11000010001001000',
  '0101001000',
  '0101000010',
  '110001000',
  '100000000',
  '00101000',
  '0000000',
  '100100',
  '000000',
  '00000',
  '00000',
  '00000',
  '1000',
  '00',
  '0',
  '',
];
const TEXT = {
  en: { file: 'fixes.svg', lang: 'en', back: n => `${n} sent back`, kept: n => `${n} accepted`, key: 'One row is one review, one dot is one fix.' },
  ru: { file: 'fixes.ru.svg', lang: 'ru', back: n => `вернулось ${n}`, kept: n => `принято ${n}`, key: 'Строка — одно ревью, точка — одна правка.' },
  zh: { file: 'fixes.zh.svg', lang: 'zh-Hans', back: n => `退回 ${n} 次`, kept: n => `接受 ${n} 次`, key: '每行是一次审查，每个点是一次修复。' },
};
const FONT = "-apple-system,BlinkMacSystemFont,'Segoe UI',Helvetica,Arial,'PingFang SC','Microsoft YaHei','Noto Sans CJK SC',sans-serif";
const WIDTH = 760, LEFT = 28, TOP = 104, STEP = 17.6, ROW = 18.6, BACK = '#f0762f', KEPT = '#5b6675';

const rows = REVIEWS.filter(Boolean);
const count = digit => rows.join('').split(digit).length - 1;
const height = Math.round(TOP + rows.length * ROW + 20);
const dots = rows.map((row, y) => [...row].map((fix, x) =>
  `<circle class="${fix === '1' ? 'back' : 'kept'}" cx="${(LEFT + 6 + x * STEP).toFixed(1)}" cy="${(TOP + y * ROW).toFixed(1)}" r="5.7"/>`).join('')).join('\n');
for (const t of Object.values(TEXT)) {
  const back = t.back(count('1')), kept = t.kept(count('0'));
  fs.writeFileSync(path.join(ROOT, 'assets', t.file), `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${WIDTH} ${height}" width="${WIDTH}" height="${height}" xml:lang="${t.lang}" role="img" aria-labelledby="t" font-family="${FONT}">
<title id="t">${back}, ${kept}. ${t.key}</title>
<style>.back{fill:${BACK}}.kept{fill:${KEPT}}</style>
<rect x=".5" y=".5" width="${WIDTH - 1}" height="${height - 1}" rx="12" fill="#0d1117" stroke="#30363d"/>
<circle class="back key" cx="37" cy="37" r="8"/><text x="54" y="45" font-size="23" font-weight="600" fill="#f2f6fc">${back}</text>
<circle class="kept key" cx="245" cy="37" r="8"/><text x="262" y="45" font-size="23" font-weight="600" fill="#f2f6fc">${kept}</text>
<text x="${LEFT}" y="76" font-size="17" fill="#9da7b3">${t.key}</text>
${dots}
</svg>
`);
  console.log(t.file, back, kept);
}
