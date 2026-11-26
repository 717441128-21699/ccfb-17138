import { createContext, useContext, useSyncExternalStore } from 'react';
import type {
  BenchmarkResult,
  CameraSettings,
  QcReport,
  ScanGroundTruth,
  WorkerStatus
} from '../types';
import { DEFAULT_SETTINGS } from '../config/presets';

export interface MetaState {
  widthPx: number;
  heightPx: number;
  widthMm: number;
  lengthMm: number;
  truth: ScanGroundTruth;
}

export interface FocusRequest {
  xMm: number;
  yMm: number;
  scale?: number;
  nonce: number;
}

export interface QcSnapshot {
  settings: CameraSettings;
  status: WorkerStatus;
  meta: MetaState | null;
  report: QcReport | null;
  benchmark: BenchmarkResult | null;
  error: string | null;
  focus: FocusRequest | null;
  page: 'camera' | 'live' | 'measurement' | 'report';
  showAnnotations: boolean;
  showTruth: boolean;
  showNodes: boolean;
}

type ChunkListener = (chunk: { yPx: number; rows: number; widthPx: number; buffer: ArrayBuffer }) => void;

const initialStatus: WorkerStatus = {
  state: 'idle',
  encoderMm: 0,
  lengthMm: DEFAULT_SETTINGS.rollLengthMm,
  lines: 0,
  queueMs: 0,
  lastBatchMs: 0,
  avgBatchMs: 0,
  effectiveLineHz: 0,
  message: '准备就绪'
};

class QcStore {
  snapshot: QcSnapshot = {
    settings: DEFAULT_SETTINGS,
    status: initialStatus,
    meta: null,
    report: null,
    benchmark: null,
    error: null,
    focus: null,
    page: 'live',
    showAnnotations: true,
    showTruth: false,
    showNodes: true
  };

  private listeners = new Set<() => void>();
  private chunkListeners = new Set<ChunkListener>();
  private worker: Worker | null = null;

  constructor() {
    if (typeof Worker !== 'undefined') {
      this.worker = new Worker(new URL('../workers/qc.worker.ts', import.meta.url), { type: 'module' });
      this.worker.onmessage = (event: MessageEvent) => this.handleMessage(event.data);
      this.worker.onerror = (event) => this.patch({ error: event.message });
    }
  }

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  getSnapshot = (): QcSnapshot => this.snapshot;

  private patch(patch: Partial<QcSnapshot>): void {
    this.snapshot = { ...this.snapshot, ...patch };
    this.listeners.forEach((l) => l());
  }

  updateSettings(settings: CameraSettings): void {
    this.patch({ settings });
  }

  updateSetting<K extends keyof CameraSettings>(key: K, value: CameraSettings[K]): void {
    this.patch({ settings: { ...this.snapshot.settings, [key]: value } });
  }

  setPage(page: QcSnapshot['page']): void {
    this.patch({ page });
  }

  toggle(key: 'showAnnotations' | 'showTruth' | 'showNodes'): void {
    this.patch({ [key]: !this.snapshot[key] } as Partial<QcSnapshot>);
  }

  start(settings = this.snapshot.settings): void {
    this.patch({
      settings,
      report: null,
      meta: null,
      error: null,
      status: { ...initialStatus, state: 'generating', message: '提交扫描任务…' }
    });
    this.worker?.postMessage({ type: 'start', settings });
  }

  stop(): void {
    this.worker?.postMessage({ type: 'stop' });
    this.patch({ status: { ...this.snapshot.status, state: 'idle', message: '已停止' } });
  }

  runBenchmark(): void {
    this.patch({ error: null });
    this.worker?.postMessage({ type: 'benchmark' });
  }

  focusOn(xMm: number, yMm: number, page: QcSnapshot['page'] = 'live', scale?: number): void {
    this.patch({
      page,
      focus: { xMm, yMm, scale, nonce: Date.now() }
    });
  }

  onChunk(listener: ChunkListener): () => void {
    this.chunkListeners.add(listener);
    return () => this.chunkListeners.delete(listener);
  }

  private handleMessage(message: Record<string, unknown>): void {
    if (message.type === 'status' || message.type === 'progress') {
      this.patch({ status: message.status as WorkerStatus });
      return;
    }
    if (message.type === 'meta') {
      const { widthPx, heightPx, widthMm, lengthMm, truth } = message as unknown as MetaState & { type: string };
      this.patch({ meta: { widthPx, heightPx, widthMm, lengthMm, truth } });
      return;
    }
    if (message.type === 'chunk') {
      const chunk = message as unknown as { yPx: number; rows: number; widthPx: number; buffer: ArrayBuffer };
      this.chunkListeners.forEach((l) => l(chunk));
      return;
    }
    if (message.type === 'complete') {
      const report = (message as unknown as { report: QcReport }).report;
      this.patch({ report, status: { ...this.snapshot.status, state: 'done', message: '本卷检测完成，报告已生成' } });
      return;
    }
    if (message.type === 'benchmark') {
      this.patch({ benchmark: (message as unknown as { result: BenchmarkResult }).result });
      return;
    }
    if (message.type === 'error') {
      this.patch({ error: (message as { message: string }).message, status: { ...this.snapshot.status, state: 'error' } });
    }
  }
}

export const qcStore = new QcStore();

export function useQc(): QcSnapshot {
  return useSyncExternalStore(qcStore.subscribe, qcStore.getSnapshot, qcStore.getSnapshot);
}

export const QcContext = createContext(qcStore);
export function useQcClient(): QcStore {
  return useContext(QcContext);
}
