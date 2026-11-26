export interface ComponentStats {
  id: number;
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
  area: number;
  perimeter: number;
  sumLuma: number;
  sumGreen: number;
  pixels?: Int32Array;
}

/**
 * 8 邻域连通域。mask 中 1 为候选；遍历后会被改成 2。
 * 用显式栈而不是递归，避免长裂缝/大霉斑爆栈。
 */
export function connectedComponents(
  mask: Uint8Array,
  width: number,
  height: number,
  luma?: Float32Array,
  rgb?: Uint8ClampedArray,
  rgbOffset = 0,
  rgbWidth = width,
  keepPixels = false
): ComponentStats[] {
  const comps: ComponentStats[] = [];
  const stack: number[] = [];
  let id = 0;

  for (let start = 0; start < mask.length; start++) {
    if (mask[start] !== 1) continue;
    id++;
    let minX = width;
    let minY = height;
    let maxX = -1;
    let maxY = -1;
    let area = 0;
    let perimeter = 0;
    let sumLuma = 0;
    let sumGreen = 0;
    const pixels: number[] | undefined = keepPixels ? [] : undefined;

    mask[start] = 2;
    stack.push(start);

    while (stack.length) {
      const p = stack.pop()!;
      const x = p % width;
      const y = (p / width) | 0;
      area++;
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
      if (pixels) pixels.push(p);
      if (luma) sumLuma += luma[p];
      if (rgb) {
        const gi = rgbOffset + (y * rgbWidth + x) * 4;
        sumGreen += rgb[gi + 1] - (rgb[gi] + rgb[gi + 2]) * 0.5;
      }

      // 4 邻域边界长度，用于圆度近似。
      if (x === 0 || mask[p - 1] === 0) perimeter++;
      if (x === width - 1 || mask[p + 1] === 0) perimeter++;
      if (y === 0 || mask[p - width] === 0) perimeter++;
      if (y === height - 1 || mask[p + width] === 0) perimeter++;

      for (let dy = -1; dy <= 1; dy++) {
        const yy = y + dy;
        if (yy < 0 || yy >= height) continue;
        for (let dx = -1; dx <= 1; dx++) {
          if (dx === 0 && dy === 0) continue;
          const xx = x + dx;
          if (xx < 0 || xx >= width) continue;
          const q = yy * width + xx;
          if (mask[q] === 1) {
            mask[q] = 2;
            stack.push(q);
          }
        }
      }
    }

    comps.push({
      id,
      minX,
      maxX,
      minY,
      maxY,
      area,
      perimeter,
      sumLuma,
      sumGreen,
      pixels: pixels ? Int32Array.from(pixels) : undefined
    });
  }

  return comps;
}

export function dilateMask(mask: Uint8Array, width: number, height: number, radius: number): Uint8Array {
  if (radius <= 0) return mask.slice();
  const out = new Uint8Array(mask.length);
  const r = Math.ceil(radius);
  for (let y = 0; y < height; y++) {
    const y0 = Math.max(0, y - r);
    const y1 = Math.min(height - 1, y + r);
    for (let x = 0; x < width; x++) {
      let v = 0;
      const x0 = Math.max(0, x - r);
      const x1 = Math.min(width - 1, x + r);
      outer: for (let yy = y0; yy <= y1; yy++) {
        const row = yy * width;
        for (let xx = x0; xx <= x1; xx++) {
          if (mask[row + xx]) {
            v = 1;
            break outer;
          }
        }
      }
      out[y * width + x] = v;
    }
  }
  return out;
}

export function boxIoU(
  a: { x: number; y: number; w: number; h: number },
  b: { x: number; y: number; w: number; h: number }
): number {
  const x1 = Math.max(a.x, b.x);
  const y1 = Math.max(a.y, b.y);
  const x2 = Math.min(a.x + a.w, b.x + b.w);
  const y2 = Math.min(a.y + a.h, b.y + b.h);
  const iw = Math.max(0, x2 - x1);
  const ih = Math.max(0, y2 - y1);
  const inter = iw * ih;
  const union = a.w * a.h + b.w * b.h - inter;
  return union > 0 ? inter / union : 0;
}

export function boxIntersectionArea(
  a: { x: number; y: number; w: number; h: number },
  b: { x: number; y: number; w: number; h: number }
): number {
  const x1 = Math.max(a.x, b.x);
  const y1 = Math.max(a.y, b.y);
  const x2 = Math.min(a.x + a.w, b.x + b.w);
  const y2 = Math.min(a.y + a.h, b.y + b.h);
  return Math.max(0, x2 - x1) * Math.max(0, y2 - y1);
}
