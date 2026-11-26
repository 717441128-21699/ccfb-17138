import { getSpec } from '../config/presets';
import type {
  CameraSettings,
  QcReport,
  ReportMetrics,
  ScanGroundTruth,
  StripMeasurement
} from '../types';
import { detectDefects } from './defects';
import { attachTruthMeasurements, emptyDefectCounts, matchDefects, countNodeFalseAlarms } from './evaluation';
import { analyzeMeasurements, buildHistogram } from './measurement';

export interface AnalysisResult {
  measurements: StripMeasurement[];
  detections: QcReport['detections'];
  nodes: QcReport['nodes'];
  toleranceEvents: QcReport['toleranceEvents'];
  widthHistogram: QcReport['widthHistogram'];
  gapHistogram: QcReport['gapHistogram'];
  metrics: ReportMetrics;
}

export function runQcAnalysis(
  rgba: Uint8ClampedArray,
  widthPx: number,
  heightPx: number,
  settings: CameraSettings,
  truth?: ScanGroundTruth
): AnalysisResult {
  const { measurements, rawEvents } = analyzeMeasurements(rgba, widthPx, heightPx, settings);
  const { detections, nodes } = detectDefects(rgba, widthPx, heightPx, settings, measurements);

  if (truth) attachTruthMeasurements(measurements, truth);

  const widthValues = measurements.flatMap((m) => m.samples.map((s) => s.widthMm));
  const gapValues = measurements.flatMap((m) => m.samples.map((s) => s.gapAfterMm).filter((v): v is number => v !== null));
  const widthHistogram = buildHistogram(widthValues, 'width', 15);
  const gapHistogram = buildHistogram(gapValues, 'gap', 13);

  const metrics: ReportMetrics = {
    widthMaeMm: null,
    widthMaxAbsMm: null,
    gapMaeMm: null,
    gapMaxAbsMm: null,
    defectCounts: detections.reduce((acc, d) => {
      acc[d.type]++;
      return acc;
    }, emptyDefectCounts())
  };

  if (truth) {
    const widthErrors = measurements
      .map((m) => m.widthErrorMm)
      .filter((e): e is number => typeof e === 'number' && Number.isFinite(e));
    const gapErrors = measurements
      .map((m) => m.gapErrorMm)
      .filter((e): e is number => typeof e === 'number' && Number.isFinite(e));
    metrics.widthMaeMm = widthErrors.reduce((a, b) => a + Math.abs(b), 0) / Math.max(1, widthErrors.length);
    metrics.widthMaxAbsMm = Math.max(0, ...widthErrors.map(Math.abs));
    metrics.gapMaeMm = gapErrors.reduce((a, b) => a + Math.abs(b), 0) / Math.max(1, gapErrors.length);
    metrics.gapMaxAbsMm = Math.max(0, ...gapErrors.map(Math.abs));

    const match = matchDefects(truth.defects, detections);
    metrics.truthDefectCounts = match.truthCounts;
    metrics.missedCounts = match.missed;
    metrics.falsePositiveCounts = match.falsePositives;
    metrics.missRates = {
      insectHole: match.missed.insectHole / Math.max(1, match.truthCounts.insectHole),
      mold: match.missed.mold / Math.max(1, match.truthCounts.mold),
      crack: match.missed.crack / Math.max(1, match.truthCounts.crack),
      greenResidue: match.missed.greenResidue / Math.max(1, match.truthCounts.greenResidue)
    };
    metrics.nodeCount = truth.nodes.length;
    metrics.nodeFalseAlarmCount = countNodeFalseAlarms(truth, detections);
    metrics.nodeFalseAlarmRate = metrics.nodeFalseAlarmCount / Math.max(1, truth.nodes.length);
  }

  return {
    measurements,
    detections,
    nodes,
    toleranceEvents: rawEvents,
    widthHistogram,
    gapHistogram,
    metrics
  };
}

export function createReport(args: {
  settings: CameraSettings;
  rgba: Uint8ClampedArray;
  widthPx: number;
  heightPx: number;
  processingMs: number;
  effectiveLineHz: number;
  maxQueueMs: number;
  truth?: ScanGroundTruth;
  id?: string;
}): QcReport {
  const analysis = runQcAnalysis(args.rgba, args.widthPx, args.heightPx, args.settings, args.truth);
  const critical = analysis.detections.some((d) => d.type === 'insectHole' || d.type === 'crack');
  const spec = getSpec(args.settings.specId);
  return {
    id: args.id ?? `ROLL-${args.settings.seed}-${new Date().toISOString().slice(11, 19).replaceAll(':', '')}`,
    finishedAt: new Date().toISOString(),
    settings: args.settings,
    widthMm: args.widthPx / args.settings.pxPerMm,
    lengthMm: args.settings.rollLengthMm,
    stripCount: spec.stripCount,
    ...analysis,
    processingMs: args.processingMs,
    lineRateEffectiveHz: args.effectiveLineHz,
    maxQueueMs: args.maxQueueMs,
    pass: analysis.toleranceEvents.length === 0 && !critical
  };
}
