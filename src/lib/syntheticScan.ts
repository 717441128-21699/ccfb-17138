import { getSpecies, getSpec } from '../config/presets';
import type {
  CameraSettings,
  DefectTruth,
  GeneratedScan,
  NodeTruth,
  ScanGroundTruth,
  StripTruth
} from '../types';
import { Rng, clamp, clampByte, hash2, lerp } from './rng';

interface EdgeBump {
  yMm: number;
  sigmaMm: number;
  leftAmpMm: number;
  rightAmpMm: number;
}

interface LaidStrip extends StripTruth {
  xLeftBase: number;
  xRightBase: number;
  phaseA: number;
  phaseB: number;
  phaseC: number;
  phaseD: number;
  bumps: EdgeBump[];
  nodeCenters: number[];
  columnTone: Float32Array;
}

function edgeWander(yMm: number, phaseA: number, phaseB: number): number {
  return (
    0.026 * Math.sin(yMm * 0.034 + phaseA) +
    0.014 * Math.sin(yMm * 0.119 + phaseB) +
    0.006 * Math.sin(yMm * 0.271 + phaseA * 0.7)
  );
}

function bumpOffset(yMm: number, bumps: EdgeBump[], side: 'left' | 'right'): number {
  let v = 0;
  for (const b of bumps) {
    const d = (yMm - b.yMm) / b.sigmaMm;
    if (Math.abs(d) < 3.2) {
      v += (side === 'left' ? b.leftAmpMm : b.rightAmpMm) * Math.exp(-0.5 * d * d);
    }
  }
  return v;
}

function leftEdge(s: LaidStrip, yMm: number): number {
  return s.xLeftBase + edgeWander(yMm, s.phaseA, s.phaseB) + bumpOffset(yMm, s.bumps, 'left');
}

function rightEdge(s: LaidStrip, yMm: number): number {
  return s.xRightBase + edgeWander(yMm, s.phaseC, s.phaseD) + bumpOffset(yMm, s.bumps, 'right');
}

function nodeProfile(yMm: number, centers: number[], halfHeight: number): number {
  let p = 0;
  for (const c of centers) {
    const d = (yMm - c) / Math.max(0.8, halfHeight * 0.72);
    if (Math.abs(d) < 3) p = Math.max(p, Math.exp(-0.5 * d * d));
  }
  return p;
}

function blendPixel(
  data: Uint8ClampedArray,
  idx: number,
  r: number,
  g: number,
  b: number,
  alpha: number
): void {
  if (alpha <= 0) return;
  const a = clamp(alpha, 0, 1);
  data[idx] = clampByte(lerp(data[idx], r, a));
  data[idx + 1] = clampByte(lerp(data[idx + 1], g, a));
  data[idx + 2] = clampByte(lerp(data[idx + 2], b, a));
}

function fillBed(
  data: Uint8ClampedArray,
  widthPx: number,
  heightPx: number,
  settings: CameraSettings,
  seed: number
): void {
  const species = getSpecies(settings.speciesId);
  const n = settings.noiseLevel;
  for (let y = 0; y < heightPx; y++) {
    const yMm = y / settings.pxPerMm;
    const weave = 4 * Math.sin(yMm * Math.PI * 2 / 0.55) + 2 * Math.sin(yMm * 1.7);
    for (let x = 0; x < widthPx; x++) {
      const h = hash2(x, y, seed) - 0.5;
      const v = weave + h * n * 0.8;
      const i = (y * widthPx + x) * 4;
      data[i] = clampByte(species.bed.r + v);
      data[i + 1] = clampByte(species.bed.g + v * 0.9);
      data[i + 2] = clampByte(species.bed.b + v * 0.75);
      data[i + 3] = 255;
    }
  }
}

