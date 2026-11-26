import { getSpec } from '../config/presets';
import type {
  CameraSettings,
  EdgePoint,
  StripMeasurement,
  ToleranceEvent,
  WidthHistogramBin
} from '../types';
import { clamp } from './rng';

interface BrightRun {
  start: number;
  end: number;
  leftPx: number;
  rightPx: number;
  mean: number;
}

function quantile(sorted: number[], q: number): number {
  if (!sorted.length) return 0;
  const pos = (sorted.length - 1) * clamp(q, 0, 1);
  const base = Math.floor(pos);
  const rest = pos - base;
  return sorted[base + 1] !== undefined ? sorted[base] + rest * (sorted[base + 1] - sorted[base]) : sorted[base];
}

function median(values: number[]): number {
  return quantile([...values].sort((a, b) => a - b), 0.5);
}

function std(values: number[], mean: number): number {
  if (values.length < 2) return 0;
  let s = 0;
  for (const v of values) s += (v - mean) ** 2;
  return Math.sqrt(s / (values.length - 1));
}

function subpixelCrossing(
  profile: Float64Array,
  threshold: number,
  index: number,
  direction: 'rising' | 'falling'
): number | null {
  // 在粗边缘附近寻找梯度最大且方向正确的阈值交叉。
  let best: { x0: number; strength: number } | null = null;
  const from = Math.max(1, index - 5);
  const to = Math.min(profile.length - 2, index + 5);
  for (let x = from; x <= to; x++) {
    const rising = profile[x - 1] <= threshold && profile[x] > threshold;
    const falling = profile[x] > threshold && profile[x + 1] <= threshold;
    if (direction === 'rising' && rising) {
      const strength = profile[x] - profile[x - 1];
      if (!best || strength > best.strength) best = { x0: x - 1, strength };
    }
    if (direction === 'falling' && falling) {
      const strength = profile[x] - profile[x + 1];
      if (!best || strength > best.strength) best = { x0: x, strength };
    }
  }
  if (!best) return null;
  const x0 = best.x0;
  const p0 = profile[x0];
  const p1 = profile[x0 + 1];
  const t = Math.abs(p1 - p0) < 1e-6 ? 0.5 : clamp((threshold - p0) / (p1 - p0), 0, 1);
  // 像素中心坐标为 x + 0.5，交叉点在两个中心之间。
  return x0 + 0.5 + t;
}

function detectBandEdges(
  rgba: Uint8ClampedArray,
  widthPx: number,
  heightPx: number,
  yCenterMm: number,
  settings: CameraSettings
): Array<{ leftMm: number; rightMm: number; meanLuma: number }> {
  const ppm = settings.pxPerMm;
  const bandMm = 8;
  const y0 = Math.max(0, Math.floor((yCenterMm - bandMm / 2) * ppm));
  const y1 = Math.min(heightPx, Math.ceil((yCenterMm + bandMm / 2) * ppm));
  const profile = new Float64Array(widthPx);
  let nRows = 0;

  for (let y = y0; y < y1; y += 2) {
    nRows++;
    const row = y * widthPx * 4;
    for (let x = 0; x < widthPx; x++) {
      const i = row + x * 4;
      profile[x] += 0.2126 * rgba[i] + 0.7152 * rgba[i + 1] + 0.0722 * rgba[i + 2];
    }
  }
  if (!nRows) return [];
  for (let x = 0; x < widthPx; x++) profile[x] /= nRows;

  const smooth = new Float64Array(widthPx);
  for (let x = 0; x < widthPx; x++) {
    smooth[x] =
      (profile[Math.max(0, x - 2)] +
        2 * profile[Math.max(0, x - 1)] +
        3 * profile[x] +
        2 * profile[Math.min(widthPx - 1, x + 1)] +
        profile[Math.min(widthPx - 1, x + 2)]) /
      9;
  }

  const sorted = Array.from(smooth).sort((a, b) => a - b);
  const low = quantile(sorted, 0.12);
  const high = quantile(sorted, 0.82);
  const threshold = clamp(low + 0.46 * (high - low), 62, 128);

  const spec = getSpec(settings.specId);
  const nominalWPx = spec.widthMm * ppm;
  const minW = nominalWPx * 0.55;
  const maxW = nominalWPx * 1.65;
  const runs: BrightRun[] = [];
  let start = -1;
  let sum = 0;
  let count = 0;

  for (let x = 0; x <= widthPx; x++) {
    const bright = x < widthPx && smooth[x] > threshold;
    if (bright) {
      if (start < 0) start = x;
      sum += smooth[x];
      count++;
    } else if (start >= 0) {
      const end = x - 1;
      const w = end - start + 1;
      if (w >= minW && w <= maxW) {
        runs.push({ start, end, leftPx: start, rightPx: end, mean: sum / Math.max(1, count) });
      }
      start = -1;
      sum = 0;
      count = 0;
    }
  }

  const edges: Array<{ leftMm: number; rightMm: number; meanLuma: number }> = [];
  for (const run of runs) {
    const leftCross = subpixelCrossing(smooth, threshold, run.start, 'rising');
    const rightCross = subpixelCrossing(smooth, threshold, run.end, 'falling');
    if (leftCross === null || rightCross === null) continue;
    const leftMm = leftCross / ppm;
    const rightMm = rightCross / ppm;
    if (rightMm - leftMm < spec.widthMm * 0.55 || rightMm - leftMm > spec.widthMm * 1.65) continue;
    edges.push({ leftMm, rightMm, meanLuma: run.mean });
  }
  return edges.sort((a, b) => a.leftMm - b.leftMm);
}

