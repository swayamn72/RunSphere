/** 5 × 7 dot-matrix capitals, one string per row. Only the letters in use. */
const glyphs: Readonly<Record<string, readonly string[]>> = {
  F: ['11111', '10000', '10000', '11110', '10000', '10000', '10000'],
  I: ['11111', '00100', '00100', '00100', '00100', '00100', '11111'],
  N: ['10001', '11001', '10101', '10101', '10011', '10001', '10001'],
  O: ['01110', '10001', '10001', '10001', '10001', '10001', '01110'],
  P: ['11110', '10001', '10001', '11110', '10000', '10000', '10000'],
  R: ['11110', '10001', '10001', '11110', '10100', '10010', '10001'],
  S: ['01111', '10000', '10000', '01110', '00001', '00001', '11110'],
  T: ['11111', '00100', '00100', '00100', '00100', '00100', '00100'],
  U: ['10001', '10001', '10001', '10001', '10001', '10001', '01110']
};

const ADVANCE = 6;
const DOT = 0.86;

/** One path for the whole label, in units of one dot. */
export const pixelLabel = (text: string): { readonly path: string; readonly width: number } => {
  let path = '';
  [...text.toUpperCase()].forEach((letter, index) => {
    if (letter === ' ') return;
    const rows = glyphs[letter];
    if (!rows) throw new Error(`No dot-matrix letter for "${letter}".`);
    rows.forEach((row, y) => {
      [...row].forEach((dot, x) => {
        if (dot === '1') path += `M${index * ADVANCE + x} ${y}h${DOT}v${DOT}h-${DOT}z`;
      });
    });
  });
  return { path, width: Math.max(0, text.length * ADVANCE - 1) };
};