function layStrips(settings: CameraSettings, widthMm: number, rng: Rng): LaidStrip[] {
  const spec = getSpec(settings.specId);
  const strips: LaidStrip[] = [];
  const marginMm = 7;
  let cursor = marginMm;

  for (let i = 0; i < spec.stripCount; i++) {
    const isLast = i === spec.stripCount - 1;
    const widthBias = rng.gaussian() * 0.095;
    const widthMm = clamp(spec.widthMm + widthBias, spec.widthMm * 0.72, spec.widthMm * 1.28);
    const xLeftBase = cursor;
    const xRightBase = cursor + widthMm;
    const gapAfter = isLast ? null : Math.max(0.35, spec.gapMm + rng.gaussian() * 0.075);

    const bumps: EdgeBump[] = [];
    // 少量明确超差段，供报告标出。
    if (rng.chance(0.72)) {
      const narrow = rng.chance(0.55);
      const y = rng.range(45, settings.rollLengthMm - 45);
      const sigma = rng.range(7, 20);
      const excess = settings.widthToleranceMm + rng.range(0.08, 0.24);
      if (narrow) {
        bumps.push({ yMm: y, sigmaMm: sigma, leftAmpMm: excess * 0.45, rightAmpMm: -excess * 0.55 });
      } else {
        bumps.push({ yMm: y, sigmaMm: sigma, leftAmpMm: -excess * 0.45, rightAmpMm: excess * 0.55 });
      }
    }
    if (gapAfter !== null && rng.chance(0.38)) {
      const y = rng.range(45, settings.rollLengthMm - 45);
      const sigma = rng.range(6, 16);
      const excess = settings.gapToleranceMm + rng.range(0.08, 0.2);
      // 右侧篾片左缘右移，使当前缝变宽；通过下一条的 bump 更直接，这里先记录在当前条 right。
      bumps.push({ yMm: y, sigmaMm: sigma, leftAmpMm: 0, rightAmpMm: -excess });
    }

    const nodeCenters: number[] = [];
    let ny = rng.range(25, 70);
    const [nsMin, nsMax] = getSpecies(settings.speciesId).nodeSpacing;
    while (ny < settings.rollLengthMm - 18) {
      nodeCenters.push(ny);
      ny += rng.range(nsMin, nsMax);
    }

    const columnTone = new Float32Array(Math.ceil(widthMm * settings.pxPerMm) + 4);
    for (let x = 0; x < columnTone.length; x++) {
      columnTone[x] =
        11 * Math.sin(x * 0.73 + i * 1.7) +
        5 * Math.sin(x * 2.11 + i * 0.31) +
        (rng.next() - 0.5) * 9;
    }

    const truth: StripTruth = {
      index: i,
      xLeftMm: xLeftBase,
      xRightMm: xRightBase,
      widthMeanMm: widthMm,
      gapAfterMm: gapAfter,
      baseWidthMm: spec.widthMm,
      baseGapAfterMm: spec.gapMm,
      nodeYsMm: nodeCenters
    };

    strips.push({
      ...truth,
      xLeftBase,
      xRightBase,
      phaseA: rng.range(0, Math.PI * 2),
      phaseB: rng.range(0, Math.PI * 2),
      phaseC: rng.range(0, Math.PI * 2),
      phaseD: rng.range(0, Math.PI * 2),
      bumps,
      nodeCenters,
      columnTone
    });

    cursor = xRightBase + (gapAfter ?? marginMm);
  }
  return strips;
}

