import type {
  BenchmarkCaseResult,
  DefectDetection,
  DefectTruth,
  DefectType,
  ScanGroundTruth,
  StripMeasurement
} from '../types';
import { boxIntersectionArea, boxIoU } from './vision';

export const DEFECT_TYPES: DefectType[] = ['insectHole', 'mold', 'crack', 'greenResidue'];

export function emptyDefectCounts(): Record<DefectType, number> {
  return { insectHole: 0, mold: 0, crack: 0, greenResidue: 0 };
}

interface MatchPair {
  truth: DefectTruth;
  detection: DefectDetection;
  score: number;
}

export interface MatchResult {
  matchedTruthIds: Set<string>;
  matchedDetectionIds: Set<string>;
  missed: Record<DefectType, number>;
  falsePositives: Record<DefectType, number>;
  truthCounts: Record<DefectType, number>;
  detectedCounts: Record<DefectType, number>;
}

export function matchDefects(truth: DefectTruth[], detections: DefectDetection[]): MatchResult {
  const pairs: MatchPair[] = [];
  for (const t of truth) {
    const tArea = Math.max(1e-6, t.w * t.h);
    const tc = { x: t.x, y: t.y, w: t.w, h: t.h };
    for (const d of detections) {
      if (d.type !== t.type) continue;
      const inter = boxIntersectionArea(tc, d);
      const coverage = inter / tArea;
      const iou = boxIoU(tc, d);
      const centerX = t.x + t.w / 2;
      const centerY = t.y + t.h / 2;
      const centerInside =
        centerX > d.x - Math.max(0.6, d.w * 0.25) &&
        centerX < d.x + d.w + Math.max(0.6, d.w * 0.25) &&
        centerY > d.y - Math.max(1.2, d.h * 0.25) &&
        centerY < d.y + d.h + Math.max(1.2, d.h * 0.25);
      const score = Math.max(coverage, iou, centerInside ? 0.55 : 0);
      if (coverage >= 0.28 || iou >= 0.12 || (centerInside && score >= 0.5)) {
        pairs.push({ truth: t, detection: d, score });
      }
    }
  }

  pairs.sort((a, b) => b.score - a.score);
  const matchedTruthIds = new Set<string>();
  const matchedDetectionIds = new Set<string>();
  for (const p of pairs) {
    if (matchedTruthIds.has(p.truth.id) || matchedDetectionIds.has(p.detection.id)) continue;
    if (p.score < 0.45 && matchedTruthIds.has(p.truth.id)) continue;
    matchedTruthIds.add(p.truth.id);
    matchedDetectionIds.add(p.detection.id);
    p.detection.matchedTruthId = p.truth.id;
  }

  const missed = emptyDefectCounts();
  const falsePositives = emptyDefectCounts();
  const truthCounts = emptyDefectCounts();
  const detectedCounts = emptyDefectCounts();
  for (const t of truth) {
    truthCounts[t.type]++;
    if (!matchedTruthIds.has(t.id)) missed[t.type]++;
  }
  for (const d of detections) {
    detectedCounts[d.type]++;
    if (!matchedDetectionIds.has(d.id)) falsePositives[d.type]++;
  }
  return { matchedTruthIds, matchedDetectionIds, missed, falsePositives, truthCounts, detectedCounts };
}

export function countNodeFalseAlarms(truth: ScanGroundTruth, detections: DefectDetection[]): number {
  let falseAlarms = 0;
  for (const nt of truth.nodes) {
    const n = { x: nt.xMm, y: nt.yMm, w: nt.wMm, h: nt.hMm };
    const hit = detections.some((d) => {
      const inter = boxIntersectionArea(n, d);
      const nodeArea = Math.max(1e-6, n.w * n.h);
      const centerX = n.x + n.w / 2;
      const centerY = n.y + n.h / 2;
      const centerInDetection =
        centerX >= d.x && centerX <= d.x + d.w && centerY >= d.y && centerY <= d.y + d.h;
      return inter / nodeArea > 0.18 || centerInDetection;
    });
    if (hit) falseAlarms++;
  }
  return falseAlarms;
}

export function attachTruthMeasurements(
  measurements: StripMeasurement[],
  truth: ScanGroundTruth
): void {
  for (const m of measurements) {
    const t = truth.strips[m.stripIndex];
    if (!t) continue;
    m.truthWidthMm = t.widthMeanMm;
    m.truthGapAfterMm = t.gapAfterMm;
    m.widthErrorMm = m.widthMeanMm - t.widthMeanMm;
    m.gapErrorMm = t.gapAfterMm === null || m.gapAfterMeanMm === null ? null : m.gapAfterMeanMm - t.gapAfterMm;
  }
}

export function summarizeMeasurementErrors(cases: BenchmarkCaseResult[]): {
  widthMaeMm: number;
  widthMaxAbsMm: number;
  gapMaeMm: number;
  gapMaxAbsMm: number;
} {
  const w: number[] = [];
  const g: number[] = [];
  for (const c of cases) {
    w.push(c.widthMaeMm);
    g.push(c.gapMaeMm);
  }
  return {
    widthMaeMm: w.reduce((a, b) => a + b, 0) / Math.max(1, w.length),
    widthMaxAbsMm: Math.max(...cases.map((c) => c.widthMaxAbsMm)),
    gapMaeMm: g.reduce((a, b) => a + b, 0) / Math.max(1, g.length),
    gapMaxAbsMm: Math.max(...cases.map((c) => c.gapMaxAbsMm))
  };
}
