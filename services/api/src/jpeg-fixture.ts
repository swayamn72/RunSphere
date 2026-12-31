/** One JPEG segment: its marker, its length and what's in it. */
export const segment = (marker: number, body: Buffer): Buffer => {
  const head = Buffer.alloc(4);
  head.writeUInt8(0xff, 0);
  head.writeUInt8(marker, 1);
  head.writeUInt16BE(body.length + 2, 2);
  return Buffer.concat([head, body]);
};

/** A JPEG as far as its structure goes: the right segments, and no real picture in them. */
export const jpegFixture = ({
  width = 1200,
  height = 480,
  extra = [] as readonly Buffer[],
  after = Buffer.alloc(0),
  picture = 'picture'
} = {}): Buffer => {
  const frame = Buffer.alloc(15);
  frame.writeUInt8(8, 0);
  frame.writeUInt16BE(height, 1);
  frame.writeUInt16BE(width, 3);
  return Buffer.concat([
    Buffer.from([0xff, 0xd8]),
    segment(0xe0, Buffer.from('JFIF\0')),
    ...extra,
    segment(0xdb, Buffer.alloc(65)),
    segment(0xc0, frame),
    segment(0xda, Buffer.alloc(10)),
    // Picture data, with a stuffed 0xff and a restart marker inside it.
    Buffer.from(picture),
    Buffer.from([0xff, 0x00, 0x12, 0xff, 0xd3, 0x34]),
    Buffer.from([0xff, 0xd9]),
    after
  ]);
};