function drawStrips(
  data: Uint8ClampedArray,
  widthPx: number,
  heightPx: number,
  settings: CameraSettings,
  strips: LaidStrip[]
): { nodes: NodeTruth[] } {
  const ppm = settings.pxPerMm;
  const species = getSpecies(settings.speciesId);
  const nodes: NodeTruth[] = [];

  for (const s of strips) {
    for (let yPx = 0; yPx < heightPx; yPx++) {
      const yMm = yPx / ppm;
      const lMm = leftEdge(s, yMm);
      const rMm = rightEdge(s, yMm);
      const lPx = Math.floor(lMm * ppm) - 1;
      const rPx = Math.ceil(rMm * ppm) + 1;
      const nodeP = nodeProfile(yMm, s.nodeCenters, 2.2);
      const yShade = 5 * Math.sin(yMm * 0.041 + s.phaseA) + 2.5 * Math.sin(yMm * 0.137 + s.phaseC);

      for (let xPx = Math.max(0, lPx); xPx <= Math.min(widthPx - 1, rPx); xPx++) {
        const xMm = (xPx + 0.5) / ppm;
        const covL = clamp((xMm - lMm) * ppm + 0.5, 0, 1);
        const covR = clamp((rMm - xMm) * ppm + 0.5, 0, 1);
        const coverage = Math.min(covL, covR);
        if (coverage <= 0.02) continue;

        const edgeDist = Math.min(xMm - lMm, rMm - xMm);
        const edgeShade = edgeDist < 0.7 ? -(0.7 - edgeDist) * 34 : 0;
        const tone = s.columnTone[clamp(xPx - Math.floor(s.xLeftBase * ppm) + 2, 0, s.columnTone.length - 1)] ?? 0;
        const noise = (hash2(xPx, yPx, settings.seed ^ 0x9e3779b9) - 0.5) * settings.noiseLevel * 1.35;
        const greenTone = species.greenness * (18 + 10 * Math.sin(xPx * 0.11));

        let rr = species.base.r + tone * 0.72 + yShade + edgeShade + noise;
        let gg = species.base.g + tone * 0.62 + yShade * 0.8 + edgeShade + noise * 0.9 + greenTone;
        let bb = species.base.b + tone * 0.42 + yShade * 0.45 + edgeShade * 0.8 + noise * 0.7 - greenTone * 0.25;

        if (nodeP > 0.01) {
          const k = nodeP * 0.62;
          rr = lerp(rr, species.node.r, k);
          gg = lerp(gg, species.node.g, k);
          bb = lerp(bb, species.node.b, k);
        }

        const i = (yPx * widthPx + xPx) * 4;
        const a = coverage * 0.98;
        data[i] = clampByte(lerp(data[i], rr, a));
        data[i + 1] = clampByte(lerp(data[i + 1], gg, a));
        data[i + 2] = clampByte(lerp(data[i + 2], bb, a));
      }
    }

    for (const y of s.nodeCenters) {
      const l = leftEdge(s, y);
      const r = rightEdge(s, y);
      nodes.push({
        stripIndex: s.index,
        xMm: l + 0.25,
        yMm: y - 1.8,
        wMm: Math.max(1, r - l - 0.5),
        hMm: 3.6
      });
    }
  }
  return { nodes };
}

function forPixelsInBox(
  widthPx: number,
  heightPx: number,
  ppm: number,
  box: { x: number; y: number; w: number; h: number },
  fn: (xPx: number, yPx: number, xMm: number, yMm: number, idx: number) => void
): void {
  const x0 = Math.max(0, Math.floor(box.x * ppm) - 1);
  const y0 = Math.max(0, Math.floor(box.y * ppm) - 1);
  const x1 = Math.min(widthPx - 1, Math.ceil((box.x + box.w) * ppm) + 1);
  const y1 = Math.min(heightPx - 1, Math.ceil((box.y + box.h) * ppm) + 1);
  for (let yPx = y0; yPx <= y1; yPx++) {
    const yMm = (yPx + 0.5) / ppm;
    for (let xPx = x0; xPx <= x1; xPx++) {
      const xMm = (xPx + 0.5) / ppm;
      fn(xPx, yPx, xMm, yMm, (yPx * widthPx + xPx) * 4);
    }
  }
}

function drawInsectHole(
  data: Uint8ClampedArray,
  w: number,
  h: number,
  ppm: number,
  d: DefectTruth,
  rng: Rng
): void {
  const cx = d.x + d.w / 2;
  const cy = d.y + d.h / 2;
  const rx = d.w / 2;
  const ry = d.h / 2;
  forPixelsInBox(w, h, ppm, d, (xPx, yPx, xMm, yMm, idx) => {
    const nx = (xMm - cx) / rx;
    const ny = (yMm - cy) / ry;
    const rr = nx * nx + ny * ny;
    const irregular = 0.12 * Math.sin(Math.atan2(ny, nx) * 5 + d.seed);
    if (rr < 1 + irregular) {
      const edge = clamp(1.15 - Math.sqrt(rr), 0, 1);
      const alpha = 0.72 + 0.25 * edge;
      blendPixel(data, idx, 18 + rng.next() * 18, 13 + rng.next() * 10, 8 + rng.next() * 8, alpha);
      if (rr > 0.72 && rr < 1.25) blendPixel(data, idx, 176, 145, 88, 0.22 * (1.25 - rr));
    }
  });
}

