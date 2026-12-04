import { describe, it, expect } from 'vitest';
import { removeSolidBackground, detectBorderColor } from '@/lib/print/logoBackground';

/** 20×20 dark-charcoal square with a gold 8×8 block in the middle and a dark "hole" inside it. */
function makeLogo() {
  const w = 20, h = 20;
  const data = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = (y * w + x) * 4;
    const inMark = x >= 6 && x < 14 && y >= 6 && y < 14;
    const hole = x === 10 && y === 10; // same colour as background but enclosed by the mark
    const [r, g, b] = inMark && !hole ? [212, 170, 40] : [45, 41, 38];
    data.set([r, g, b, 255], i);
  }
  return { data, w, h };
}
const alpha = (d: Uint8ClampedArray, w: number, x: number, y: number) => d[(y * w + x) * 4 + 3];

describe('removeSolidBackground', () => {
  it('detects the dark border colour', () => {
    const { data, w, h } = makeLogo();
    const bg = detectBorderColor(data, w, h)!;
    expect(bg.agreement).toBe(1);
    expect(bg.color.map(Math.round)).toEqual([45, 41, 38]);
  });

  it('makes the surrounding background transparent and keeps the mark', () => {
    const { data, w, h } = makeLogo();
    expect(removeSolidBackground(data, w, h)).toBe(true);
    expect(alpha(data, w, 0, 0)).toBe(0);
    expect(alpha(data, w, 19, 19)).toBe(0);
    expect(alpha(data, w, 3, 10)).toBe(0);
    expect(alpha(data, w, 7, 7)).toBe(255);
    // enclosed dark detail inside the logo is untouched
    expect(alpha(data, w, 10, 10)).toBe(255);
  });

  it('leaves logos that are already transparent or have busy borders alone', () => {
    const w = 10, h = 10;
    const clear = new Uint8ClampedArray(w * h * 4); // all transparent
    expect(removeSolidBackground(clear, w, h)).toBe(false);
    const noisy = new Uint8ClampedArray(w * h * 4);
    for (let p = 0; p < w * h; p++) noisy.set([(p * 97) % 256, (p * 53) % 256, (p * 29) % 256, 255], p * 4);
    expect(removeSolidBackground(noisy, w, h)).toBe(false);
  });
});
