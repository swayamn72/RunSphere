// Writes the logo files from one drawing (docs/adr/0032-speed-t-logo.md).
//
//   node apps/mobile/scripts/brand-assets.mjs
//
// The PNGs beside them are these SVGs drawn at full size by a browser.
import { writeFile } from 'node:fs/promises';

/** The "Speed T" on a 1024 square, lying on one slant so every edge is parallel. */
const T = [
  [187.5, 244],
  [870.5, 244],
  [806.5, 417],
  [646.5, 417],
  [500, 813],
  [311, 813],
  [457.5, 417],
  [236.5, 417],
  [250.2, 380],
  [471.2, 380],
  [482.7, 349],
  [201.7, 349],
  [215.4, 312],
  [496.4, 312],
  [507.8, 281],
  [173.8, 281]
];
const STOPS = ['#B9A0FF', '#F0A3E4', '#FFC6A3'];
const INK = '#0F0D13';
const path = (scale, size) =>
  `M${T.map(([x, y]) =>
    [(x - 522) * scale + size / 2, (y - 528.5) * scale + size / 2]
      .map((n) => Number(n.toFixed(2)))
      .join(',')
  ).join(' L')} Z`;

const mobile = new URL('../', import.meta.url);
const res = new URL('android/app/src/main/res/', mobile);
const put = (base, name, text) => writeFile(new URL(name, base), text);
const svg = (size, body) =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 ${size} ${size}">
  <defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1">${STOPS.map(
    (c, i) => `<stop offset="${i / 2}" stop-color="${c}"/>`
  ).join('')}</linearGradient></defs>
  ${body}
</svg>
`;
await put(
  mobile,
  'assets/brand/icon.svg',
  svg(
    1024,
    `<rect width="1024" height="1024" fill="url(#g)"/>\n  <path d="${path(1, 1024)}" fill="${INK}"/>`
  )
);
await put(
  mobile,
  'assets/brand/mark.svg',
  svg(1024, `<path d="${path(1.2, 1024)}" fill="url(#g)"/>`)
);

const vector = (dp, size, scale, fill) => `<!-- Written by scripts/brand-assets.mjs. -->
<vector xmlns:android="http://schemas.android.com/apk/res/android"${
  fill.includes('aapt') ? '\n    xmlns:aapt="http://schemas.android.com/aapt"' : ''
}
    android:width="${dp}dp"
    android:height="${dp}dp"
    android:viewportWidth="${size}"
    android:viewportHeight="${size}">
${fill.replace('PATH', path(scale, size))}
</vector>
`;
const solid = (colour) => `    <path
        android:fillColor="${colour}"
        android:pathData="PATH" />`;
const gradient = `    <path android:pathData="PATH">
        <aapt:attr name="android:fillColor">
            <gradient
                android:endX="80"
                android:endY="72"
                android:startX="28"
                android:startY="32"
                android:type="linear">
${STOPS.map((c, i) => `                <item android:color="${c}" android:offset="${i / 2}" />`).join('\n')}
            </gradient>
        </aapt:attr>
    </path>`;
// 0.072 keeps every corner inside the 33-unit radius no launcher mask can cut.
await put(res, 'drawable/turfr_mark.xml', vector(108, 108, 0.072, solid('@color/turfr_ink')));
await put(res, 'drawable/turfr_splash_mark.xml', vector(108, 108, 0.072, gradient));
await put(res, 'drawable/turfr_notification.xml', vector(24, 24, 0.031, solid('#FFFFFFFF')));
await put(
  res,
  'drawable/turfr_gradient.xml',
  `<!-- Written by scripts/brand-assets.mjs. -->
<shape xmlns:android="http://schemas.android.com/apk/res/android">
    <gradient
        android:angle="315"
        android:centerColor="${STOPS[1]}"
        android:endColor="${STOPS[2]}"
        android:startColor="${STOPS[0]}"
        android:type="linear" />
</shape>
`
);
await put(
  mobile,
  'src/components/turfr-mark-path.ts',
  `/** Written by scripts/brand-assets.mjs: the logo's T on a 24 square. */
export const TURFR_MARK_PATH =
  '${path(0.0245, 24)}';
`
);
