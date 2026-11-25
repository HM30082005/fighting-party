/**
 * Test pictures drawn in code (no image files, no image models): a coloured shape for the vision
 * check, and a simple stick figure for the photo test. Encoded as PNG with node:zlib.
 */
import { deflateSync } from 'node:zlib';
import type { AIImage } from './types.ts';

type RGB = [number, number, number];

export const TEST_SHAPES = ['circle', 'square', 'triangle'] as const;
export const TEST_COLORS = { red: [220, 40, 40], blue: [40, 80, 220], green: [30, 160, 60] } as const satisfies Record<string, RGB>;
export type TestShape = (typeof TEST_SHAPES)[number];
export type TestColor = keyof typeof TEST_COLORS;

class Canvas {
  readonly px: Uint8Array;
  constructor(
    readonly w: number,
    readonly h: number,
    bg: RGB,
  ) {
    this.px = new Uint8Array(w * h * 3);
    for (let i = 0; i < w * h; i++) this.px.set(bg, i * 3);
  }
  set(x: number, y: number, c: RGB) {
    if (x < 0 || y < 0 || x >= this.w || y >= this.h) return;
    this.px.set(c, (Math.floor(y) * this.w + Math.floor(x)) * 3);
  }
  fill(test: (x: number, y: number) => boolean, c: RGB) {
    for (let y = 0; y < this.h; y++) for (let x = 0; x < this.w; x++) if (test(x + 0.5, y + 0.5)) this.set(x, y, c);
  }
  rect(x: number, y: number, w: number, h: number, c: RGB) {
    this.fill((px, py) => px >= x && px < x + w && py >= y && py < y + h, c);
  }
  png(): AIImage {
    return { mediaType: 'image/png', data: encodePng(this.w, this.h, this.px).toString('base64') };
  }
}

/** One coloured shape on a pale background. */
export function shapeImage(shape: TestShape, color: TestColor): AIImage {
  const c = new Canvas(160, 160, [245, 238, 220]);
  const col = TEST_COLORS[color] as RGB;
  if (shape === 'circle') c.fill((x, y) => (x - 80) ** 2 + (y - 80) ** 2 <= 55 ** 2, col);
  if (shape === 'square') c.rect(30, 30, 100, 100, col);
  if (shape === 'triangle') c.fill((x, y) => y >= 25 && y <= 135 && Math.abs(x - 80) <= ((y - 25) / 110) * 60, col);
  return c.png();
}

/** A blocky person: brown hair, red shirt, blue trousers, black shoes, arms out. */
export function figureImage(): AIImage {
  const c = new Canvas(120, 200, [200, 225, 245]);
  const skin: RGB = [224, 172, 105];
  c.rect(45, 20, 30, 30, skin); // head
  c.rect(43, 14, 34, 10, [90, 55, 25]); // hair
  c.rect(52, 32, 4, 4, [20, 20, 20]); // eyes
  c.rect(64, 32, 4, 4, [20, 20, 20]);
  c.rect(54, 42, 12, 3, [150, 60, 50]); // mouth
  c.rect(40, 52, 40, 50, [210, 40, 40]); // shirt
  c.rect(18, 55, 22, 10, [210, 40, 40]); // sleeves
  c.rect(80, 55, 22, 10, [210, 40, 40]);
  c.rect(10, 55, 8, 10, skin); // hands
  c.rect(102, 55, 8, 10, skin);
  c.rect(40, 102, 40, 12, [40, 70, 180]); // trousers
  c.rect(40, 114, 17, 55, [40, 70, 180]);
  c.rect(63, 114, 17, 55, [40, 70, 180]);
  c.rect(36, 169, 22, 9, [25, 25, 25]); // shoes
  c.rect(62, 169, 22, 9, [25, 25, 25]);
  return c.png();
}

// ---------------------------------------------------------------------------------------- PNG

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

function crc32(buf: Buffer): number {
  let c = 0xffffffff;
  for (const b of buf) c = CRC_TABLE[(c ^ b) & 0xff]! ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type: string, data: Buffer): Buffer {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
}

export function encodePng(w: number, h: number, rgb: Uint8Array): Buffer {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // RGB
  const raw = Buffer.alloc((w * 3 + 1) * h);
  for (let y = 0; y < h; y++) {
    raw[y * (w * 3 + 1)] = 0;
    raw.set(rgb.subarray(y * w * 3, (y + 1) * w * 3), y * (w * 3 + 1) + 1);
  }
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw)),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}
