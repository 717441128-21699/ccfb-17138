import { DEFECT_LABELS, DEFECT_COLORS } from '../config/presets';
import { LongImageCanvas } from '../components/LongImageCanvas';
import { Badge, Card, Progress, Stat, Toggle } from '../components/ui';
import { qcStore, useQc } from '../state/store';
import type { DefectType } from '../types';

const TYPES: DefectType[] = ['insectHole', 'mold', 'crack', 'greenResidue'];

export function LivePage() {
  const snap = useQc();
  const { status, settings, report, meta } = snap;
  const progress = status.lengthMm ? (status.encoderMm / status.lengthMm) * 100 : 0;
  const running = status.state === 'running' || status.state === 'generating' || status.state === 'analyzing';
  const counts = report?.metrics.defectCounts;

  return (
    <div className="live-layout">
      <Card
        className="live-canvas-card"
        title="实时拼接长图 / 标注"
        extra={
          <div className="card-actions">
            <Badge tone={running ? 'accent' : status.state === 'done' ? 'good' : 'default'}>{status.message}</Badge>
            {running ? (
              <button type="button" className="btn small danger" onClick={() => qcStore.stop()}>停止</button>
            ) : (
              <button type="button" className="btn small primary" onClick={() => qcStore.start()}>重新扫描</button>
            )}
          </div>
        }
      >
        <LongImageCanvas />
      </Card>

      <aside className="stack side-panel">
        <Card title="走带与编码器">
          <div className="progress-label">
            <span>{status.encoderMm.toFixed(1)} / {settings.rollLengthMm} mm</span>
            <b>{progress.toFixed(0)}%</b>
          </div>
          <Progress value={status.encoderMm} max={settings.rollLengthMm} tone={status.queueMs > 80 ? 'bad' : 'good'} />
          <div className="stat-grid two compact">
            <Stat label="累计行" value={status.lines.toLocaleString()} />
            <Stat label="有效行频" value={status.effectiveLineHz || '—'} unit="Hz" />
            <Stat label={report ? '分析耗时' : '批次耗时'} value={report ? report.processingMs.toFixed(0) : status.lastBatchMs ? status.lastBatchMs.toFixed(1) : '—'} unit="ms" />
            <Stat label="积压" value={status.queueMs.toFixed(0)} unit="ms" tone={status.queueMs > 80 ? 'bad' : 'good'} />
          </div>
          <p className="form-hint">
            6 m/min = 100 mm/s；按 10 px/mm 计约 1000 物理行/s。批次处理低于 100 ms 节拍即不会积压。
          </p>
        </Card>

        <Card title="显示图层">
          <div className="toggle-stack">
            <Toggle checked={snap.showAnnotations} onChange={() => qcStore.toggle('showAnnotations')} label="瑕疵与超差标注" />
            <Toggle checked={snap.showNodes} onChange={() => qcStore.toggle('showNodes')} label="竹节识别框（抑制误报）" />
            <Toggle checked={snap.showTruth} onChange={() => qcStore.toggle('showTruth')} label="合成真值虚线框" />
          </div>
        </Card>

        <Card title="本卷瑕疵计数">
          <div className="defect-count-list">
            {TYPES.map((t) => (
              <div key={t} className="defect-count-row">
                <i style={{ background: DEFECT_COLORS[t] }} />
                <span>{DEFECT_LABELS[t]}</span>
                <b>{counts ? counts[t] : '—'}</b>
              </div>
            ))}
            <div className="defect-count-row node">
              <i style={{ background: '#f59e0b' }} />
              <span>已屏蔽竹节</span>
              <b>{report?.nodes.length ?? '—'}</b>
            </div>
          </div>
          {report && (
            <button type="button" className="btn wide" onClick={() => qcStore.setPage('report')}>查看质检报告</button>
          )}
          {!report && meta && <p className="form-hint">长图仍在拼接，完成后自动生成测量和报告。</p>}
        </Card>
      </aside>
    </div>
  );
}
