// Stage 9: AI-drawn ability art (icons and effect sprites) arrives as palette grids: rows of
// '0'-'9','a'-'v' (palette ids) and '.' (see-through). This turns them into canvases and images.
import { PALETTE } from '/theme/fighter.js';

const GRID_CHARS = '0123456789abcdefghijklmnopqrstuv';
const cache = new Map();

/** A canvas with the grid at 1 pixel per art pixel (draw it scaled with imageSmoothingEnabled off). */
export function gridCanvas(rows) {
  if (!Array.isArray(rows) || !rows.length) return null;
  const key = rows.join('|');
  const hit = cache.get(key);
  if (hit) return hit.canvas;
  const h = rows.length;
  const w = rows[0].length;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  rows.forEach((row, y) => {
    for (let x = 0; x < w; x++) {
      const i = GRID_CHARS.indexOf(row[x]);
      if (i < 0) continue;
      ctx.fillStyle = PALETTE[i] ?? '#ff00ff';
      ctx.fillRect(x, y, 1, 1);
    }
  });
  if (cache.size > 300) cache.clear();
  cache.set(key, { canvas, url: null });
  return canvas;
}

/** A data: URL of the grid scaled up crisply (for <img> tags on phones). */
export function gridDataUrl(rows, scale = 4) {
  const base = gridCanvas(rows);
  if (!base) return '';
  const entry = cache.get(rows.join('|'));
  if (entry.url && entry.scale === scale) return entry.url;
  const c = document.createElement('canvas');
  c.width = base.width * scale;
  c.height = base.height * scale;
  const ctx = c.getContext('2d');
  ctx.imageSmoothingEnabled = false;
  ctx.drawImage(base, 0, 0, c.width, c.height);
  entry.url = c.toDataURL('image/png');
  entry.scale = scale;
  return entry.url;
}