function drawMold(
  data: Uint8ClampedArray,
  w: number,
  h: number,
  ppm: number,
  d: DefectTruth,
  rng: Rng
): void {
  const cx = d.x + d.w / 2;
  const cy = d.y + d.h / 2;
  const rx = d.w / 2;
  const ry = d.h / 2;
  const blobs = Array.from({ length: 9 }, () => ({
    x: rng.range(-0.32, 0.32) * d.w,
    y: rng.range(-0.32, 0.32) * d.h,
    rx: rng.range(0.25, 0.62) * rx,
    ry: rng.range(0.25, 0.7) * ry
  }));
  forPixelsInBox(w, h, ppm, { x: d.x - 1, y: d.y - 1, w: d.w + 2, h: d.h + 2 }, (_x, _y, xMm, yMm, idx) => {
    let density = 0;
    for (const b of blobs) {
      const v = ((xMm - cx - b.x) / b.rx) ** 2 + ((yMm - cy - b.y) / b.ry) ** 2;
      density += Math.exp(-v * 1.7);
    }
    const grain = 0.65 + 0.35 * hash2(_x, _y, d.seed);
    density = clamp(density * grain * 1.08, 0, 0.92);
    if (density > 0.08) {
      // 霉斑故意带一点冷青/紫灰色，和暖黄色竹纤维、褐色竹节区分。
      blendPixel(
        data,
        idx,
        38 + rng.next() * 18,
        44 + rng.next() * 18,
        58 + rng.next() * 27,
        density
      );
    }
  });
}

function drawCrack(
  data: Uint8ClampedArray,
  w: number,
  h: number,
  ppm: number,
  d: DefectTruth,
  rng: Rng
): void {
  const segments = Math.max(5, Math.round(d.h / 1.2));
  let x = d.x + d.w / 2;
  const points: Array<[number, number]> = [];
  for (let i = 0; i <= segments; i++) {
    const y = d.y + (d.h * i) / segments;
    x += rng.range(-0.22, 0.22);
    x = clamp(x, d.x + 0.12, d.x + d.w - 0.12);
    points.push([x, y]);
  }
  for (let i = 0; i < points.length - 1; i++) {
    const [x1, y1] = points[i];
    const [x2, y2] = points[i + 1];
    const steps = Math.max(2, Math.ceil(Math.hypot((x2 - x1) * ppm, (y2 - y1) * ppm) * 1.4));
    for (let s = 0; s <= steps; s++) {
      const t = s / steps;
      const cx = lerp(x1, x2, t);
      const cy = lerp(y1, y2, t);
      const radius = rng.range(0.11, 0.22);
      forPixelsInBox(
        w,
        h,
        ppm,
        { x: cx - radius, y: cy - radius, w: radius * 2, h: radius * 2 },
        (_x, _y, xMm, yMm, idx) => {
          const dist = Math.hypot(xMm - cx, (yMm - cy) * 0.8);
          if (dist < radius) blendPixel(data, idx, 24, 17, 11, 0.88 * (1 - dist / radius) + 0.25);
        }
      );
    }
  }
}

function drawGreenResidue(
  data: Uint8ClampedArray,
  w: number,
  h: number,
  ppm: number,
  d: DefectTruth,
  rng: Rng
): void {
  const cx = d.x + d.w / 2;
  const cy = d.y + d.h / 2;
  const rx = d.w / 2;
  const ry = d.h / 2;
  forPixelsInBox(w, h, ppm, d, (xPx, yPx, xMm, yMm, idx) => {
    const a = Math.atan2((yMm - cy) / ry, (xMm - cx) / rx);
    const boundary = 0.78 + 0.18 * Math.sin(a * 4 + d.seed) + 0.1 * Math.sin(a * 9 + d.seed * 0.3);
    const v = ((xMm - cx) / rx) ** 2 + ((yMm - cy) / ry) ** 2;
    if (v < boundary + hash2(xPx, yPx, d.seed) * 0.22) {
      const alpha = 0.45 + 0.32 * hash2(xPx + 19, yPx - 7, d.seed);
      blendPixel(data, idx, 72 + rng.next() * 35, 112 + rng.next() * 48, 42 + rng.next() * 24, alpha);
    }
  });
}

