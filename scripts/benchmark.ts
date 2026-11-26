import { writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { runBenchmark } from '../src/lib/benchmark';
import { DEFECT_LABELS } from '../src/config/presets';
import { DEFECT_TYPES } from '../src/lib/evaluation';

const quick = process.argv.includes('--quick');
const result = await runBenchmark(
  quick
    ? { lengthMm: 300, seeds: [101], speciesIds: ['moso'], specIds: ['standard-8'] }
    : { lengthMm: 420, seeds: [101, 202] }
);

console.log('\n=== 逐卷精度 ===');
for (const c of result.cases) {
  console.log(
    `${c.label.padEnd(34)} 宽MAE ${c.widthMaeMm.toFixed(4)} max ${c.widthMaxAbsMm.toFixed(4)} | 缝MAE ${c.gapMaeMm.toFixed(4)} max ${c.gapMaxAbsMm.toFixed(4)} | 节误报 ${c.nodeFalseAlarms}/${c.nodeCount} | ${c.processingMs.toFixed(0)}ms`
  );
  for (const t of DEFECT_TYPES) {
    const rate = c.missed[t] / Math.max(1, c.truthCounts[t]);
    process.stdout.write(`  ${DEFECT_LABELS[t]}: ${c.truthCounts[t]} 真值, 漏 ${c.missed[t]}, FP ${c.falsePositives[t]}, 漏检率 ${(rate * 100).toFixed(1)}%\n`);
  }
}

const a = result.aggregate;
console.log('\n=== 汇总 ===');
console.log(`宽度 MAE=${a.widthMaeMm.toFixed(4)}mm P95=${a.widthP95AbsMm.toFixed(4)} max=${a.widthMaxAbsMm.toFixed(4)}mm`);
console.log(`缝宽 MAE=${a.gapMaeMm.toFixed(4)}mm P95=${a.gapP95AbsMm.toFixed(4)} max=${a.gapMaxAbsMm.toFixed(4)}mm`);
for (const t of DEFECT_TYPES) {
  console.log(`${DEFECT_LABELS[t]} 漏检率 ${(a.missRate[t] * 100).toFixed(2)}% (${a.totalMissed[t]}/${a.totalTruth[t]}), FP ${a.totalFalsePositives[t]}`);
}
console.log(`竹节误报率 ${(a.nodeFalseAlarmRate * 100).toFixed(2)}% (${a.nodeFalseAlarms}/${a.nodeCount})`);
console.log(`处理速度 ${a.avgMsPerMegaPixel.toFixed(1)} ms/MP，最保守走带速度余量 ${a.throughputMPerMinAtLineBudget.toFixed(1)} m/min`);
console.log(`结论: ${result.passed ? 'PASS ✅' : 'FAIL ❌'}`);

const outPath = resolve(process.cwd(), 'benchmark-result.json');
writeFileSync(outPath, JSON.stringify(result, null, 2), 'utf8');
console.log(`已写入 ${outPath}`);
if (!result.passed) process.exitCode = 1;
