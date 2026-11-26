import { useMemo, useState } from 'react';
import { DEFECT_COLORS, DEFECT_LABELS } from '../config/presets';
import { BenchmarkSummary } from '../components/BenchmarkSummary';
import { Badge, Card, Stat, formatMm, formatPct } from '../components/ui';
import { qcStore, useQc } from '../state/store';
import type { DefectType } from '../types';

type Filter = 'all' | DefectType | 'tolerance';

export function ReportPage() {
  const snap = useQc();
  const report = snap.report;
  const [filter, setFilter] = useState<Filter>('all');

  const rows = useMemo(() => {
    if (!report) return [];
    if (filter === 'tolerance') return [];
    if (filter === 'all') return report.detections;
    return report.detections.filter((d) => d.type === filter);
  }, [report, filter]);

  if (!report) {
    return (
      <Card title="质检报告">
        <div className="empty-state">
          <p>一卷扫描完成后，这里会生成宽度分布、瑕疵分类、超差位置和精度统计。</p>
          <button type="button" className="btn primary" onClick={() => qcStore.start()}>合成并扫描示例卷</button>
        </div>
      </Card>
    );
  }

  const exportJson = () => {
    const blob = new Blob([JSON.stringify(report, null, 2)], { type: 'application/json;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${report.id}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const m = report.metrics;
  const filters: Array<{ key: Filter; label: string; count?: number }> = [
    { key: 'all', label: '全部瑕疵', count: report.detections.length },
    { key: 'insectHole', label: DEFECT_LABELS.insectHole, count: m.defectCounts.insectHole },
    { key: 'mold', label: DEFECT_LABELS.mold, count: m.defectCounts.mold },
    { key: 'crack', label: DEFECT_LABELS.crack, count: m.defectCounts.crack },
    { key: 'greenResidue', label: DEFECT_LABELS.greenResidue, count: m.defectCounts.greenResidue },
    { key: 'tolerance', label: '宽度/缝宽超差', count: report.toleranceEvents.length }
  ];

  return (
    <div className="report-layout">
      <Card
        title={`质检报告 ${report.id}`}
        extra={
          <div className="button-row compact">
            <button type="button" className="btn small" onClick={() => window.print()}>打印 / PDF</button>
            <button type="button" className="btn small primary" onClick={exportJson}>导出 JSON</button>
            <button type="button" className="btn small ghost" onClick={() => qcStore.setPage('live')}>长图视图</button>
          </div>
        }
      >
        <div className="report-meta">
          <Badge tone={report.pass ? 'good' : 'bad'}>{report.pass ? '关键项通过' : '需复检 / 降级'}</Badge>
          <span>完成时间：{new Date(report.finishedAt).toLocaleString('zh-CN')}</span>
          <span>竹种：{snap.settings.speciesId}</span>
          <span>规格：{snap.settings.specId}</span>
          <span>卷长：{report.lengthMm} mm</span>
          <span>处理耗时：{report.processingMs} ms</span>
        </div>
        <div className="stat-grid">
          <Stat label="篾片数" value={report.stripCount} unit="根" tone="accent" />
          <Stat label="瑕疵总数" value={report.detections.length} unit="处" tone={report.detections.length ? 'warn' : 'good'} />
          <Stat label="超差位置" value={report.toleranceEvents.length} unit="处" tone={report.toleranceEvents.length ? 'bad' : 'good'} />
          <Stat label="竹节屏蔽" value={report.nodes.length} unit="个" />
          <Stat label="宽度最大误差" value={m.widthMaxAbsMm?.toFixed(3) ?? '—'} unit="mm" tone={(m.widthMaxAbsMm ?? 0) <= 0.1 ? 'good' : 'bad'} />
          <Stat label="缝宽最大误差" value={m.gapMaxAbsMm?.toFixed(3) ?? '—'} unit="mm" tone={(m.gapMaxAbsMm ?? 0) <= 0.1 ? 'good' : 'bad'} />
        </div>
      </Card>

      <div className="report-columns">
        <div className="stack">
          <Card title="瑕疵分类统计">
            <div className="defect-category-grid">
              {(Object.keys(DEFECT_LABELS) as DefectType[]).map((t) => (
                <button key={t} type="button" className={`defect-category ${filter === t ? 'active' : ''}`} onClick={() => setFilter(t)}>
                  <span className="dot" style={{ background: DEFECT_COLORS[t] }} />
                  <span>{DEFECT_LABELS[t]}</span>
                  <b>{m.defectCounts[t]}</b>
                  {m.missRates && <small>真值漏检 {formatPct(m.missRates[t], 1)}</small>}
                </button>
              ))}
            </div>
            {m.nodeFalseAlarmRate !== undefined && (
              <p className="form-hint">
                合成真值核对：竹节误报 {m.nodeFalseAlarmCount}/{m.nodeCount}，误报率 {formatPct(m.nodeFalseAlarmRate, 2)}；
                四类漏检率分别为 {Object.entries(m.missRates ?? {}).map(([k, v]) => `${DEFECT_LABELS[k]} ${formatPct(v, 1)}`).join('、')}。
              </p>
            )}
          </Card>

          {snap.benchmark && <BenchmarkSummary result={snap.benchmark} compact />}

          <Card title="宽度分布">
            <div className="mini-distribution">
              {report.widthHistogram.map((b, i) => (
                <div key={i} title={`${b.label}mm:${b.count}`} style={{ height: `${Math.max(4, (b.count / Math.max(1, ...report.widthHistogram.map((x) => x.count))) * 90)}px` }} />
              ))}
            </div>
          </Card>
        </div>

        <Card
          className="report-table-card"
          title="位置明细（点击行在长图中标出）"
          extra={
            <div className="filter-chips">
              {filters.map((f) => (
                <button key={f.key} type="button" className={filter === f.key ? 'chip active' : 'chip'} onClick={() => setFilter(f.key)}>
                  {f.label}{f.count !== undefined ? ` ${f.count}` : ''}
                </button>
              ))}
            </div>
          }
        >
          {filter === 'tolerance' ? (
            <div className="table-scroll tall">
              <table className="data-table">
                <thead><tr><th>ID</th><th>类型</th><th>篾片</th><th>位置 X/Y mm</th><th>实测</th><th>偏差</th><th></th></tr></thead>
                <tbody>
                  {report.toleranceEvents.map((e) => (
                    <tr key={e.id} className="clickable" onClick={() => qcStore.focusOn(e.x + e.w / 2, e.yMm, 'live', 4.2)}>
                      <td>{e.id}</td>
                      <td><Badge tone="warn">{e.kind === 'width' ? '宽度超差' : '缝宽超差'}</Badge></td>
                      <td>{e.stripIndex + 1}</td>
                      <td>{e.x.toFixed(1)}, {e.yMm.toFixed(1)}</td>
                      <td>{formatMm(e.measuredMm)}</td>
                      <td className="bad-text">{e.deviationMm >= 0 ? '+' : ''}{e.deviationMm.toFixed(3)} mm</td>
                      <td><button type="button" className="btn tiny">定位</button></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <div className="table-scroll tall">
              <table className="data-table">
                <thead><tr><th>ID</th><th>类型</th><th>篾片</th><th>X mm</th><th>Y mm</th><th>宽×高 mm</th><th>置信度</th><th></th></tr></thead>
                <tbody>
                  {rows.map((d) => (
                    <tr key={d.id} className="clickable" onClick={() => qcStore.focusOn(d.x + d.w / 2, d.y + d.h / 2, 'live', 4.5)}>
                      <td>{d.id}</td>
                      <td><span className="type-pill" style={{ color: DEFECT_COLORS[d.type], borderColor: DEFECT_COLORS[d.type] }}>{DEFECT_LABELS[d.type]}</span></td>
                      <td>{d.stripIndex === null ? '—' : d.stripIndex + 1}</td>
                      <td>{d.x.toFixed(1)}</td>
                      <td>{d.y.toFixed(1)}</td>
                      <td>{d.w.toFixed(1)}×{d.h.toFixed(1)}</td>
                      <td>{(d.confidence * 100).toFixed(0)}%</td>
                      <td><button type="button" className="btn tiny">定位</button></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>
      </div>
    </div>
  );
}
