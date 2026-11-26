export type DefectType = 'insectHole' | 'mold' | 'crack' | 'greenResidue';

export type PageKey = 'camera' | 'live' | 'measurement' | 'report';

export interface RGB {
  r: number;
  g: number;
  b: number;
}

export interface SpeciesPreset {
  id: string;
  name: string;
  latin: string;
  base: RGB;
  grain: RGB;
  node: RGB;
  bed: RGB;
  /** 节间距，mm */
  nodeSpacing: [number, number];
  /** 基础颜色扰动 */
  variation: number;
  /** 青皮/绿色调强度 */
  greenness: number;
}

export interface StripSpecPreset {
  id: string;
  name: string;
  widthMm: number;
  gapMm: number;
  stripCount: number;
}

export interface CameraSettings {
  speciesId: string;
  specId: string;
  seed: number;
  /** 横向/纵向物理采样比例，px/mm */
  pxPerMm: number;
  rollLengthMm: number;
  /** m/min */
  speedMPerMin: number;
  speedVariation: number;
  lineRateHz: number;
  encoderPulseMm: number;
  encoderCorrection: boolean;
  widthToleranceMm: number;
  gapToleranceMm: number;
  defectDensity: number;
  blurPx: number;
  noiseLevel: number;
}

export interface BoxMm {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface NodeTruth {
  stripIndex: number;
  xMm: number;
  yMm: number;
  wMm: number;
  hMm: number;
}

export interface StripTruth {
  index: number;
  xLeftMm: number;
  xRightMm: number;
  widthMeanMm: number;
  gapAfterMm: number | null;
  baseWidthMm: number;
  baseGapAfterMm: number | null;
  nodeYsMm: number[];
}

export interface DefectTruth extends BoxMm {
  id: string;
  type: DefectType;
  stripIndex: number;
  seed: number;
}

export interface ScanGroundTruth {
  widthMm: number;
  lengthMm: number;
  pxPerMm: number;
  strips: StripTruth[];
  defects: DefectTruth[];
  nodes: NodeTruth[];
  speciesId: string;
  specId: string;
  seed: number;
}

export interface GeneratedScan {
  widthPx: number;
  heightPx: number;
  pxPerMm: number;
  rgba: Uint8ClampedArray;
  truth: ScanGroundTruth;
}

export interface LinePacket {
  seq: number;
  widthPx: number;
  rgba: Uint8ClampedArray;
  /** 编码器累计位置，mm */
  encoderMm: number;
  /** 无编码器时的理想序号位置，mm */
  nominalMm: number;
  capturedAt: number;
}

export interface EdgePoint {
  yMm: number;
  leftMm: number;
  rightMm: number;
  widthMm: number;
  gapAfterMm: number | null;
}

export interface StripMeasurement {
  stripIndex: number;
  leftMm: number;
  rightMm: number;
  widthMeanMm: number;
  widthStdMm: number;
  widthMinMm: number;
  widthMaxMm: number;
  gapAfterMeanMm: number | null;
  gapAfterStdMm: number | null;
  samples: EdgePoint[];
  outToleranceCount: number;
  truthWidthMm?: number;
  truthGapAfterMm?: number | null;
  widthErrorMm?: number;
  gapErrorMm?: number | null;
}

export interface WidthHistogramBin {
  label: string;
  min: number;
  max: number;
  count: number;
  kind: 'width' | 'gap';
}

export interface DefectDetection extends BoxMm {
  id: string;
  type: DefectType;
  confidence: number;
  areaMm2: number;
  stripIndex: number | null;
  circularity: number;
  aspect: number;
  meanLuma: number;
  greenScore: number;
  matchedTruthId?: string | null;
}

export interface ToleranceEvent extends BoxMm {
  id: string;
  kind: 'width' | 'gap';
  stripIndex: number;
  measuredMm: number;
  nominalMm: number;
  deviationMm: number;
  limitMm: number;
  yMm: number;
}

export interface ReportMetrics {
  widthMaeMm: number | null;
  widthMaxAbsMm: number | null;
  gapMaeMm: number | null;
  gapMaxAbsMm: number | null;
  defectCounts: Record<DefectType, number>;
  truthDefectCounts?: Record<DefectType, number>;
  missedCounts?: Record<DefectType, number>;
  falsePositiveCounts?: Record<DefectType, number>;
  missRates?: Record<DefectType, number>;
  nodeCount?: number;
  nodeFalseAlarmCount?: number;
  nodeFalseAlarmRate?: number;
}

export interface QcReport {
  id: string;
  finishedAt: string;
  settings: CameraSettings;
  widthMm: number;
  lengthMm: number;
  stripCount: number;
  measurements: StripMeasurement[];
  detections: DefectDetection[];
  nodes: BoxMm[];
  toleranceEvents: ToleranceEvent[];
  widthHistogram: WidthHistogramBin[];
  gapHistogram: WidthHistogramBin[];
  metrics: ReportMetrics;
  processingMs: number;
  lineRateEffectiveHz: number;
  maxQueueMs: number;
  pass: boolean;
}

export interface WorkerStatus {
  state: 'idle' | 'generating' | 'running' | 'analyzing' | 'done' | 'error' | 'benchmark';
  encoderMm: number;
  lengthMm: number;
  lines: number;
  queueMs: number;
  lastBatchMs: number;
  avgBatchMs: number;
  effectiveLineHz: number;
  message?: string;
}

export type WorkerOutMessage =
  | { type: 'status'; status: WorkerStatus }
  | { type: 'meta'; widthPx: number; heightPx: number; widthMm: number; lengthMm: number; truth: ScanGroundTruth }
  | { type: 'chunk'; yPx: number; rows: number; widthPx: number; buffer: ArrayBuffer }
  | { type: 'progress'; status: WorkerStatus }
  | { type: 'partialDetections'; detections: DefectDetection[]; nodes: BoxMm[] }
  | { type: 'complete'; report: QcReport; fullBuffer?: ArrayBuffer; widthPx: number; heightPx: number }
  | { type: 'benchmark'; result: BenchmarkResult }
  | { type: 'error'; message: string };

export interface BenchmarkCaseResult {
  label: string;
  speciesId: string;
  specId: string;
  seed: number;
  widthMaeMm: number;
  widthMaxAbsMm: number;
  gapMaeMm: number;
  gapMaxAbsMm: number;
  counts: Record<DefectType, number>;
  missed: Record<DefectType, number>;
  falsePositives: Record<DefectType, number>;
  truthCounts: Record<DefectType, number>;
  nodeCount: number;
  nodeFalseAlarms: number;
  processingMs: number;
  pixels: number;
}

export interface BenchmarkResult {
  cases: BenchmarkCaseResult[];
  aggregate: {
    widthMaeMm: number;
    widthP95AbsMm: number;
    widthMaxAbsMm: number;
    gapMaeMm: number;
    gapP95AbsMm: number;
    gapMaxAbsMm: number;
    totalTruth: Record<DefectType, number>;
    totalMissed: Record<DefectType, number>;
    missRate: Record<DefectType, number>;
    totalFalsePositives: Record<DefectType, number>;
    nodeCount: number;
    nodeFalseAlarms: number;
    nodeFalseAlarmRate: number;
    avgMsPerMegaPixel: number;
    throughputMPerMinAtLineBudget: number;
  };
  passed: boolean;
  createdAt: string;
}
