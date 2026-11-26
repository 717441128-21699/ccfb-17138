import type { BoxMm, CameraSettings, DefectDetection, StripMeasurement } from '../types';
import { clamp } from './rng';
import { connectedComponents, dilateMask, boxIntersectionArea } from './vision';

interface Roi {
  x0Px: number;
  y0Px: number;
  width: number;
  height: number;
  rgba: Uint8ClampedArray;
  luma: Float32Array;
  medianLuma: number;
  leftMm: number;
  rightMm: number;
}

function medianLumaFromHistogram(luma: Float32Array): number {
  const hist = new Uint32Array(256);
  for (let i = 0; i < luma.length; i += 3) hist[clamp(Math.round(luma[i]), 0, 255)]++;
  const target = luma.length / 3 / 2;
  let acc = 0;
  for (let v = 0; v < 256; v++) {
    acc += hist[v];
    if (acc >= target) return v;
  }
  return 160;
}

function buildRoi(
  rgba: Uint8ClampedArray,
  widthPx: number,
  heightPx: number,
  m: StripMeasurement,
  ppm: number
): Roi | null {
  const x0Px = clamp(Math.floor(m.leftMm * ppm) - 3, 0, widthPx - 1);
  const x1Px = clamp(Math.ceil(m.rightMm * ppm) + 3, x0Px + 1, widthPx);
  const y0Px = 0;
  const y1Px = heightPx;
  const rw = x1Px - x0Px;
  const rh = y1Px - y0Px;
  if (rw < 4 || rh < 4) return null;
  const roi = new Uint8ClampedArray(rw * rh * 4);
  for (let y = 0; y < rh; y++) {
    const srcStart = ((y0Px + y) * widthPx + x0Px) * 4;
    const dstStart = y * rw * 4;
    roi.set(rgba.subarray(srcStart, srcStart + rw * 4), dstStart);
  }
  const luma = new Float32Array(rw * rh);
  for (let p = 0, i = 0; p < luma.length; p++, i += 4) {
    luma[p] = 0.2126 * roi[i] + 0.7152 * roi[i + 1] + 0.0722 * roi[i + 2];
  }
  return {
    x0Px,
    y0Px,
    width: rw,
    height: rh,
    rgba: roi,
    luma,
    medianLuma: medianLumaFromHistogram(luma),
    leftMm: x0Px / ppm,
    rightMm: x1Px / ppm
  };
}

function detectNodes(roi: Roi, globalX0Px: number, ppm: number, stripWidthPx: number): { nodeMask: Uint8Array; boxes: BoxMm[] } {
  const { width: w, height: h, luma, medianLuma } = roi;
  const nodeMask = new Uint8Array(w * h);
  const rowMean = new Float64Array(h);
  const rowDarkFrac = new Float64Array(h);
  const rowRunFrac = new Float64Array(h);
  const rowWarm = new Float64Array(h);
  for (let y = 0; y < h; y++) {
    let sum = 0;
    let dark = 0;
    let warmSum = 0;
    let run = 0;
    let maxRun = 0;
    for (let x = 0; x < w; x++) {
      const p = y * w + x;
      const v = luma[p];
      sum += v;
      const i = p * 4;
      const greenish = roi.rgba[i + 1] > roi.rgba[i] + 8 && roi.rgba[i + 1] > roi.rgba[i + 2] + 14;
      const isDark = v < medianLuma - 26 && !greenish;
      if (isDark) {
        dark++;
        warmSum += roi.rgba[i] - roi.rgba[i + 2];
        run++;
        if (run > maxRun) maxRun = run;
      } else {
        run = 0;
      }
    }
    rowMean[y] = sum / w;
    rowDarkFrac[y] = dark / w;
    rowRunFrac[y] = maxRun / Math.max(1, stripWidthPx);
    rowWarm[y] = dark ? warmSum / dark : 0;
  }

  const rows = new Uint8Array(h);
  for (let y = 0; y < h; y++) {
    rows[y] =
      rowMean[y] < medianLuma - 16 &&
      rowDarkFrac[y] > 0.58 &&
      rowRunFrac[y] > 0.7 &&
      rowWarm[y] > 13
        ? 1
        : 0;
  }
  // 闭运算：允许节中心有 1~2 行高光脊线。
  for (let pass = 0; pass < 5; pass++) {
    const next = rows.slice();
    for (let y = 1; y < h - 1; y++) {
      if (!rows[y] && (rows[y - 1] || rows[y + 1]) && rowMean[y] < medianLuma - 12) next[y] = 1;
    }
    rows.set(next);
  }

  const boxes: BoxMm[] = [];
  let start = -1;
  for (let y = 0; y <= h; y++) {
    const on = y < h && rows[y];
    if (on && start < 0) start = y;
    if ((!on || y === h) && start >= 0) {
      let end = y - 1;
      while (start > 0 && rows[start - 1]) start--;
      while (end < h - 1 && rows[end + 1]) end++;
      const heightPx = end - start + 1;
      if (heightPx >= 14 && heightPx <= 70) {
        const pad = 5;
        const ya = Math.max(0, start - pad);
        const yb = Math.min(h - 1, end + pad);
        for (let yy = ya; yy <= yb; yy++) {
          for (let x = 0; x < w; x++) nodeMask[yy * w + x] = 1;
        }
        boxes.push({
          x: globalX0Px / ppm + 1 / ppm,
          y: start / ppm,
          w: (w - 2) / ppm,
          h: heightPx / ppm
        });
      }
      start = -1;
    }
  }
  return { nodeMask, boxes };
}

