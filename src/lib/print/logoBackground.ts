/**
 * Removes the solid background around a logo (e.g. a dark square behind the
 * Earthweb bulb) so the invoice watermark shows only the mark itself.
 *
 * The background colour is taken from the image border. Starting from the
 * border, every connected pixel close to that colour becomes transparent.
 * Pixels just past the tolerance are only partly faded, which keeps the edge
 * smooth. Colours inside the logo aren't touched, even when they match the
 * background, unless they connect to the border.
 */

export interface BackgroundRemovalOptions {
  /** RGB distance treated as "background" (0–441). */
  tolerance?: number;
  /** Extra distance beyond the tolerance that is only partly faded. */
  feather?: number;
  /** Min share of border pixels that must match the background colour. */
  minBorderAgreement?: number;
}

const DEFAULTS: Required<BackgroundRemovalOptions> = {
  tolerance: 42,
  feather: 30,
  minBorderAgreement: 0.6,
};

function dist(data: Uint8ClampedArray | Uint8Array, i: number, c: [number, number, number]): number {
  const dr = data[i] - c[0];
  const dg = data[i + 1] - c[1];
  const db = data[i + 2] - c[2];
  return Math.sqrt(dr * dr + dg * dg + db * db);
}

/** Most common opaque border colour (quantised), or null if the border is mostly transparent. */
export function detectBorderColor(
  data: Uint8ClampedArray | Uint8Array,
  width: number,
  height: number
): { color: [number, number, number]; agreement: number } | null {
  const buckets = new Map<number, { n: number; r: number; g: number; b: number }>();
  let opaque = 0;
  let total = 0;
  const visit = (x: number, y: number) => {
    const i = (y * width + x) * 4;
    total++;
    if (data[i + 3] < 200) return;
    opaque++;
    const key = ((data[i] >> 4) << 8) | ((data[i + 1] >> 4) << 4) | (data[i + 2] >> 4);
    const b = buckets.get(key) || { n: 0, r: 0, g: 0, b: 0 };
    b.n++; b.r += data[i]; b.g += data[i + 1]; b.b += data[i + 2];
    buckets.set(key, b);
  };
  for (let x = 0; x < width; x++) { visit(x, 0); visit(x, height - 1); }
  for (let y = 1; y < height - 1; y++) { visit(0, y); visit(width - 1, y); }
  if (total === 0 || opaque / total < 0.5) return null; // already transparent

  let best: { n: number; r: number; g: number; b: number } | null = null;
  for (const b of buckets.values()) if (!best || b.n > best.n) best = b;
  if (!best) return null;
  const color: [number, number, number] = [best.r / best.n, best.g / best.n, best.b / best.n];

  // Agreement: border pixels within tolerance of that colour.
  let close = 0;
  const count = (x: number, y: number) => {
    const i = (y * width + x) * 4;
    if (data[i + 3] >= 200 && dist(data, i, color) <= DEFAULTS.tolerance) close++;
  };
  for (let x = 0; x < width; x++) { count(x, 0); count(x, height - 1); }
  for (let y = 1; y < height - 1; y++) { count(0, y); count(width - 1, y); }
  return { color, agreement: close / total };
}

/**
 * Make the border-connected background transparent, in place.
 * Returns false (and leaves the pixels alone) when there's no clear solid background.
 */
export function removeSolidBackground(
  data: Uint8ClampedArray | Uint8Array,
  width: number,
  height: number,
  options: BackgroundRemovalOptions = {}
): boolean {
  const { tolerance, feather, minBorderAgreement } = { ...DEFAULTS, ...options };
  const bg = detectBorderColor(data, width, height);
  if (!bg || bg.agreement < minBorderAgreement) return false;

  const n = width * height;
  const state = new Uint8Array(n); // 0 = unvisited, 1 = background, 2 = edge (feathered)
  const stack: number[] = [];
  const seed = (x: number, y: number) => {
    const p = y * width + x;
    if (state[p]) return;
    if (dist(data, p * 4, bg.color) <= tolerance) { state[p] = 1; stack.push(p); }
  };
  for (let x = 0; x < width; x++) { seed(x, 0); seed(x, height - 1); }
  for (let y = 0; y < height; y++) { seed(0, y); seed(width - 1, y); }

  while (stack.length) {
    const p = stack.pop()!;
    const x = p % width;
    const y = (p - x) / width;
    const neighbours = [
      x > 0 ? p - 1 : -1,
      x < width - 1 ? p + 1 : -1,
      y > 0 ? p - width : -1,
      y < height - 1 ? p + width : -1,
    ];
    for (const q of neighbours) {
      if (q < 0 || state[q]) continue;
      const d = dist(data, q * 4, bg.color);
      if (d <= tolerance) { state[q] = 1; stack.push(q); }
      else if (d <= tolerance + feather) { state[q] = 2; }
    }
  }

  for (let p = 0; p < n; p++) {
    const i = p * 4;
    if (state[p] === 1) {
      data[i + 3] = 0;
    } else if (state[p] === 2) {
      const d = dist(data, i, bg.color);
      const keep = Math.min(1, Math.max(0, (d - tolerance) / feather));
      data[i + 3] = Math.round(data[i + 3] * keep);
    }
  }
  return true;
}

const cache = new Map<string, Promise<string>>();

function loadImage(src: string, timeoutMs = 6000): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    const timer = setTimeout(() => reject(new Error('image load timed out')), timeoutMs);
    if (!src.startsWith('data:')) img.crossOrigin = 'anonymous';
    img.onload = () => { clearTimeout(timer); resolve(img); };
    img.onerror = () => { clearTimeout(timer); reject(new Error('image load failed')); };
    img.src = src;
  });
}

/**
 * Browser helper: returns a PNG data URL of the logo with its solid background
 * removed. Falls back to the original source when the image can't be read
 * (no canvas, cross-origin restrictions) or has no solid background.
 */
export function logoWithoutBackground(src: string, maxSide = 1200): Promise<string> {
  if (!src) return Promise.resolve(src);
  const cached = cache.get(src);
  if (cached) return cached;
  const job = (async () => {
    try {
      if (typeof document === 'undefined') return src;
      const canvas = document.createElement('canvas');
      const ctx = canvas.getContext('2d', { willReadFrequently: true }) as CanvasRenderingContext2D | null;
      if (!ctx) return src; // no canvas support (e.g. some test environments)
      const img = await loadImage(src);
      const scale = Math.min(1, maxSide / Math.max(img.naturalWidth || 1, img.naturalHeight || 1));
      const w = Math.max(1, Math.round((img.naturalWidth || 1) * scale));
      const h = Math.max(1, Math.round((img.naturalHeight || 1) * scale));
      canvas.width = w;
      canvas.height = h;
      ctx.drawImage(img, 0, 0, w, h);
      const imageData = ctx.getImageData(0, 0, w, h);
      if (!removeSolidBackground(imageData.data, w, h)) return src;
      ctx.putImageData(imageData, 0, 0);
      return canvas.toDataURL('image/png');
    } catch {
      return src;
    }
  })();
  cache.set(src, job);
  return job;
}
