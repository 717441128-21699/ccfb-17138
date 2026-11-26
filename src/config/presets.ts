import type { CameraSettings, SpeciesPreset, StripSpecPreset } from '../types';

export const SPECIES: SpeciesPreset[] = [
  {
    id: 'moso',
    name: '毛竹',
    latin: 'Phyllostachys edulis',
    base: { r: 202, g: 184, b: 126 },
    grain: { r: 132, g: 105, b: 55 },
    node: { r: 91, g: 67, b: 34 },
    bed: { r: 42, g: 34, b: 25 },
    nodeSpacing: [55, 115],
    variation: 18,
    greenness: 0.04
  },
  {
    id: 'qingpi',
    name: '青皮竹',
    latin: 'Bambusa textilis',
    base: { r: 188, g: 184, b: 119 },
    grain: { r: 105, g: 112, b: 55 },
    node: { r: 74, g: 78, b: 38 },
    bed: { r: 35, g: 38, b: 27 },
    nodeSpacing: [45, 95],
    variation: 16,
    greenness: 0.16
  },
  {
    id: 'cizhu',
    name: '慈竹',
    latin: 'Bambusa emeiensis',
    base: { r: 216, g: 199, b: 145 },
    grain: { r: 151, g: 119, b: 67 },
    node: { r: 104, g: 75, b: 42 },
    bed: { r: 45, g: 35, b: 28 },
    nodeSpacing: [70, 140],
    variation: 15,
    greenness: 0.07
  },
  {
    id: 'nanzhu-spotted',
    name: '斑竹',
    latin: 'Phyllostachys bambusoides',
    base: { r: 198, g: 171, b: 111 },
    grain: { r: 126, g: 88, b: 48 },
    node: { r: 82, g: 55, b: 31 },
    bed: { r: 39, g: 31, b: 24 },
    nodeSpacing: [50, 105],
    variation: 22,
    greenness: 0.03
  }
];

export const STRIP_SPECS: StripSpecPreset[] = [
  { id: 'fine-5', name: '细篾 5.0×0.8 mm', widthMm: 5, gapMm: 0.8, stripCount: 18 },
  { id: 'standard-8', name: '标准篾 8.0×1.4 mm', widthMm: 8, gapMm: 1.4, stripCount: 14 },
  { id: 'wide-14', name: '宽篾 14.0×2.2 mm', widthMm: 14, gapMm: 2.2, stripCount: 10 }
];

export const DEFAULT_SETTINGS: CameraSettings = {
  speciesId: 'moso',
  specId: 'standard-8',
  seed: 20261127,
  pxPerMm: 10,
  rollLengthMm: 640,
  speedMPerMin: 6,
  speedVariation: 0.22,
  lineRateHz: 1200,
  encoderPulseMm: 0.02,
  encoderCorrection: true,
  widthToleranceMm: 0.32,
  gapToleranceMm: 0.28,
  defectDensity: 1,
  blurPx: 0.7,
  noiseLevel: 7
};

export const DEFECT_LABELS: Record<string, string> = {
  insectHole: '虫眼',
  mold: '霉点/霉斑',
  crack: '裂缝',
  greenResidue: '竹青残留'
};

export const DEFECT_COLORS: Record<string, string> = {
  insectHole: '#ef4444',
  mold: '#a855f7',
  crack: '#38bdf8',
  greenResidue: '#22c55e'
};

export function getSpecies(id: string): SpeciesPreset {
  return SPECIES.find((s) => s.id === id) ?? SPECIES[0];
}

export function getSpec(id: string): StripSpecPreset {
  return STRIP_SPECS.find((s) => s.id === id) ?? STRIP_SPECS[1];
}