function overlapsExisting(
  box: BoxMm,
  existing: DefectDetection[],
  threshold = 0.25
): boolean {
  for (const d of existing) {
    const inter = boxIntersectionArea(box, d);
    const minArea = Math.min(box.w * box.h, d.w * d.h);
    if (minArea > 0 && inter / minArea > threshold) return true;
  }
  return false;
}

export function detectDefects(
  rgba: Uint8ClampedArray,
  widthPx: number,
  heightPx: number,
  settings: CameraSettings,
  measurements: StripMeasurement[],
  debug?: { soft?: unknown[]; strong?: unknown[] }
): { detections: DefectDetection[]; nodes: BoxMm[] } {
  const ppm = settings.pxPerMm;
  const detections: DefectDetection[] = [];
  const nodes: BoxMm[] = [];
  let detSeq = 1;

  measurements.forEach((m) => {
    const roi = buildRoi(rgba, widthPx, heightPx, m, ppm);
    if (!roi) return;
    const { width: w, height: h, luma, rgba: rgb, medianLuma } = roi;
    const { nodeMask, boxes: nodeBoxes } = detectNodes(
      roi,
      roi.x0Px,
      ppm,
      Math.max(8, (m.rightMm - m.leftMm) * ppm)
    );
    for (const b of nodeBoxes) nodes.push(b);

    const interior = new Uint8Array(w * h);
    const greenInterior = new Uint8Array(w * h);
    const guardPx = Math.ceil(0.58 * ppm);
    const greenGuardPx = Math.ceil(0.16 * ppm);
    const leftInteriorPx = Math.max(guardPx, Math.ceil((m.leftMm - roi.leftMm) * ppm) + guardPx);
    const rightInteriorPx = Math.min(w - guardPx, Math.floor((m.rightMm - roi.leftMm) * ppm) - guardPx);
    const leftGreenPx = Math.max(greenGuardPx, Math.ceil((m.leftMm - roi.leftMm) * ppm) + greenGuardPx);
    const rightGreenPx = Math.min(w - greenGuardPx, Math.floor((m.rightMm - roi.leftMm) * ppm) - greenGuardPx);
    for (let y = 0; y < h; y++) {
      for (let x = leftInteriorPx; x <= rightInteriorPx; x++) interior[y * w + x] = 1;
      for (let x = leftGreenPx; x <= rightGreenPx; x++) greenInterior[y * w + x] = 1;
    }

    const greenMask = new Uint8Array(w * h);
    const strongMask = new Uint8Array(w * h);
    const softMask = new Uint8Array(w * h);
    const moldColorMask = new Uint8Array(w * h);
    const strongThreshold = Math.min(108, medianLuma - 50);
    const softThreshold = medianLuma - 31;

    for (let p = 0, i = 0; p < w * h; p++, i += 4) {
      const r = rgb[i];
      const g = rgb[i + 1];
      const b = rgb[i + 2];
      const greenScore = g - (r + b) / 2;
      if (greenInterior[p] && !nodeMask[p] && greenScore > 15 && g > r + 9 && g > b + 17 && g > 82) {
        greenMask[p] = 1;
      }
      if (interior[p] && luma[p] < medianLuma - 22 && b > r + 4 && b >= g - 9) {
        // 即使冷色霉斑被横向纹理/误判竹节覆盖，也保留其颜色证据。
        moldColorMask[p] = 1;
      }
      if (!interior[p] || nodeMask[p]) continue;
      if (luma[p] < strongThreshold) strongMask[p] = 1;
      if (luma[p] < softThreshold) softMask[p] = 1;
    }

    const addDetection = (
      type: DefectDetection['type'],
      minX: number,
      minY: number,
      maxX: number,
      maxY: number,
      area: number,
      perimeter: number,
      meanLuma: number,
      greenScore: number,
      confidence: number
    ): void => {
      const x = (roi.x0Px + minX) / ppm;
      const y = (roi.y0Px + minY) / ppm;
      const bw = (maxX - minX + 1) / ppm;
      const bh = (maxY - minY + 1) / ppm;
      detections.push({
        id: `D-${String(detSeq++).padStart(4, '0')}`,
        type,
        x,
        y,
        w: bw,
        h: bh,
        confidence: clamp(confidence, 0, 0.99),
        areaMm2: area / (ppm * ppm),
        stripIndex: m.stripIndex,
        circularity: clamp((4 * Math.PI * area) / Math.max(1, perimeter * perimeter), 0, 1),
        aspect: Math.max(bw, bh) / Math.max(0.01, Math.min(bw, bh)),
        meanLuma,
        greenScore
      });
    };

    // 绿色竹青残留：稍作膨胀以连接同一块纹理。
    const greenDilated = dilateMask(greenMask, w, h, 2);
    for (const c of connectedComponents(greenDilated, w, h, luma, rgb)) {
      const bw = (c.maxX - c.minX + 1) / ppm;
      const bh = (c.maxY - c.minY + 1) / ppm;
      const areaMm2 = c.area / ppm ** 2;
      if (areaMm2 < 0.75 || bw < 0.8 || bh < 0.8) continue;
      const meanGreen = c.sumGreen / Math.max(1, c.area);
      addDetection(
        'greenResidue',
        c.minX,
        c.minY,
        c.maxX,
        c.maxY,
        c.area,
        c.perimeter,
        c.sumLuma / c.area,
        meanGreen,
        0.72 + Math.min(0.25, meanGreen / 80)
      );
    }

    // 强暗目标：虫眼和裂缝。8 邻域连通可保留锯齿裂缝；断裂框最后按共线关系合并。
    for (const c of connectedComponents(strongMask, w, h, luma, rgb)) {
      const bwPx = c.maxX - c.minX + 1;
      const bhPx = c.maxY - c.minY + 1;
      const bw = bwPx / ppm;
      const bh = bhPx / ppm;
      const areaMm2 = c.area / ppm ** 2;
      if (areaMm2 < 0.055) continue;
      const verticalAspect = bhPx / Math.max(1, bwPx);
      const circ = clamp((4 * Math.PI * c.area) / Math.max(1, c.perimeter * c.perimeter), 0, 1);
      const mean = c.sumLuma / c.area;

      if (verticalAspect >= 2.7 && bh >= 3.0 && bw <= 2.4) {
        addDetection('crack', c.minX, c.minY, c.maxX, c.maxY, c.area, c.perimeter, mean, c.sumGreen / c.area, 0.82);
      } else if (
        areaMm2 >= 0.045 &&
        areaMm2 <= 4.2 &&
        bw <= 2.55 &&
        bh <= 3.45 &&
        mean < 113 &&
        verticalAspect < 3.3
      ) {
        const fill = c.area / Math.max(1, bwPx * bhPx);
        if (circ > 0.31 || fill > 0.38) {
          addDetection('insectHole', c.minX, c.minY, c.maxX, c.maxY, c.area, c.perimeter, mean, c.sumGreen / c.area, 0.78 + circ * 0.18);
        }
      } else if (areaMm2 >= 0.9 && bw >= 2.0 && bh >= 2.0 && bw <= 9 && bh <= 9 && mean < 142) {
        // 霉斑最暗的核心也会进入强阈值；尺寸/边界填充明显大于虫眼。
        addDetection('mold', c.minX, c.minY, c.maxX, c.maxY, c.area, c.perimeter, mean, c.sumGreen / c.area, 0.7);
      }
    }

    // 软暗目标先做小半径连接，再按空间邻近聚类，把霉斑的多个菌丝/色块合成一个框。
    type MoldCluster = {
      x: number; y: number; w: number; h: number;
      areaMm2: number; meanLuma: number; greenScore: number;
    };
    const moldParts: MoldCluster[] = [];
    const moldEvidence = new Uint8Array(w * h);
    for (let p = 0; p < moldEvidence.length; p++) {
      if (softMask[p] || moldColorMask[p]) moldEvidence[p] = 1;
    }
    const softForCc = dilateMask(moldEvidence, w, h, 2);
    for (const c of connectedComponents(softForCc, w, h, luma, rgb)) {
      const bw = (c.maxX - c.minX + 1) / ppm;
      const bh = (c.maxY - c.minY + 1) / ppm;
      const areaMm2 = c.area / ppm ** 2;
      const meanLuma = c.sumLuma / c.area;
      if (areaMm2 < 0.22 || meanLuma > 153 || bw > 8.5 || bh > 8.5) continue;
      moldParts.push({
        x: (roi.x0Px + c.minX) / ppm,
        y: c.minY / ppm,
        w: bw,
        h: bh,
        areaMm2,
        meanLuma,
        greenScore: c.sumGreen / c.area
      });
    }

    const moldClusters: MoldCluster[] = [];
    for (const p of moldParts.sort((a, b) => a.y - b.y)) {
      let target: MoldCluster | null = null;
      for (const cl of moldClusters) {
        const gapX = Math.max(0, Math.max(cl.x, p.x) - Math.min(cl.x + cl.w, p.x + p.w));
        const gapY = Math.max(0, Math.max(cl.y, p.y) - Math.min(cl.y + cl.h, p.y + p.h));
        const unionW = Math.max(cl.x + cl.w, p.x + p.w) - Math.min(cl.x, p.x);
        const unionH = Math.max(cl.y + cl.h, p.y + p.h) - Math.min(cl.y, p.y);
        if (gapX < 2.1 && gapY < 3.4 && unionW <= 9.5 && unionH <= 9.5) {
          target = cl;
          break;
        }
      }
      if (!target) {
        moldClusters.push({ ...p });
        continue;
      }
      const totalArea = target.areaMm2 + p.areaMm2;
      target.meanLuma = (target.meanLuma * target.areaMm2 + p.meanLuma * p.areaMm2) / totalArea;
      target.greenScore = (target.greenScore * target.areaMm2 + p.greenScore * p.areaMm2) / totalArea;
      target.x = Math.min(target.x, p.x);
      target.y = Math.min(target.y, p.y);
      target.w = Math.max(target.x + target.w, p.x + p.w) - target.x;
      target.h = Math.max(target.y + target.h, p.y + p.h) - target.y;
      target.areaMm2 = totalArea;
    }

    for (const cl of moldClusters) {
      debug?.soft?.push(cl);
      if (cl.w < 1.7 || cl.h < 0.8 || cl.areaMm2 < 0.9 || cl.meanLuma > 146) continue;
      if (Math.max(cl.w, cl.h) / Math.max(0.1, Math.min(cl.w, cl.h)) > 5.2) continue;
      const box = { x: cl.x, y: cl.y, w: cl.w, h: cl.h };

      // 冷色像素占比用于排除暖黄色竹纤维形成的软暗纹理。
      const cx0 = Math.max(0, Math.floor(cl.x * ppm - roi.x0Px));
      const cy0 = Math.max(0, Math.floor(cl.y * ppm));
      const cx1 = Math.min(w - 1, Math.ceil((cl.x + cl.w) * ppm - roi.x0Px));
      const cy1 = Math.min(h - 1, Math.ceil((cl.y + cl.h) * ppm));
      let coolPixels = 0;
      for (let yy = cy0; yy <= cy1; yy++) {
        for (let xx = cx0; xx <= cx1; xx++) coolPixels += moldColorMask[yy * w + xx];
      }
      const bboxPx = Math.max(1, (cx1 - cx0 + 1) * (cy1 - cy0 + 1));
      const coolRatio = coolPixels / bboxPx;
      if (cl.meanLuma > 138 && coolRatio < 0.08) continue;

      if (overlapsExisting(box, detections.filter((d) => d.type === 'crack'), 0.28)) continue;
      const overlappingHoleIndex = detections.findIndex((d) => d.type === 'insectHole' && boxIntersectionArea(box, d) / Math.min(box.w * box.h, d.w * d.h) > 0.45);
      if (overlappingHoleIndex >= 0) {
        const hole = detections[overlappingHoleIndex];
        const substantiallyLarger = box.w >= 2.8 && box.h >= 2.2 && box.w * box.h > 2.4 * hole.w * hole.h;
        if (!substantiallyLarger) continue;
        detections.splice(overlappingHoleIndex, 1);
      }
      // 霉斑聚类之间只保留一个框。
      if (overlapsExisting(box, detections.filter((d) => d.type === 'mold'), 0.34)) continue;
      const minX = cl.x * ppm - roi.x0Px;
      const minY = cl.y * ppm;
      addDetection(
        'mold',
        minX,
        minY,
        minX + cl.w * ppm - 1,
        minY + cl.h * ppm - 1,
        cl.areaMm2 * ppm * ppm,
        2 * (cl.w + cl.h) * ppm,
        cl.meanLuma,
        cl.greenScore,
        0.7
      );
    }
  });

  // 同一类相邻框做一次轻量合并，避免阈值边缘产生重复标注。
  return { detections: mergeNearbyDetections(detections, ppm), nodes };
}

