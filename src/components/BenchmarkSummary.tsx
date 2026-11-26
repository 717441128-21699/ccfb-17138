import { DEFECT_LABELS } from '../config/presets';
import type { BenchmarkResult, DefectType } from '../types';
import { DEFECT_TYPES } from '../lib/evaluation';
import { Badge, Card, Stat, formatPct } from './ui';

export function BenchmarkSummary({ result, compact = false }: { result: BenchmarkResult; compact?: boolean }) {
  const a = result.aggregate;
  return (
    <Card
      title="合成真值精度自检"
      extra={<Badge tone={result.passed ? 'good' : 'bad'}>{result.passed ? '全部达标' : '未达标'}</Badge>}
    >
      <div className="stat-grid">
        <Stat label="篾宽最大误差" value={a.widthMaxAbsMm.toFixed(3)} unit="mm" tone={a.widthMaxAbsMm <= 0.1 ? 'good' : 'bad'} hint={`MAE ${a.widthMaeMm.toFixed(3)} / P95 ${a.widthP95AbsMm.toFixed(3)}`} />
        <Stat label="缝宽最大误差" value={a.gapMaxAbsMm.toFixed(3)} unit="mm" tone={a.gapMaxAbsMm <= 0.1 ? 'good' : 'bad'} hint={`MAE ${a.gapMaeMm.toFixed(3)} / P95 ${a.gapP95AbsMm.toFixed(3)}`} />
        <Stat label="竹节误报率" value={formatPct(a.nodeFalseAlarmRate, 2)} tone={a.nodeFalseAlarmRate <= 0.01 ? 'good' : 'bad'} hint={`${a.nodeFalseAlarms}/${a.nodeCount} 个竹节`} />
        <Stat label="处理余量" value={a.throughputMPerMinAtLineBudget.toFixed(1)} unit="m/min" tone="good" hint={`${a.avgMsPerMegaPixel.toFixed(1)} ms/MP；6 m/min 所需约 1.5 MP/s`} />
      </div>

      <div className="metric-table-wrap">
        <table className="data-table">
          <thead>
            <tr>
              <th>瑕疵类型</th>
              <th>真值数</th>
              <th>漏检</th>
              <th>漏检率</th>
              {!compact && <th>误报</th>}
              <th>指标线</th>
            </tr>
          </thead>
          <tbody>
            {DEFECT_TYPES.map((t: DefectType) => {
              const rate = a.missRate[t];
              return (
                <tr key={t}>
                  <td>{DEFECT_LABELS[t]}</td>
                  <td>{a.totalTruth[t]}</td>
                  <td>{a.totalMissed[t]}</td>
                  <td><Badge tone={rate <= 0.03 ? 'good' : 'bad'}>{formatPct(rate, 2)}</Badge></td>
                  {!compact && <td>{a.totalFalsePositives[t]}</td>}
                  <td>≤ 3.00%</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {!compact && (
        <p className="form-hint">
          自检矩阵：4 个竹种 × 3 种篾片规格 × 2 个随机种子；所有扫描图均由程序按物理尺寸合成，并保留逐框真值。
        </p>
      )}
    </Card>
  );
}
