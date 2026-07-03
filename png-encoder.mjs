import zlib from 'zlib';

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

function chunk(type, data) {
  const typeBuf = Buffer.from(type, 'ascii');
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);

  const crcInput = Buffer.concat([typeBuf, data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(zlib.crc32(crcInput) >>> 0, 0);

  return Buffer.concat([len, typeBuf, data, crc]);
}

/**
 * Encodes a 1-bit-per-pixel monochrome bitmap as a PNG.
 * `rows` must be an array of Buffers, one per scanline, each
 * `Math.ceil(width/8)` bytes, MSB-first, where bit=1 means a printed
 * (black) dot — matching ESC/POS raster image convention.
 */
export function monoBitmapToPng(width, height, rows) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 1;  // bit depth
  ihdr[9] = 0;  // color type: grayscale
  ihdr[10] = 0; // compression
  ihdr[11] = 0; // filter
  ihdr[12] = 0; // interlace

  // PNG grayscale sample 0 = black, 1 = white. ESC/POS bit 1 = black dot,
  // so we invert each row's bits before writing.
  const scanlines = rows.map((row) => {
    const inverted = Buffer.alloc(row.length);
    for (let i = 0; i < row.length; i++) inverted[i] = (~row[i]) & 0xff;
    return Buffer.concat([Buffer.from([0]), inverted]); // filter byte 0 = None
  });

  const raw = Buffer.concat(scanlines);
  const idatData = zlib.deflateSync(raw);

  return Buffer.concat([
    PNG_SIGNATURE,
    chunk('IHDR', ihdr),
    chunk('IDAT', idatData),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

export function pngDataUri(width, height, rows) {
  const buf = monoBitmapToPng(width, height, rows);
  return `data:image/png;base64,${buf.toString('base64')}`;
}
