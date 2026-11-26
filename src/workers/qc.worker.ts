import { runBenchmark } from '../lib/benchmark';
import { createReport } from '../lib/pipeline';
import { generateScan, sampleScanLine } from '../lib/syntheticScan';
import { createLineSimulation, EncoderStitcher } from '../lib/stitcher';
import type { CameraSettings, WorkerOutMessage } from '../types';

const ctx = self as unknown as DedicatedWorkerGlobalScope;
let runToken = 0;
let benchmarkToken = 0;

function post(message: WorkerOutMessage, transfer: Transferable[] = []): void {
  ctx.postMessage(message, transfer);
}

const delay = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

async function runRoll(settings: CameraSettings): Promise<void> {
  const token = ++runToken;
  benchmarkToken++;
  post({
    type: 'status',
    status: {
      state: 'generating',
      encoderMm: 0,
      lengthMm: settings.rollLengthMm,
      lines: 0,
      queueMs: 0,
      lastBatchMs: 0,
      avgBatchMs: 0,
      effectiveLineHz: 0,
      message: '正在按竹种、篾片规格和真值合成扫描卷…'
    }
  });
  await delay(40);

  const scan = generateScan(settings);
  if (token !== runToken) return;

  post({
    type: 'meta',
    widthPx: scan.widthPx,
    heightPx: scan.heightPx,
    widthMm: scan.truth.widthMm,
    lengthMm: scan.truth.lengthMm,
    truth: scan.truth
  });

  const stitcher = new EncoderStitcher(scan.widthPx, settings.rollLengthMm, settings.pxPerMm);
  const sim = createLineSimulation(settings);
  const batchLines = Math.max(48, Math.round(settings.lineRateHz / 10));
  const batchBudgetMs = 100;

  let integratedMm = 0;
  let seq = 0;
  let maxQueueMs = 0;
  let totalBatchMs = 0;
  let batches = 0;
  let backlogMs = 0;
  const wallStart = performance.now();

  post({
    type: 'status',
    status: {
      state: 'running',
      encoderMm: 0,
      lengthMm: settings.rollLengthMm,
      lines: 0,
      queueMs: 0,
      lastBatchMs: 0,
      avgBatchMs: 0,
      effectiveLineHz: 0,
      message: settings.encoderCorrection ? '编码器校正拼接中' : '固定行号拼接（未校正）'
    }
  });

  while (integratedMm < settings.rollLengthMm + 0.5 && seq < sim.totalLines + 500) {
    if (token !== runToken) return;
    const batchStart = performance.now();
    const batchSeqStart = seq;

    for (let j = 0; j < batchLines; j++) {
      const t = seq * sim.dt;
      const speed = sim.speedAt(t, seq);
      integratedMm += speed * sim.dt;
      const yMm = Math.min(integratedMm, settings.rollLengthMm);
      const line = sampleScanLine(scan, yMm);
      stitcher.push(
        {
          seq,
          widthPx: scan.widthPx,
          rgba: line,
          encoderMm: sim.encoderFor(integratedMm),
          nominalMm: seq * sim.baseMmPerLine,
          capturedAt: t * 1000
        },
        settings.encoderCorrection
      );
      seq++;
      if (integratedMm >= settings.rollLengthMm + 0.5) break;
    }

    const batchMs = performance.now() - batchStart;
    totalBatchMs += batchMs;
    batches++;
    // 100 ms 行数据的处理预算。超过时累计积压，小于时按实时节拍等待。
    backlogMs = Math.max(0, backlogMs + batchMs - batchBudgetMs);
    maxQueueMs = Math.max(maxQueueMs, backlogMs);

    for (const chunk of stitcher.drain(512)) {
      post({ type: 'chunk', ...chunk }, [chunk.buffer]);
    }

    const elapsedS = Math.max(0.001, (performance.now() - wallStart) / 1000);
    post({
      type: 'progress',
      status: {
        state: 'running',
        encoderMm: Math.min(integratedMm, settings.rollLengthMm),
        lengthMm: settings.rollLengthMm,
        lines: seq,
        queueMs: Math.round(backlogMs * 10) / 10,
        lastBatchMs: Math.round(batchMs * 100) / 100,
        avgBatchMs: Math.round((totalBatchMs / batches) * 100) / 100,
        effectiveLineHz: Math.round((seq - batchSeqStart) / Math.max(0.001, batchBudgetMs / 1000)),
        message: `走带 ${settings.speedMPerMin.toFixed(1)} m/min，编码器位置 ${integratedMm.toFixed(1)} mm`
      }
    });

    const waitMs = Math.max(0, batchBudgetMs - batchMs);
    if (waitMs > 0) await delay(waitMs);
    else await delay(0);
  }

  for (const chunk of stitcher.drain(1024, true)) {
    post({ type: 'chunk', ...chunk }, [chunk.buffer]);
  }

  post({
    type: 'status',
    status: {
      state: 'analyzing',
      encoderMm: settings.rollLengthMm,
      lengthMm: settings.rollLengthMm,
      lines: seq,
      queueMs: 0,
      lastBatchMs: totalBatchMs / Math.max(1, batches),
      avgBatchMs: totalBatchMs / Math.max(1, batches),
      effectiveLineHz: Math.round(seq / Math.max(0.001, (performance.now() - wallStart) / 1000)),
      message: '正在测量篾片、识别四类瑕疵并匹配真值…'
    }
  });
  await delay(30);

  const analysisStart = performance.now();
  const report = createReport({
    settings,
    rgba: stitcher.data,
    widthPx: stitcher.widthPx,
    heightPx: stitcher.heightPx,
    processingMs: 0,
    effectiveLineHz: Math.round(seq / Math.max(0.001, (performance.now() - wallStart) / 1000)),
    maxQueueMs: Math.round(maxQueueMs * 10) / 10,
    truth: scan.truth
  });
  report.processingMs = Math.round((performance.now() - analysisStart) * 10) / 10;

  if (token !== runToken) return;
  post({ type: 'complete', report, widthPx: stitcher.widthPx, heightPx: stitcher.heightPx });
  post({
    type: 'status',
    status: {
      state: 'done',
      encoderMm: settings.rollLengthMm,
      lengthMm: settings.rollLengthMm,
      lines: seq,
      queueMs: 0,
      lastBatchMs: report.processingMs,
      avgBatchMs: totalBatchMs / Math.max(1, batches),
      effectiveLineHz: report.lineRateEffectiveHz,
      message: '本卷检测完成，报告已生成'
    }
  });
}

