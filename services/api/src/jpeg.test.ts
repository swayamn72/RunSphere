import { describe, expect, it } from 'vitest';
import { cleanJpeg, MAX_PICTURE_SIDE } from './jpeg.js';
import { jpegFixture, segment } from './jpeg-fixture.js';

describe('cleanJpeg', () => {
  it('reads the size and leaves a plain JPEG as it is', () => {
    const file = jpegFixture({ width: 1200, height: 480 });
    expect(cleanJpeg(file)).toEqual({ bytes: file, width: 1200, height: 480 });
  });

  it('takes out where and when a photo was taken, and keeps its colours', () => {
    const profile = segment(0xe2, Buffer.from('ICC_PROFILE\0'));
    const clean = cleanJpeg(
      jpegFixture({
        extra: [
          segment(0xe1, Buffer.from('Exif\0\0GPSLatitude')),
          profile,
          segment(0xed, Buffer.from('Photoshop caption')),
          segment(0xfe, Buffer.from('a comment'))
        ]
      })
    )!;
    expect(clean.bytes).toEqual(jpegFixture({ extra: [profile] }));
    expect(clean.bytes.toString('latin1')).not.toMatch(/GPS|Photoshop|comment/);
  });

  it('drops anything after the picture, such as a second photo with its own details', () => {
    const second = jpegFixture({ extra: [segment(0xe1, Buffer.from('Exif\0\0GPSLatitude'))] });
    expect(cleanJpeg(jpegFixture({ after: second }))!.bytes).toEqual(jpegFixture());
  });

  it('refuses what is not a whole JPEG', () => {
    const file = jpegFixture();
    expect(cleanJpeg(Buffer.alloc(0))).toBeUndefined();
    expect(cleanJpeg(Buffer.from('<svg onload="x"/>'))).toBeUndefined();
    expect(cleanJpeg(Buffer.from([0x89, 0x50, 0x4e, 0x47]))).toBeUndefined();
    for (let end = 0; end < file.length; end += 1)
      expect(cleanJpeg(file.subarray(0, end)), `cut at ${end}`).toBeUndefined();
  });

  it('refuses one too large to unpack on a phone, or with no size', () => {
    expect(cleanJpeg(jpegFixture({ width: MAX_PICTURE_SIDE }))).toBeDefined();
    expect(cleanJpeg(jpegFixture({ width: MAX_PICTURE_SIDE + 1 }))).toBeUndefined();
    expect(cleanJpeg(jpegFixture({ height: 60_000 }))).toBeUndefined();
    expect(cleanJpeg(jpegFixture({ width: 0 }))).toBeUndefined();
  });
});
