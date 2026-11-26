import { useMemo, useState } from 'react';
import { Card, Stat, Badge, formatMm } from '../components/ui';
import { qcStore, useQc } from '../state/store';
import type { StripMeasurement, WidthHistogramBin } from '../types';

function Histogram({ bins, color }: { bins: WidthHistogramBin[]; color: string }) {
  const max = Math.max(1, ...bins.map((b) => b.count));
  return (
    <div className="histogram">
      {bins.map((b, i) => (
        <div className="hist-col" key={i} title={`${b.label} mm：${b.count}`}>
          <div className="hist-bar-wrap">
            <div className="hist-bar" style={{ height: `${(b.count / max) * 100}%`, background: color }} />
          </div>
          <span>{b.label}</span>
        </div>
      ))}
    </div>
  );
}

function ProfileChart({ strip, kind, nominal, tolerance, lengthMm }: {
  strip: StripMeasurement;
  kind: 'width' | 'gap';
  nominal: number;
  tolerance: number;
  lengthMm: number;
}) {
  const W = 760;
  const H = 230;
  const pad = { l: 46, r: 16, t: 18, b: 30 };
  const values = strip.samples
    .map((s) => ({ y: s.yMm, v: kind === 'width' ? s.widthMm : s.gapAfterMm }))
    .filter((p): p is { y: number; v: number } => p.v !== null);
  const allV = values.map((p) => p.v).concat([nominal - tolerance, nominal + tolerance, nominal]);
  let min = Math.min(...allV);
  let max = Math.max(...allV);
  const padV = Math.max(0.08, (max - min) * 0.15);
  min -= padV;
  max += padV;
  const x = (y: number) => pad.l + (y / lengthMm) * (W - pad.l - pad.r);
  const y = (v: number) => H - pad.b - ((v - min) / Math.max(1e-6, max - min)) * (H - pad.t - pad.b);
  const line = values.map((p, i) => `${i === 0 ? 'M' : 'L'}${x(p.y).toFixed(1)},${y(p.v).toFixed(1)}`).join(' ');
  const bandY1 = y(nominal + tolerance);
  const bandY2 = y(nominal - tolerance);
  const ticks = 4;

  return (
    <svg className="profile-svg" viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`${kind === 'width' ? '篾宽' : '缝宽'}沿长度曲线`}>
      <rect x={pad.l} y={bandY1} width={W - pad.l - pad.r} height={Math.max(0, bandY2 - bandY1)} fill="rgba(34,197,94,.10)" />
      {Array.from({ length: ticks + 1 }, (_, i) => {
        const v = min + ((max - min) * i) / ticks;
        return (
          <g key={i}>
            <line x1={pad.l} x2={W - pad.r} y1={y(v)} y2={y(v)} stroke="rgba(148,163,184,.18)" />
            <text x={pad.l - 8} y={y(v) + 4} textAnchor="end" fontSize="11" fill="#8b9aac">{v.toFixed(2)}</text>
          </g>
        );
      })}
      <line x1={pad.l} x2={W - pad.r} y1={y(nominal)} y2={y(nominal)} stroke="#94a3b8" strokeDasharray="5 4" />
      <path d={line} fill="none" stroke={kind === 'width' ? '#38bdf8' : '#a78bfa'} strokeWidth="2" />
      <text x={W - pad.r} y={pad.t} textAnchor="end" fontSize="12" fill="#b9c6d6">
        {kind === 'width' ? '篾片宽度' : '相邻缝宽'} / mm
      </text>
      <text x={W / 2} y={H - 8} textAnchor="middle" fontSize="12" fill="#8b9aac">纵向位置 y / mm</text>
    </svg>
  );
}