export function analyzeMeasurements(
  rgba: Uint8ClampedArray,
  widthPx: number,
  heightPx: number,
  settings: CameraSettings
): { measurements: StripMeasurement[]; rawEvents: ToleranceEvent[] } {
  const spec = getSpec(settings.specId);
  const ppm = settings.pxPerMm;
  const samplesByStrip: EdgePoint[][] = Array.from({ length: spec.stripCount }, () => []);
  const stepMm = 5;

  for (let yMm = 6; yMm <= settings.rollLengthMm - 6; yMm += stepMm) {
    const edges = detectBandEdges(rgba, widthPx, heightPx, yMm, settings);
    if (edges.length < Math.max(2, spec.stripCount - 2)) continue;

    // 正常合成/安装条件下顺序固定。若少量带缺检，按最近邻匹配到已有篾条序号。
    if (edges.length === spec.stripCount) {
      edges.forEach((e, i) => {
        const gapAfter = i < edges.length - 1 ? edges[i + 1].leftMm - e.rightMm : null;
        const widthDev = Math.abs(e.rightMm - e.leftMm - spec.widthMm);
        if (widthDev > Math.max(1.05, settings.widthToleranceMm * 3.2)) return;
        const plausibleGap =
          gapAfter !== null && Math.abs(gapAfter - spec.gapMm) <= Math.max(1.0, settings.gapToleranceMm * 3.4)
            ? gapAfter
            : null;
        samplesByStrip[i].push({
          yMm,
          leftMm: e.leftMm,
          rightMm: e.rightMm,
          widthMm: e.rightMm - e.leftMm,
          gapAfterMm: plausibleGap
        });
      });
    } else {
      for (const e of edges) {
        const center = (e.leftMm + e.rightMm) / 2;
        let bestI = -1;
        let bestD = Infinity;
        samplesByStrip.forEach((arr, i) => {
          const recent = arr[arr.length - 1];
          const predicted = recent ? (recent.leftMm + recent.rightMm) / 2 : 7 + i * (spec.widthMm + spec.gapMm);
          const d = Math.abs(center - predicted);
          if (d < bestD) {
            bestD = d;
            bestI = i;
          }
        });
        if (bestI >= 0 && bestD < spec.widthMm * 0.75) {
          const next = edges
            .filter((x) => x.leftMm > e.rightMm)
            .sort((a, b) => a.leftMm - b.leftMm)[0];
        const width = e.rightMm - e.leftMm;
        if (Math.abs(width - spec.widthMm) > Math.max(1.05, settings.widthToleranceMm * 3.2)) continue;
        const rawGap = next ? next.leftMm - e.rightMm : null;
        const gap =
          rawGap !== null && Math.abs(rawGap - spec.gapMm) <= Math.max(1.0, settings.gapToleranceMm * 3.4)
            ? rawGap
            : null;
        samplesByStrip[bestI].push({
          yMm,
          leftMm: e.leftMm,
          rightMm: e.rightMm,
          widthMm: width,
          gapAfterMm: gap
        });
        }
      }
    }
  }

  const measurements: StripMeasurement[] = samplesByStrip.map((samples, i) => {
    const widths = samples.map((s) => s.widthMm);
    const gaps = samples.map((s) => s.gapAfterMm).filter((g): g is number => g !== null);
    const widthMean = widths.length ? median(widths) : spec.widthMm;
    const gapMean = gaps.length ? median(gaps) : null;
    const leftMean = samples.length ? median(samples.map((s) => s.leftMm)) : 0;
    const rightMean = samples.length ? median(samples.map((s) => s.rightMm)) : 0;
    return {
      stripIndex: i,
      leftMm: leftMean,
      rightMm: rightMean,
      widthMeanMm: widthMean,
      widthStdMm: std(widths, widthMean),
      widthMinMm: widths.length ? Math.min(...widths) : widthMean,
      widthMaxMm: widths.length ? Math.max(...widths) : widthMean,
      gapAfterMeanMm: gapMean,
      gapAfterStdMm: gapMean === null ? null : std(gaps, gapMean),
      samples,
      outToleranceCount: samples.filter((s) => Math.abs(s.widthMm - spec.widthMm) > settings.widthToleranceMm).length
    };
  });

  const rawEvents: ToleranceEvent[] = [];
  for (const m of measurements) {
    type Flag = { sample: EdgePoint; kind: 'width' | 'gap'; value: number; nominal: number; limit: number };
    const flags: Flag[] = [];
    for (const s of m.samples) {
      if (Math.abs(s.widthMm - spec.widthMm) > settings.widthToleranceMm) {
        flags.push({ sample: s, kind: 'width', value: s.widthMm, nominal: spec.widthMm, limit: settings.widthToleranceMm });
      }
      if (
        s.gapAfterMm !== null &&
        m.stripIndex < spec.stripCount - 1 &&
        Math.abs(s.gapAfterMm - spec.gapMm) > settings.gapToleranceMm
      ) {
        flags.push({ sample: s, kind: 'gap', value: s.gapAfterMm, nominal: spec.gapMm, limit: settings.gapToleranceMm });
      }
    }

    let group: Flag[] = [];
    const flush = () => {
      if (!group.length) return;
      const peak = group.reduce((a, b) =>
        Math.abs(b.value - b.nominal) > Math.abs(a.value - a.nominal) ? b : a
      );
      const ys = group.map((f) => f.sample.yMm);
      const yFirst = Math.min(...ys) - stepMm / 2;
      const yLast = Math.max(...ys) + stepMm / 2;
      const isGap = peak.kind === 'gap';
      const x = isGap ? peak.sample.rightMm : Math.min(...group.map((f) => f.sample.leftMm));
      const right = isGap
        ? peak.sample.rightMm + peak.value
        : Math.max(...group.map((f) => f.sample.rightMm));
      rawEvents.push({
        id: `TOL-${m.stripIndex}-${Math.round(yFirst * 10)}`,
        kind: peak.kind,
        stripIndex: m.stripIndex,
        x,
        y: Math.max(0, yFirst),
        w: Math.max(0.5, right - x),
        h: Math.max(stepMm, yLast - yFirst),
        yMm: peak.sample.yMm,
        measuredMm: peak.value,
        nominalMm: peak.nominal,
        deviationMm: peak.value - peak.nominal,
        limitMm: peak.limit
      });
      group = [];
    };

    for (const f of flags) {
      const last = group[group.length - 1];
      if (!last || (f.kind === last.kind && Math.abs(f.sample.yMm - last.sample.yMm) <= stepMm * 1.6)) {
        group.push(f);
      } else {
        flush();
        group = [f];
      }
    }
    flush();
  }

  // 单采样点仅在明显超差时保留，避免边缘抖动产生报告噪声。
  const events = rawEvents.filter((e) => e.h >= stepMm * 1.4 || Math.abs(e.deviationMm) > e.limitMm + 0.08);
  return { measurements, rawEvents: events };
}

export function buildHistogram(values: number[], kind: 'width' | 'gap', bins = 14): WidthHistogramBin[] {
  if (!values.length) return [];
  let min = Math.min(...values);
  let max = Math.max(...values);
  if (Math.abs(max - min) < 1e-6) {
    min -= 0.1;
    max += 0.1;
  }
  const pad = (max - min) * 0.08;
  min -= pad;
  max += pad;
  const span = max - min;
  const out: WidthHistogramBin[] = Array.from({ length: bins }, (_, i) => ({
    label: '',
    min: min + (span * i) / bins,
    max: min + (span * (i + 1)) / bins,
    count: 0,
    kind
  }));
  for (const v of values) {
    const idx = clamp(Math.floor(((v - min) / span) * bins), 0, bins - 1);
    out[idx].count++;
  }
  for (const b of out) b.label = `${((b.min + b.max) / 2).toFixed(2)}`;
  return out;
}