function mergeNearbyDetections(items: DefectDetection[], ppm: number): DefectDetection[] {
  const out: DefectDetection[] = [];
  const used = new Set<string>();
  for (const d of items.sort((a, b) => b.confidence - a.confidence)) {
    if (used.has(d.id)) continue;
    used.add(d.id);
    let merged = { ...d };
    for (const e of items) {
      if (used.has(e.id) || e.type !== d.type) continue;
      const xCenterClose = Math.abs(e.x + e.w / 2 - (merged.x + merged.w / 2)) < 1.1;
      const yGap = Math.max(
        0,
        Math.max(e.y, merged.y) - Math.min(e.y + e.h, merged.y + merged.h)
      );
      const collinearCrack = d.type === 'crack' && xCenterClose && yGap < 4.0;
      const close =
        Math.abs(e.x + e.w / 2 - (merged.x + merged.w / 2)) < 1.2 &&
        Math.abs(e.y + e.h / 2 - (merged.y + merged.h / 2)) < 2.0;
      const overlap = boxIntersectionArea(merged, e) / Math.min(merged.w * merged.h, e.w * e.h + 1e-6);
      if (collinearCrack || close || overlap > 0.35) {
        used.add(e.id);
        const x1 = Math.min(merged.x, e.x);
        const y1 = Math.min(merged.y, e.y);
        const x2 = Math.max(merged.x + merged.w, e.x + e.w);
        const y2 = Math.max(merged.y + merged.h, e.y + e.h);
        merged = {
          ...merged,
          x: x1,
          y: y1,
          w: x2 - x1,
          h: y2 - y1,
          confidence: Math.max(merged.confidence, e.confidence),
          areaMm2: merged.areaMm2 + e.areaMm2
        };
      }
    }
    merged.id = `D-${String(out.length + 1).padStart(4, '0')}`;
    void ppm;
    out.push(merged);
  }
  return out.sort((a, b) => a.y - b.y || a.x - b.x);
}
