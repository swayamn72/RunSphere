/** Larger than the app ever draws one, and small enough to unpack on any phone. */
export const MAX_PICTURE_SIDE = 2048;

const EXIF_AND_XMP = 0xe1;
const COMMENT = 0xfe;
const START_OF_SCAN = 0xda;
const END_OF_IMAGE = 0xd9;

/** Baseline, progressive and the rest: the segments that carry the picture's size. */
const isFrame = (marker: number): boolean =>
  marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker);

/** Only what is needed to draw the picture: JFIF, its colour profile and Adobe's colour flag. */
const isKept = (marker: number): boolean =>
  marker !== EXIF_AND_XMP &&
  marker !== COMMENT &&
  (marker < 0xe0 || marker > 0xef || [0xe0, 0xe2, 0xee].includes(marker));

/** Past a scan's picture data, to the next real marker. */
const endOfScan = (file: Buffer, from: number): number => {
  for (let at = from; at + 1 < file.length; at += 1) {
    if (file[at] !== 0xff) continue;
    const next = file[at + 1]!;
    // A stuffed zero and the restart markers are part of the picture data.
    if (next !== 0x00 && next !== 0xff && (next < 0xd0 || next > 0xd7)) return at;
  }
  return file.length;
};

export interface CleanJpeg {
  readonly bytes: Buffer;
  readonly width: number;
  readonly height: number;
}

/**
 * A JPEG with everything hidden taken out, or undefined when the file isn't one
 * or is too large to draw. A photo from a phone carries where and when it was
 * taken (EXIF), and some carry a second picture after the first. The console
 * already redraws a picture before sending it; this is the server's own check.
 */
export const cleanJpeg = (file: Buffer): CleanJpeg | undefined => {
  if (file[0] !== 0xff || file[1] !== 0xd8) return undefined;
  const kept: Buffer[] = [file.subarray(0, 2)];
  let size: { width: number; height: number } | undefined;
  let scanned = false;
  let at = 2;
  while (at + 1 < file.length) {
    if (file[at] !== 0xff) return undefined;
    const marker = file[at + 1]!;
    if (marker === 0xff) {
      at += 1;
      continue;
    }
    if (marker === END_OF_IMAGE) {
      if (!size || !scanned) return undefined;
      kept.push(file.subarray(at, at + 2));
      return { bytes: Buffer.concat(kept), ...size };
    }
    if (at + 4 > file.length) return undefined;
    const length = file.readUInt16BE(at + 2);
    let end = at + 2 + length;
    if (length < 2 || end > file.length) return undefined;
    if (isFrame(marker)) {
      if (length < 8 || size) return undefined;
      size = { height: file.readUInt16BE(at + 5), width: file.readUInt16BE(at + 7) };
      if (!size.width || !size.height) return undefined;
      if (size.width > MAX_PICTURE_SIDE || size.height > MAX_PICTURE_SIDE) return undefined;
    }
    if (marker === START_OF_SCAN) {
      scanned = true;
      end = endOfScan(file, end);
    }
    if (isKept(marker)) kept.push(file.subarray(at, end));
    at = end;
  }
  return undefined;
};
