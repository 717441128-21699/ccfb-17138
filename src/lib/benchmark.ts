import { DEFAULT_SETTINGS, SPECIES, STRIP_SPECS } from '../config/presets';
import type { BenchmarkCaseResult, BenchmarkResult, CameraSettings, DefectType } from '../types';
import { createReport } from './pipeline';
import { generateScan, sampleScanLine } from './syntheticScan';
import { createLineSimulation, EncoderStitcher } from './stitcher';
import { DEFECT_TYPES, emptyDefectCounts } from './evaluation';

export interface BenchmarkOptions {
  lengthMm?: number;
  seeds?: number[];
  speciesIds?: string[];
  specIds?: string[];
  yieldToEventLoop?: boolean;
}

const nextFrame = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

export async function runBenchmark(options: BenchmarkOptions = {}): Promise<BenchmarkResult> {
  const lengthMm = options.lengthMm ?? 380;
  const seeds = options.seeds ?? [101, 202];
  const speciesIds = options.speciesIds ?? SPECIES.map((s) => s.id);
  const specIds = options.specIds ?? STRIP_SPECS.map((s) => s.id);
  const cases: BenchmarkCaseResult[] = [];
  const allWidthErrors: number[] = [];
  const allGapErrors: number[] = [];
  const supportedSpeeds: number[] = [];

  for (const speciesId of speciesIds) {
    for (const specId of specIds) {
      for (const seed of seeds) {
        const settings: CameraSettings = {
          ...DEFAULT_SETTINGS,
          speciesId,
          specId,
          seed,
          rollLengthMm: lengthMm,
          defectDensity: 0.85
        };
        const scan = generateScan(settings);
        const sim = createLineSimulation(settings);
        const stitcher = new EncoderStitcher(scan.widthPx, settings.rollLengthMm, settings.pxPerMm);

        let yMm = 0;
        let integrated = 0;
        let seq = 0;
        while (yMm < settings.rollLengthMm + 0.5 && seq < sim.totalLines + 400) {
          const t = seq * sim.dt;
          const speed = sim.speedAt(t, seq);
          integrated += speed * sim.dt;
          yMm = integrated;
          const line = sampleScanLine(scan, Math.min(yMm, settings.rollLengthMm));
          const encoderMm = sim.encoderFor(yMm);
          stitcher.push(
            {
              seq,
              widthPx: scan.widthPx,
              rgba: line,
              encoderMm,
              nominalMm: seq * sim.baseMmPerLine,
              capturedAt: t * 1000
            },
            true
          );
          seq++;
        }

        const t0 = performance.now();
        const report = createReport({
          settings,
          rgba: stitcher.data,
          widthPx: stitcher.widthPx,
          heightPx: stitcher.heightPx,
          processingMs: 0,
          effectiveLineHz: settings.lineRateHz,
          maxQueueMs: 0,
          truth: scan.truth
        });
        const processingMs = performance.now() - t0;
        report.processingMs = processingMs;

        for (const m of report.measurements) {
          if (typeof m.widthErrorMm === 'number') allWidthErrors.push(m.widthErrorMm);
          if (typeof m.gapErrorMm === 'number') allGapErrors.push(m.gapErrorMm);
        }

        const widthErrors = report.measurements
          .map((m) => m.widthErrorMm)
          .filter((v): v is number => typeof v === 'number');
        const gapErrors = report.measurements
          .map((m) => m.gapErrorMm)
          .filter((v): v is number => typeof v === 'number' && Number.isFinite(v));
        const widthAbs = widthErrors.map(Math.abs);
        const gapAbs = gapErrors.map(Math.abs);
        const widthMae = widthAbs.reduce((a, b) => a + b, 0) / Math.max(1, widthAbs.length);
        const gapMae = gapAbs.reduce((a, b) => a + b, 0) / Math.max(1, gapAbs.length);

        const truthCounts = report.metrics.truthDefectCounts ?? emptyDefectCounts();
        const missed = report.metrics.missedCounts ?? emptyDefectCounts();
        const falsePositives = report.metrics.falsePositiveCounts ?? emptyDefectCounts();
        const nodeCount = report.metrics.nodeCount ?? scan.truth.nodes.length;
        const nodeFalseAlarms = report.metrics.nodeFalseAlarmCount ?? 0;

        cases.push({
          label: `${speciesId}/${specId}/seed${seed}`,
          speciesId,
          specId,
          seed,
          widthMaeMm: widthMae,
          widthMaxAbsMm: Math.max(0, ...widthAbs),
          gapMaeMm: gapMae,
          gapMaxAbsMm: Math.max(0, ...gapAbs),
          counts: report.metrics.defectCounts,
          missed,
          falsePositives,
          truthCounts,
          nodeCount,
          nodeFalseAlarms,
          processingMs,
          pixels: scan.widthPx * stitcher.heightPx
        });

        const pxPerMmTravel = stitcher.widthPx * settings.pxPerMm;
        const mPerMin = (stitcher.widthPx * stitcher.heightPx) / Math.max(1, processingMs) * 60 / pxPerMmTravel;
        supportedSpeeds.push(mPerMin);

        if (options.yieldToEventLoop !== false) await nextFrame();
      }
    }
  }

  const sum = DEFECT_TYPES.reduce(
    (acc, t) => {
      acc.totalTruth[t] = 0;
      acc.totalMissed[t] = 0;
      return acc;
    },
    { totalTruth: emptyDefectCounts(), totalMissed: emptyDefectCounts() } as {
      totalTruth: Record<DefectType, number>;
      totalMissed: Record<DefectType, number>;
    }
  );
  const totalFalsePositives = emptyDefectCounts();
  let nodeCount = 0;
  let nodeFalseAlarms = 0;
  let totalProcessingMs = 0;
  let totalPixels = 0;

  for (const c of cases) {
    for (const t of DEFECT_TYPES) {
      sum.totalTruth[t] += c.truthCounts[t];
      sum.totalMissed[t] += c.missed[t];
      totalFalsePositives[t] += c.falsePositives[t];
    }
    nodeCount += c.nodeCount;
    nodeFalseAlarms += c.nodeFalseAlarms;
    totalProcessingMs += c.processingMs;
    totalPixels += c.pixels;
  }

  const missRate = emptyDefectCounts();
  for (const t of DEFECT_TYPES) missRate[t] = sum.totalMissed[t] / Math.max(1, sum.totalTruth[t]);

  const absWidth = allWidthErrors.map(Math.abs).sort((a, b) => a - b);
  const absGap = allGapErrors.map(Math.abs).sort((a, b) => a - b);
  const p95 = (arr: number[]) => arr[Math.min(arr.length - 1, Math.floor(arr.length * 0.95))] ?? 0;
  const widthMaeAll = absWidth.reduce((a, b) => a + b, 0) / Math.max(1, absWidth.length);
  const gapMaeAll = absGap.reduce((a, b) => a + b, 0) / Math.max(1, absGap.length);
  const widthMax = Math.max(0, ...absWidth);
  const gapMax = Math.max(0, ...absGap);
  const nodeRate = nodeFalseAlarms / Math.max(1, nodeCount);

  const result: BenchmarkResult = {
    cases,
    aggregate: {
      widthMaeMm: widthMaeAll,
      widthP95AbsMm: p95(absWidth),
      widthMaxAbsMm: widthMax,
      gapMaeMm: gapMaeAll,
      gapP95AbsMm: p95(absGap),
      gapMaxAbsMm: gapMax,
      totalTruth: sum.totalTruth,
      totalMissed: sum.totalMissed,
      missRate,
      totalFalsePositives,
      nodeCount,
      nodeFalseAlarms,
      nodeFalseAlarmRate: nodeRate,
      avgMsPerMegaPixel: totalProcessingMs / Math.max(1, totalPixels / 1_000_000),
      throughputMPerMinAtLineBudget: Math.min(...supportedSpeeds)
    },
    passed: false,
    createdAt: new Date().toISOString()
  };

  result.passed =
    widthMax <= 0.1 &&
    gapMax <= 0.1 &&
    DEFECT_TYPES.every((t) => result.aggregate.missRate[t] <= 0.03) &&
    nodeRate <= 0.01;
  return result;
}