async function runPrecisionBenchmark(): Promise<void> {
  const token = ++benchmarkToken;
  runToken++;
  post({
    type: 'status',
    status: {
      state: 'benchmark',
      encoderMm: 0,
      lengthMm: 0,
      lines: 0,
      queueMs: 0,
      lastBatchMs: 0,
      avgBatchMs: 0,
      effectiveLineHz: 0,
      message: '正在运行多竹种、多规格合成真值自检…'
    }
  });
  const result = await runBenchmark({ lengthMm: 420, seeds: [101, 202] });
  if (token !== benchmarkToken) return;
  post({ type: 'benchmark', result });
  post({
    type: 'status',
    status: {
      state: 'idle',
      encoderMm: 0,
      lengthMm: 0,
      lines: 0,
      queueMs: 0,
      lastBatchMs: 0,
      avgBatchMs: 0,
      effectiveLineHz: 0,
      message: result.passed ? '精度自检通过' : '精度自检存在未达标项'
    }
  });
}

ctx.onmessage = (event: MessageEvent) => {
  const msg = event.data as { type?: string; settings?: CameraSettings };
  if (msg.type === 'start' && msg.settings) {
    void runRoll(msg.settings).catch((error: unknown) => {
      post({ type: 'error', message: error instanceof Error ? error.message : String(error) });
    });
  } else if (msg.type === 'stop') {
    runToken++;
    post({
      type: 'status',
      status: {
        state: 'idle',
        encoderMm: 0,
        lengthMm: msg.settings?.rollLengthMm ?? 0,
        lines: 0,
        queueMs: 0,
        lastBatchMs: 0,
        avgBatchMs: 0,
        effectiveLineHz: 0,
        message: '已停止'
      }
    });
  } else if (msg.type === 'benchmark') {
    void runPrecisionBenchmark().catch((error: unknown) => {
      post({ type: 'error', message: error instanceof Error ? error.message : String(error) });
    });
  }
};