function placeDefects(
  settings: CameraSettings,
  widthPx: number,
  heightPx: number,
  strips: LaidStrip[],
  rng: Rng
): DefectTruth[] {
  const ppm = settings.pxPerMm;
  const defects: DefectTruth[] = [];
  const countPerType = Math.max(4, Math.round(9 * settings.defectDensity * (settings.rollLengthMm / 640)));
  let seq = 1;

  const add = (type: DefectTruth['type'], maker: (strip: LaidStrip) => Omit<DefectTruth, 'id' | 'type' | 'stripIndex' | 'seed'>) => {
    for (let k = 0; k < countPerType; k++) {
      const strip = strips[rng.int(0, strips.length - 1)];
      let box: Omit<DefectTruth, 'id' | 'type' | 'stripIndex' | 'seed'> | null = null;
      for (let attempt = 0; attempt < 30 && !box; attempt++) {
        const candidate = maker(strip);
        const cy = candidate.y + candidate.h / 2;
        const l = leftEdge(strip, cy) + 0.18;
        const r = rightEdge(strip, cy) - 0.18;
        const onNode = strip.nodeCenters.some((n) => Math.abs(n - cy) < 4.2);
        const overlapsOther = defects.some((d) => {
          const pad = 1.4;
          return (
            candidate.x < d.x + d.w + pad &&
            candidate.x + candidate.w > d.x - pad &&
            candidate.y < d.y + d.h + pad &&
            candidate.y + candidate.h > d.y - pad
          );
        });
        if (
          !overlapsOther &&
          candidate.x >= l &&
          candidate.x + candidate.w <= r &&
          cy > 8 &&
          cy < settings.rollLengthMm - 8 &&
          !onNode
        ) {
          box = candidate;
        }
      }
      if (!box) continue;
      const d: DefectTruth = {
        id: `GT-${String(seq++).padStart(3, '0')}`,
        type,
        stripIndex: strip.index,
        seed: rng.int(1, 1e9),
        ...box
      };
      defects.push(d);
    }
  };

  add('insectHole', (s) => {
    const rx = rng.range(0.34, 0.82);
    const ry = rng.range(0.42, 1.15);
    const y = rng.range(12, settings.rollLengthMm - 12);
    const x = rng.range(leftEdge(s, y) + 1.2, rightEdge(s, y) - 1.2) - rx;
    return { x, y: y - ry, w: rx * 2, h: ry * 2 };
  });

  add('mold', (s) => {
    const y = rng.range(14, settings.rollLengthMm - 14);
    const stripW = rightEdge(s, y) - leftEdge(s, y);
    const rx = Math.min(rng.range(1.45, 3.5), stripW / 2 - 0.28);
    const ry = rng.range(1.2, 3.4);
    const x = rng.range(leftEdge(s, y) + 0.2, rightEdge(s, y) - rx * 2 - 0.2);
    return { x, y: y - ry, w: rx * 2, h: ry * 2 };
  });

  add('crack', (s) => {
    const h = rng.range(6, 20);
    const w = rng.range(0.42, 0.9);
    const y = rng.range(12, settings.rollLengthMm - h - 12);
    const cy = y + h / 2;
    const x = rng.range(leftEdge(s, cy) + 0.8, rightEdge(s, cy) - w - 0.8);
    return { x, y, w, h };
  });

  add('greenResidue', (s) => {
    const y = rng.range(12, settings.rollLengthMm - 12);
    const l = leftEdge(s, y);
    const r = rightEdge(s, y);
    const stripW = r - l;
    const rx = Math.min(rng.range(1.2, 3.4), stripW / 2 - 0.22);
    const ry = rng.range(1.1, 3.6);
    // 竹青常残留于篾片边缘，但整块真值仍位于篾片内。
    const edge = rng.chance(0.65);
    const x = edge
      ? rng.chance(0.5)
        ? l + 0.12
        : r - rx * 2 - 0.12
      : rng.range(l + 0.2, r - rx * 2 - 0.2);
    return { x, y: y - ry, w: rx * 2, h: ry * 2 };
  });

  return defects;
}

