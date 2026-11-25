/**
 * Stage 6: how a fighter looks.
 *
 * A fighter is never a picture. It is a FighterLook: a base body plus parts from a fixed library
 * (hair, headwear, top, trousers, shoes, extras), all in one locked 32-colour palette, plus two
 * small pieces the AI draws itself with drawing commands (a chest print and a signature item).
 * The big screen and the phones draw the look onto an animated skeleton, so every move of the
 * fighting core (walk, jump, crouch, punches, kicks, blocks, hits, KO, win) works for every fighter.
 */
import { z } from 'zod';

// ---------------------------------------------------------------------------
// The locked palette. Index = colour id. Shading tones are derived in the renderer.
// Keep in sync with packages/server/public/theme/fighter.js (a test checks it).
// ---------------------------------------------------------------------------

export const FIGHTER_PALETTE = [
  // 0-5 skin tones, light to dark
  '#ffe0c4', '#f2c29a', '#d9a066', '#b07442', '#83502c', '#56341f',
  // 6-15 neutrals and hair colours
  '#1a1420', '#3b2a24', '#6b4226', '#a0522d', '#e6c35c', '#f4ecd8', '#ffffff', '#a3a3b0', '#5c5c6c', '#2e2e3a',
  // 16-31 colours
  '#c0283a', '#ff6a5a', '#ff8c1a', '#ffd23c', '#8fd14f', '#2e9e4a', '#1d5c3a', '#2ec4c4',
  '#5aa0ee', '#2846b4', '#1c2660', '#8c4ad8', '#ff6fb5', '#7a1a3a', '#c8a26a', '#4a6a96',
] as const;

/** A short name per colour, for the AI prompt and for people reading looks. */
export const PALETTE_NAMES = [
  'skin very light', 'skin light', 'skin medium', 'skin tan', 'skin brown', 'skin dark',
  'black', 'dark brown', 'brown', 'auburn / ginger', 'blonde / gold', 'cream', 'white', 'light grey', 'grey', 'charcoal',
  'red', 'coral', 'orange', 'yellow', 'lime', 'green', 'dark green', 'teal',
  'sky blue', 'blue', 'navy', 'purple', 'pink', 'maroon', 'khaki / tan', 'denim',
] as const;

export const PALETTE_SIZE = FIGHTER_PALETTE.length; // 32
export const SKIN_IDS = [0, 1, 2, 3, 4, 5] as const;

/** One palette id per grid character: '0'-'9' then 'a'-'v'. '.' is see-through. */
export const GRID_CHARS = '0123456789abcdefghijklmnopqrstuv';

// ---------------------------------------------------------------------------
// The parts library
// ---------------------------------------------------------------------------

/** The 4 animated base bodies. */
export const BODY_TYPES = ['slim', 'average', 'broad', 'round'] as const;
export const HAIR_STYLES = ['bald', 'buzz', 'short', 'spiky', 'curly', 'afro', 'long', 'ponytail', 'bun', 'bob', 'mohawk', 'sidepart'] as const;
export const HEADWEAR = ['none', 'cap', 'backwardsCap', 'beanie', 'hood', 'brimHat', 'headband', 'bandana', 'crown', 'helmet', 'animalEars'] as const;
export const FACIAL_HAIR = ['none', 'stubble', 'moustache', 'beard', 'longBeard'] as const;
export const EYEWEAR = ['none', 'glasses', 'sunglasses'] as const;
export const TOPS = ['none', 'tshirt', 'longsleeve', 'tank', 'hoodie', 'jacket', 'suit', 'dress', 'jersey'] as const;
export const BOTTOMS = ['trousers', 'jeans', 'shorts', 'skirt', 'leggings', 'none'] as const;
export const SHOES = ['trainers', 'boots', 'sandals', 'barefoot', 'smart'] as const;
export const EXTRAS = ['cape', 'scarf', 'chain', 'backpack', 'belt', 'gloves', 'tie', 'headphones', 'wristbands', 'tail', 'earrings', 'mask'] as const;
export const ITEM_ANCHORS = ['none', 'hand', 'head', 'back'] as const;

/** Sizes of the two AI-drawn pieces, in art pixels. The whole fighter fits 48x64. */
export const CHEST_SIZE = 8;
export const ITEM_SIZE = 16;
export const FIGHTER_W = 48;
export const FIGHTER_H = 64;

const colorId = z.number().int().min(0).max(PALETTE_SIZE - 1);
const skinId = z.number().int().min(0).max(SKIN_IDS.length - 1);
const gridRow = (w: number) => z.string().regex(new RegExp(`^[.${GRID_CHARS}]{${w}}$`), 'bad grid row');

export const pixelGridSchema = (w: number, h: number) => z.array(gridRow(w)).length(h);

