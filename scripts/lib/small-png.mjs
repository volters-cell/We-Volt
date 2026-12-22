/*
 * The same picture in a quarter of the bytes.
 *
 *   smallPng(png) → png
 *
 * A browser writes a screenshot with every pixel's colour in full. A vote's
 * preview card is flat colour and text, a few inks and the shades between them
 * and white, so a list of 128 colours and one byte a pixel says the same: 28
 * kilobytes in place of 113. There is a card for every vote of the term, and
 * together they were a third of the published site.
 *
 * Every colour that covers any ground is kept exactly. The shades along the
 * edge of a letter take the nearest one on the list, which is never more than
 * a few steps away. No dependency: PNG is zlib and a checksum, and Node has
 * both.
 */
import zlib from 'node:zlib';

const SIGNATURE = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
const COLOURS = 128;

/* zlib.crc32 arrived with Node 22.2; an older Node gets the table. */
const TABLE = Int32Array.from({ length: 256 }, function (_, n) {
  let c = n;
  for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c;
});
function crc32(bytes) {
  if (zlib.crc32) return zlib.crc32(bytes) >>> 0;
  let c = -1;
  for (let i = 0; i < bytes.length; i += 1) c = TABLE[(c ^ bytes[i]) & 255] ^ (c >>> 8);
  return (c ^ -1) >>> 0;
}

function chunk(type, data) {
  const out = Buffer.alloc(12 + data.length);
  out.writeUInt32BE(data.length, 0);
  out.write(type, 4, 'latin1');
  data.copy(out, 8);
  out.writeUInt32BE(crc32(out.subarray(4, 8 + data.length)), 8 + data.length);
  return out;
}

/* Eight bits a channel, in colour, not interlaced: what a browser writes.
   Anything else is answered with null and left as it is. */
export function readPng(png) {
  if (!png.subarray(0, 8).equals(SIGNATURE)) return null;
  const parts = [];
  let width = 0;
  let height = 0;
  let channels = 0;
  for (let at = 8; at < png.length;) {
    const length = png.readUInt32BE(at);
    const type = png.toString('latin1', at + 4, at + 8);
    const data = png.subarray(at + 8, at + 8 + length);
    if (type === 'IHDR') {
      width = data.readUInt32BE(0);
      height = data.readUInt32BE(4);
      channels = { 2: 3, 6: 4 }[data[9]] || 0;
      if (data[8] !== 8 || !channels || data[12] !== 0) return null;
    } else if (type === 'IDAT') parts.push(data);
    at += 12 + length;
  }
  const raw = zlib.inflateSync(Buffer.concat(parts));
  const stride = width * channels;
  const pixels = Buffer.alloc(stride * height);
  for (let y = 0; y < height; y += 1) {
    const filter = raw[y * (stride + 1)];
    const from = y * (stride + 1) + 1;
    const to = y * stride;
    for (let x = 0; x < stride; x += 1) {
      const left = x >= channels ? pixels[to + x - channels] : 0;
      const up = y ? pixels[to + x - stride] : 0;
      let guess = 0;
      if (filter === 1) guess = left;
      else if (filter === 2) guess = up;
      else if (filter === 3) guess = (left + up) >> 1;
      else if (filter === 4) {
        const corner = y && x >= channels ? pixels[to + x - stride - channels] : 0;
        const a = Math.abs(up - corner);
        const b = Math.abs(left - corner);
        const c = Math.abs(left + up - 2 * corner);
        guess = a <= b && a <= c ? left : b <= c ? up : corner;
      }
      pixels[to + x] = raw[from + x] + guess;
    }
  }
  return { width, height, channels, pixels };
}

const apart = (a, b) => Math.max(Math.abs((a >> 16) - (b >> 16)),
  Math.abs(((a >> 8) & 255) - ((b >> 8) & 255)), Math.abs((a & 255) - (b & 255)));

/* The colours that cover the most ground, passing over one that is hardly
   different from one already on the list. */
function palette(counts) {
  const byGround = [...counts.entries()].sort(function (a, b) { return b[1] - a[1]; });
  for (const gap of [0, 4, 8, 12, 16, 24, 32, 48]) {
    const list = [];
    for (const [colour, ground] of byGround) {
      if (ground > 400 || list.every(function (held) { return apart(held, colour) > gap; })) list.push(colour);
      if (list.length > COLOURS) break;
    }
    if (list.length <= COLOURS) return list;
  }
  return byGround.slice(0, COLOURS).map(function (entry) { return entry[0]; });
}

export function smallPng(png) {
  const image = readPng(png);
  if (!image) return png;
  const { width, height, channels, pixels } = image;

  const counts = new Map();
  let colour = -1;
  let run = 0;
  const end = pixels.length;
  for (let at = 0; at < end; at += channels) {
    if (channels === 4 && pixels[at + 3] !== 255) return png;   // see-through: not a card
    const here = (pixels[at] << 16) | (pixels[at + 1] << 8) | pixels[at + 2];
    if (here === colour) { run += 1; continue; }
    if (run) counts.set(colour, (counts.get(colour) || 0) + run);
    colour = here;
    run = 1;
  }
  counts.set(colour, (counts.get(colour) || 0) + run);

  const list = palette(counts);
  const place = new Map(list.map(function (entry, i) { return [entry, i]; }));
  const nearest = function (wanted) {
    let best = 0;
    let least = Infinity;
    list.forEach(function (held, i) {
      const r = (held >> 16) - (wanted >> 16);
      const g = ((held >> 8) & 255) - ((wanted >> 8) & 255);
      const b = (held & 255) - (wanted & 255);
      const far = 3 * r * r + 6 * g * g + b * b;
      if (far < least) { least = far; best = i; }
    });
    return best;
  };

  const rows = Buffer.alloc((width + 1) * height);
  colour = -1;
  let index = 0;
  for (let y = 0, at = 0, to = 0; y < height; y += 1) {
    to += 1;   // each row says which filter it uses: none
    for (let x = 0; x < width; x += 1, at += channels, to += 1) {
      const here = (pixels[at] << 16) | (pixels[at + 1] << 8) | pixels[at + 2];
      if (here !== colour) {
        colour = here;
        index = place.get(here);
        if (index === undefined) { index = nearest(here); place.set(here, index); }
      }
      rows[to] = index;
    }
  }

  const head = Buffer.alloc(13);
  head.writeUInt32BE(width, 0);
  head.writeUInt32BE(height, 4);
  head[8] = 8;   // bits a pixel
  head[9] = 3;   // an index into the list
  const colours = Buffer.alloc(list.length * 3);
  list.forEach(function (entry, i) { colours.writeUIntBE(entry, i * 3, 3); });
  const small = Buffer.concat([SIGNATURE, chunk('IHDR', head), chunk('PLTE', colours),
    chunk('IDAT', zlib.deflateSync(rows, { level: 6, memLevel: 9 })), chunk('IEND', Buffer.alloc(0))]);
  return small.length < png.length ? small : png;
}
