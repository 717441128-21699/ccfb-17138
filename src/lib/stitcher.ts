import type { LinePacket } from '../types';
import { clamp } from './rng';

export interface StitchChunk {
  yPx: number;
  rows: number;
  widthPx: number;
  buffer: ArrayBuffer;
}

/**
 * 按编码器累计位置把时间采样的单行相机数据重采样到等物理间距长图。
 * 编码器关闭时退回固定行号拼接，用于对比走带速度波动造成的拉伸/压缩。
 */
export class EncoderStitcher {
  readonly widthPx: number;
  readonly heightPx: number;
  readonly pxPerMm: number;
  readonly data: Uint8ClampedArray;
  nextChunkRow = 0;
  lastTargetRow = -1;
  safeRow = -1;
  lines = 0;

  constructor(widthPx: number, lengthMm: number, pxPerMm: number) {
    this.widthPx = widthPx;
    this.heightPx = Math.ceil(lengthMm * pxPerMm) + 2;
    this.pxPerMm = pxPerMm;
    this.data = new Uint8ClampedArray(this.widthPx * this.heightPx * 4);
  }

  push(packet: LinePacket, encoderCorrection: boolean): number {
    const physicalMm = encoderCorrection ? packet.encoderMm : packet.nominalMm;
    const target = clamp(Math.round(physicalMm * this.pxPerMm), 0, this.heightPx - 1);
    const rowBytes = this.widthPx * 4;
    this.data.set(packet.rgba.subarray(0, rowBytes), target * rowBytes);
    this.lines++;
    this.lastTargetRow = target;
    this.safeRow = Math.max(this.safeRow, target - 2);
    return target;
  }

  /** 复制已经不会再被相邻编码器行改写的连续行，Transferable 可零拷贝移交。 */
  drain(maxRows = 256, flush = false): StitchChunk[] {
    const chunks: StitchChunk[] = [];
    const endRow = flush
      ? Math.min(this.lastTargetRow + 1, this.heightPx)
      : Math.min(this.safeRow + 1, this.heightPx);

    while (this.nextChunkRow < endRow) {
      const rows = Math.min(maxRows, endRow - this.nextChunkRow);
      const start = this.nextChunkRow * this.widthPx * 4;
      const bytes = rows * this.widthPx * 4;
      const slice = this.data.slice(start, start + bytes);
      chunks.push({
        yPx: this.nextChunkRow,
        rows,
        widthPx: this.widthPx,
        buffer: slice.buffer as ArrayBuffer
      });
      this.nextChunkRow += rows;
    }
    return chunks;
  }

  remainingRows(): number {
    return Math.max(0, this.lastTargetRow + 1 - this.nextChunkRow);
  }
}

/** 速度单位 m/min 转 mm/s。 */
export function speedToMmPerSecond(speedMPerMin: number): number {
  return (speedMPerMin * 1000) / 60;
}

/**
 * 生成一帧帧虚拟相机行。dt 固定为行周期；速度由基础速度、慢正弦和伪随机游走组成。
 * encoderMm 按 encoderPulseMm 量化，模拟编码器读数。
 */
export function createLineSimulation(settings: {
  speedMPerMin: number;
  speedVariation: number;
  lineRateHz: number;
  encoderPulseMm: number;
  rollLengthMm: number;
}): {
  totalLines: number;
  dt: number;
  baseMmPerLine: number;
  speedAt: (timeS: number, seq: number) => number;
  encoderFor: (yMm: number) => number;
  durationS: number;
} {
  const baseMmS = speedToMmPerSecond(settings.speedMPerMin);
  const dt = 1 / settings.lineRateHz;
  const durationS = settings.rollLengthMm / baseMmS;
  const totalLines = Math.ceil(durationS * settings.lineRateHz) + 4;
  const baseMmPerLine = baseMmS * dt;

  const speedAt = (t: number, seq: number): number => {
    const slow = Math.sin(t * 0.73) * 0.55 + Math.sin(t * 1.91 + 1.7) * 0.25;
    const walk = Math.sin(seq * 0.017) * 0.2;
    const factor = 1 + settings.speedVariation * (slow + walk);
    return Math.max(baseMmS * 0.45, baseMmS * factor);
  };

  const encoderFor = (yMm: number): number => {
    const pulse = settings.encoderPulseMm;
    return Math.round(yMm / pulse) * pulse;
  };

  return { totalLines, dt, baseMmPerLine, speedAt, encoderFor, durationS };
}