/** A finished look, as the server stores it and the screens draw it. */
export const fighterLookSchema = z.object({
  v: z.literal(1),
  body: z.enum(BODY_TYPES),
  tall: z.boolean(),
  skin: skinId,
  hair: z.object({ style: z.enum(HAIR_STYLES), color: colorId }),
  headwear: z.object({ style: z.enum(HEADWEAR), color: colorId }),
  facialHair: z.object({ style: z.enum(FACIAL_HAIR), color: colorId }),
  eyewear: z.object({ style: z.enum(EYEWEAR), color: colorId }),
  top: z.object({ style: z.enum(TOPS), color: colorId, trim: colorId }),
  bottom: z.object({ style: z.enum(BOTTOMS), color: colorId }),
  shoes: z.object({ style: z.enum(SHOES), color: colorId }),
  extras: z.array(z.object({ kind: z.enum(EXTRAS), color: colorId })).max(3),
  /** 8x8 print on the chest, or null. */
  chest: pixelGridSchema(CHEST_SIZE, CHEST_SIZE).nullable(),
  /** 16x16 signature item, or null. */
  item: z.object({ anchor: z.enum(ITEM_ANCHORS).exclude(['none']), grid: pixelGridSchema(ITEM_SIZE, ITEM_SIZE) }).nullable(),
  /** The one thing friends should recognise, a few words (shown on the phone). */
  signature: z.string().max(60),
});
export type FighterLook = z.infer<typeof fighterLookSchema>;

// ---------------------------------------------------------------------------
// Drawing commands: how the AI draws the chest print and the signature item.
// Every field is always present (structured-output friendly); unused ones are 0.
// ---------------------------------------------------------------------------

export const DRAW_OPS = ['px', 'rect', 'line', 'outline', 'mirror'] as const;
export const drawCommandSchema = z.object({
  op: z.enum(DRAW_OPS),
  x: z.number().int().min(-32).max(64),
  y: z.number().int().min(-32).max(64),
  x2: z.number().int().min(-32).max(64),
  y2: z.number().int().min(-32).max(64),
  c: colorId,
});
export type DrawCommand = z.infer<typeof drawCommandSchema>;

/**
 * Runs drawing commands on an empty w x h grid. y runs downwards, (0,0) is the top-left.
 *  px      one pixel at (x,y)
 *  rect    filled rectangle between corners (x,y) and (x2,y2)
 *  line    straight line from (x,y) to (x2,y2)
 *  outline colour c around everything drawn so far (4 neighbours)
 *  mirror  copy the left half onto the right half, flipped (for symmetric things)
 * Off-grid pixels are dropped. Returns rows of GRID_CHARS / '.'.
 */
export function runDrawCommands(cmds: readonly DrawCommand[], w: number, h: number): string[] {
  const g: (number | null)[][] = Array.from({ length: h }, () => Array<number | null>(w).fill(null));
  const put = (x: number, y: number, c: number) => {
    if (x >= 0 && y >= 0 && x < w && y < h) g[y]![x] = c;
  };
  for (const k of cmds) {
    switch (k.op) {
      case 'px':
        put(k.x, k.y, k.c);
        break;
      case 'rect':
        for (let y = Math.min(k.y, k.y2); y <= Math.max(k.y, k.y2); y++)
          for (let x = Math.min(k.x, k.x2); x <= Math.max(k.x, k.x2); x++) put(x, y, k.c);
        break;
      case 'line': {
        let x = k.x, y = k.y;
        const dx = Math.abs(k.x2 - x), dy = -Math.abs(k.y2 - y);
        const sx = x < k.x2 ? 1 : -1, sy = y < k.y2 ? 1 : -1;
        let err = dx + dy;
        for (let i = 0; i < 200; i++) {
          put(x, y, k.c);
          if (x === k.x2 && y === k.y2) break;
          const e2 = 2 * err;
          if (e2 >= dy) { err += dy; x += sx; }
          if (e2 <= dx) { err += dx; y += sy; }
        }
        break;
      }
      case 'outline': {
        const add: [number, number][] = [];
        for (let y = 0; y < h; y++)
          for (let x = 0; x < w; x++) {
            if (g[y]![x] !== null) continue;
            const near = [[1, 0], [-1, 0], [0, 1], [0, -1]].some(([ox, oy]) => g[y + oy!]?.[x + ox!] != null);
            if (near) add.push([x, y]);
          }
        for (const [x, y] of add) put(x, y, k.c);
        break;
      }
      case 'mirror':
        for (let y = 0; y < h; y++) for (let x = 0; x < Math.floor(w / 2); x++) g[y]![w - 1 - x] = g[y]![x]!;
        break;
    }
  }
  return g.map((row) => row.map((c) => (c === null ? '.' : GRID_CHARS[c])).join(''));
}

/** Filled pixels in a grid. */
export const gridPixels = (rows: readonly string[]) => rows.reduce((n, r) => n + r.replace(/\./g, '').length, 0);

/** Nearest palette id to a #rrggbb colour (optionally only among some ids). */
export function nearestPaletteId(hex: string, among: readonly number[] = FIGHTER_PALETTE.map((_, i) => i)): number {
  const rgb = (h: string) => {
    const n = parseInt(h.slice(1), 16);
    return [n >> 16, (n >> 8) & 255, n & 255] as const;
  };
  const [r, g, b] = /^#[0-9a-f]{6}$/i.test(hex) ? rgb(hex) : [128, 128, 128];
  let best = among[0]!;
  let bestD = Infinity;
  for (const i of among) {
    const [r2, g2, b2] = rgb(FIGHTER_PALETTE[i]!);
    // weighted distance (people see green differences most)
    const rm = (r + r2) / 2;
    const d = (2 + rm / 256) * (r - r2) ** 2 + 4 * (g - g2) ** 2 + (2 + (255 - rm) / 256) * (b - b2) ** 2;
    if (d < bestD) { bestD = d; best = i; }
  }
  return best;
}