function drawDefects(data: Uint8ClampedArray, widthPx: number, heightPx: number, ppm: number, defects: DefectTruth[]): void {
  for (const d of defects) {
    const rng = new Rng(d.seed);
    if (d.type === 'insectHole') drawInsectHole(data, widthPx, heightPx, ppm, d, rng);
    else if (d.type === 'mold') drawMold(data, widthPx, heightPx, ppm, d, rng);
    else if (d.type === 'crack') drawCrack(data, widthPx, heightPx, ppm, d, rng);
    else drawGreenResidue(data, widthPx, heightPx, ppm, d, rng);
  }
}

export function generateScan(settings: CameraSettings): GeneratedScan {
  const ppm = settings.pxPerMm;
  const rng = new Rng(settings.seed);
  const spec = getSpec(settings.specId);
  const approximateWidthMm =
    14 + spec.stripCount * spec.widthMm + (spec.stripCount - 1) * spec.gapMm + 4;
  const widthMm = approximateWidthMm;
  const widthPx = Math.ceil(widthMm * ppm);
  const heightPx = Math.ceil(settings.rollLengthMm * ppm);
  const rgba = new Uint8ClampedArray(widthPx * heightPx * 4);

  fillBed(rgba, widthPx, heightPx, settings, settings.seed);
  const strips = layStrips({ ...settings, rollLengthMm: settings.rollLengthMm }, widthMm, rng);
  const { nodes } = drawStrips(rgba, widthPx, heightPx, settings, strips);
  const defects = placeDefects(settings, widthPx, heightPx, strips, rng);
  drawDefects(rgba, widthPx, heightPx, ppm, defects);

  // 轻微传感器噪声在所有像素上再叠加一次。
  if (settings.noiseLevel > 0) {
    for (let i = 0; i < rgba.length; i += 4) {
      const n = (hash2(i & 65535, (i / 65536) | 0, settings.seed ^ 0x51ed) - 0.5) * settings.noiseLevel * 0.45;
      rgba[i] = clampByte(rgba[i] + n);
      rgba[i + 1] = clampByte(rgba[i + 1] + n);
      rgba[i + 2] = clampByte(rgba[i + 2] + n);
    }
  }

  const truth: ScanGroundTruth = {
    widthMm,
    lengthMm: settings.rollLengthMm,
    pxPerMm: ppm,
    strips: strips.map(({ ...s }) => {
      const copy: StripTruth = {
        index: s.index,
        xLeftMm: s.xLeftMm,
        xRightMm: s.xRightMm,
        widthMeanMm: s.widthMeanMm,
        gapAfterMm: s.gapAfterMm,
        baseWidthMm: s.baseWidthMm,
        baseGapAfterMm: s.baseGapAfterMm,
        nodeYsMm: s.nodeYsMm
      };
      return copy;
    }),
    defects,
    nodes,
    speciesId: settings.speciesId,
    specId: settings.specId,
    seed: settings.seed
  };

  return { widthPx, heightPx, pxPerMm: ppm, rgba, truth };
}

/** 从合成长图中取一条相机线，模拟速度变化时的时间采样。 */
export function sampleScanLine(scan: GeneratedScan, physicalYMm: number): Uint8ClampedArray {
  const ppm = scan.pxPerMm;
  const y0 = clamp(Math.floor(physicalYMm * ppm), 0, scan.heightPx - 1);
  const y1 = clamp(y0 + 1, 0, scan.heightPx - 1);
  const fy = clamp(physicalYMm * ppm - y0, 0, 1);
  const out = new Uint8ClampedArray(scan.widthPx * 4);
  const row0 = y0 * scan.widthPx * 4;
  const row1 = y1 * scan.widthPx * 4;
  for (let i = 0; i < out.length; i += 4) {
    out[i] = lerp(scan.rgba[row0 + i], scan.rgba[row1 + i], fy);
    out[i + 1] = lerp(scan.rgba[row0 + i + 1], scan.rgba[row1 + i + 1], fy);
    out[i + 2] = lerp(scan.rgba[row0 + i + 2], scan.rgba[row1 + i + 2], fy);
    out[i + 3] = 255;
  }
  return out;
}