export function MeasurementPage() {
  const snap = useQc();
  const report = snap.report;
  const [selected, setSelected] = useState(0);
  const m = report?.measurements[selected] ?? null;
  const nominalW = useMemo(() => {
    // 从 preset 读取，避免页面硬编码。
    const id = snap.settings.specId;
    return id === 'fine-5' ? 5 : id === 'wide-14' ? 14 : 8;
  }, [snap.settings.specId]);
  const nominalG = useMemo(() => (snap.settings.specId === 'fine-5' ? 0.8 : snap.settings.specId === 'wide-14' ? 2.2 : 1.4), [snap.settings.specId]);

  if (!report) {
    return (
      <Card title="篾片测量">
        <div className="empty-state">
          <p>尚未生成测量结果。请先在实时长图页运行一卷扫描。</p>
          <button type="button" className="btn primary" onClick={() => qcStore.start()}>开始扫描</button>
        </div>
      </Card>
    );
  }

  const allWidth = report.measurements.flatMap((x) => x.samples.map((s) => s.widthMm));
  const allGap = report.measurements.flatMap((x) => x.samples.map((s) => s.gapAfterMm).filter((v): v is number => v !== null));

  return (
    <div className="measurement-layout">
      <div className="stack">
        <div className="stat-grid">
          <Stat label="识别篾片" value={report.measurements.length} unit="根" tone="accent" />
          <Stat label="宽度样本" value={allWidth.length} unit="点" />
          <Stat label="平均篾宽" value={(allWidth.reduce((a, b) => a + b, 0) / Math.max(1, allWidth.length)).toFixed(3)} unit="mm" />
          <Stat label="平均缝宽" value={(allGap.reduce((a, b) => a + b, 0) / Math.max(1, allGap.length)).toFixed(3)} unit="mm" />
        </div>

        <Card title="宽度分布" extra={<Badge tone="accent">全部采样点</Badge>}>
          <Histogram bins={report.widthHistogram} color="#38bdf8" />
        </Card>
        <Card title="缝宽分布">
          <Histogram bins={report.gapHistogram} color="#a78bfa" />
        </Card>
      </div>

      <Card className="measure-table-card" title="每根篾片边缘与测量" extra={<span className="table-count">{report.measurements.length} 根</span>}>
        <div className="measure-content">
          <div className="table-scroll">
            <table className="data-table sticky">
              <thead>
                <tr>
                  <th>#</th><th>平均宽</th><th>σ</th><th>缝宽</th><th>真值宽误差</th><th>状态</th>
                </tr>
              </thead>
              <tbody>
                {report.measurements.map((x) => (
                  <tr key={x.stripIndex} className={selected === x.stripIndex ? 'selected' : ''} onClick={() => setSelected(x.stripIndex)}>
                    <td>{x.stripIndex + 1}</td>
                    <td>{formatMm(x.widthMeanMm)}</td>
                    <td>{x.widthStdMm.toFixed(3)}</td>
                    <td>{x.gapAfterMeanMm === null ? '—' : formatMm(x.gapAfterMeanMm)}</td>
                    <td className={Math.abs(x.widthErrorMm ?? 0) > 0.1 ? 'bad-text' : 'good-text'}>
                      {x.widthErrorMm === undefined ? '—' : `${x.widthErrorMm >= 0 ? '+' : ''}${x.widthErrorMm.toFixed(3)}`}
                    </td>
                    <td>
                      {x.outToleranceCount ? <Badge tone="warn">{x.outToleranceCount} 点超差</Badge> : <Badge tone="good">正常</Badge>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {m && (
            <div className="measure-detail">
              <div className="detail-head">
                <div>
                  <h3>第 {m.stripIndex + 1} 根 · 边缘曲线</h3>
                  <p>左缘 {m.leftMm.toFixed(3)} mm，右缘 {m.rightMm.toFixed(3)} mm；亚像素阈值交叉定位。</p>
                </div>
                <button
                  type="button"
                  className="btn small"
                  onClick={() => qcStore.focusOn((m.leftMm + m.rightMm) / 2, report.lengthMm / 2, 'live', 3.2)}
                >
                  在长图中定位
                </button>
              </div>
              <div className="detail-stats">
                <Stat label="平均宽度" value={m.widthMeanMm.toFixed(3)} unit="mm" />
                <Stat label="最小 / 最大" value={`${m.widthMinMm.toFixed(2)} / ${m.widthMaxMm.toFixed(2)}`} unit="mm" />
                <Stat label="宽度标准差" value={m.widthStdMm.toFixed(3)} unit="mm" />
                <Stat label="缝宽均值" value={m.gapAfterMeanMm?.toFixed(3) ?? '—'} unit="mm" />
              </div>
              <ProfileChart strip={m} kind="width" nominal={nominalW} tolerance={snap.settings.widthToleranceMm} lengthMm={report.lengthMm} />
              {m.gapAfterMeanMm !== null && (
                <ProfileChart strip={m} kind="gap" nominal={nominalG} tolerance={snap.settings.gapToleranceMm} lengthMm={report.lengthMm} />
              )}
            </div>
          )}
        </div>
      </Card>
    </div>
  );
}
